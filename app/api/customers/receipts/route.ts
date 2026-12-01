// One payment, several invoices.
//
// POST   records it: ONE bank entry for the money that arrived, the invoice
//        numbers written on it, and every invoice it covered marked paid or
//        part-paid.
// DELETE takes it back: the entry goes, and every invoice returns to exactly
//        what it was before — including one that was already part-paid.
//
// The rate on an export receipt is worked out here too, across the whole
// remittance. Splitting it by hand across four invoices gets four wrong
// answers; see lib/customers/combinedReceipt.ts.

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import type { OpenPaper } from '@/lib/orders/settle'
import type { Adjustment } from '@/lib/orders/receipt'
import { planReceipt, receiptProblem, receiptNote, receiptWords } from '@/lib/customers/combinedReceipt'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }) }

  const invoiceIds = Array.isArray(body.invoiceIds) ? body.invoiceIds.map(String) : []
  if (invoiceIds.length === 0) return NextResponse.json({ error: 'Tick the invoices this payment is for.' }, { status: 400 })

  const accountId = String(body.accountId ?? '')
  const paymentDate = String(body.paymentDate ?? '')
  const reference = (body.reference as string | null) || null
  const notes = (body.notes as string | null) || null

  // The invoices, read fresh. What the screen thought was owed is a snapshot;
  // the money is being put against what is owed NOW.
  const { data: rows } = await supabase.from('recoverable_invoices')
    .select('id, invoice_number, invoice_date, total, balance_due, paid_amount, status, currency, customer_name')
    .eq('user_id', user.id).in('id', invoiceIds)

  const invoices = (rows ?? []) as Record<string, unknown>[]
  if (invoices.length !== invoiceIds.length) {
    return NextResponse.json({ error: 'One of those invoices is no longer there.' }, { status: 404 })
  }

  const closed = invoices.find(i => i.status === 'paid' || i.status === 'cancelled')
  if (closed) {
    return NextResponse.json({
      error: `${closed.invoice_number ?? 'One invoice'} is already ${closed.status}. Untick it and try again.`,
    }, { status: 409 })
  }

  // One receipt, one currency. A dollar invoice and a rupee invoice settled
  // by the same payment have no single rate between them, and pretending
  // otherwise is how a wrong rate reaches the margin.
  const currencies = Array.from(new Set(invoices.map(i => String(i.currency || 'INR'))))
  if (currencies.length > 1) {
    return NextResponse.json({
      error: `Those invoices are in ${currencies.join(' and ')}. Record one payment per currency.`,
    }, { status: 400 })
  }
  const currency = currencies[0] ?? 'INR'

  const papers: OpenPaper[] = invoices.map(i => ({
    id: String(i.id),
    number: (i.invoice_number as string | null) ?? null,
    date: String(i.invoice_date ?? '').slice(0, 10),
    outstanding: Number(i.balance_due ?? i.total) || 0,
  }))

  const adjustment: Adjustment | null = Number(body.adjustmentAmount)
    ? {
        amount: Number(body.adjustmentAmount),
        currency: body.adjustmentCurrency === 'inr' ? 'inr' : 'fx',
        sign: body.adjustmentSign === 'add' ? 'add' : 'deduct',
        reason: (body.adjustmentReason as string | null) ?? null,
      }
    : null

  const draft = {
    papers, currency, accountId, paymentDate,
    amountInr: Number(body.amountInr) || 0,
    remittanceInr: Number(body.remittanceInr) || 0,
    bankCharges: Number(body.bankCharges) || 0,
    adjustment,
  }

  // Checked again here. The form can be bypassed; the ledger cannot.
  const bad = receiptProblem(draft)
  if (bad) return NextResponse.json({ error: bad }, { status: 400 })

  const { data: account } = await supabase.from('accounts')
    .select('id').eq('id', accountId).eq('user_id', user.id).maybeSingle()
  if (!account) return NextResponse.json({ error: 'That account does not exist' }, { status: 400 })

  const plan = planReceipt(draft)
  const customerName = String(invoices[0]?.customer_name ?? '') || null
  const note = receiptNote(papers.map(p => p.number), customerName)

  // ── The money, once ──────────────────────────────────────────────────
  const { data: txn, error: txnErr } = await supabase.from('transactions')
    .insert({
      user_id: user.id,
      account_id: accountId,
      type: 'income',
      amount: plan.bankedInr,
      date: paymentDate,
      name: `Receipt — ${note}`,
      notes: [
        `Settles ${papers.length} invoice${papers.length === 1 ? '' : 's'}: ${papers.map(p => p.number ?? '—').join(', ')}`,
        plan.receipt?.realisedRate ? `Rate ₹${plan.receipt.realisedRate.toFixed(4)} per ${currency}` : null,
        Number(draft.bankCharges) > 0 ? `Bank charges ₹${Number(draft.bankCharges).toFixed(2)}` : null,
        reference ? `Ref ${reference}` : null,
        notes,
      ].filter(Boolean).join(' · '),
    })
    .select('id').single()

  if (txnErr || !txn) {
    return NextResponse.json({ error: `Could not post the receipt: ${txnErr?.message ?? 'unknown error'}` }, { status: 500 })
  }

  // ── The receipt itself ───────────────────────────────────────────────
  const { data: receipt, error: recErr } = await supabase.from('customer_receipts')
    .insert({
      user_id: user.id,
      payment_date: paymentDate,
      account_id: accountId,
      transaction_id: txn.id,
      currency,
      received_inr: plan.foreign ? Number(draft.remittanceInr) : plan.bankedInr,
      bank_charges: Number(draft.bankCharges) || 0,
      net_inr: plan.bankedInr,
      settled_fx: plan.settles,
      realised_rate: plan.receipt?.realisedRate ?? null,
      adjustment_amount: adjustment ? Math.abs(adjustment.amount) : 0,
      adjustment_currency: adjustment?.currency ?? null,
      adjustment_sign: adjustment?.sign ?? null,
      adjustment_reason: adjustment?.reason ?? null,
      reference, notes,
    })
    .select('id').single()

  if (recErr || !receipt) {
    // Roll the money back. A bank entry with nothing pointing at it shows up
    // in the balances and explains nothing.
    await supabase.from('transactions').delete().eq('id', txn.id).eq('user_id', user.id)
    return NextResponse.json({ error: `Could not save the receipt: ${recErr?.message ?? 'unknown error'}` }, { status: 500 })
  }

  // ── The invoices it covered ──────────────────────────────────────────
  const byId = new Map(invoices.map(i => [String(i.id), i]))
  const lines: Record<string, unknown>[] = []

  for (const line of plan.split.lines) {
    const row = byId.get(line.id)
    if (!row) continue
    const prevBalance = Number(row.balance_due ?? row.total) || 0
    const prevPaid = Number(row.paid_amount) || 0
    const newBalance = Math.max(0, Math.round((prevBalance - line.apply) * 100) / 100)
    const settled = newBalance <= 0.005

    const patch: Record<string, unknown> = {
      paid_amount: Math.round((prevPaid + line.apply) * 100) / 100,
      balance_due: newBalance,
      status: settled ? 'paid' : 'sent',
    }
    if (settled) patch.paid_at = new Date(paymentDate).toISOString()
    // The entry that paid it, so the invoice and the statement line point at
    // each other. Shared with the other invoices on this receipt, which is
    // the truth: one entry paid them all.
    patch.transaction_id = txn.id

    const { error } = await supabase.from('recoverable_invoices')
      .update(patch).eq('id', line.id).eq('user_id', user.id)
    if (error) continue

    if (settled) {
      // A reimbursement invoice is built from allocations with their own
      // paid flag. Left behind, the expense still reads as recoverable.
      const { data: invLines } = await supabase.from('recoverable_invoice_lines')
        .select('allocation_id').eq('invoice_id', line.id)
      const allocationIds = ((invLines ?? []) as { allocation_id: string | null }[])
        .map(l => l.allocation_id).filter((v): v is string => !!v)
      if (allocationIds.length > 0) {
        await supabase.from('recoverable_allocations').update({ status: 'paid' }).in('id', allocationIds)
      }
    }

    lines.push({
      user_id: user.id,
      receipt_id: receipt.id,
      invoice_id: line.id,
      invoice_number: line.number,
      apply: line.apply,
      prev_status: (row.status as string | null) ?? null,
      prev_balance: prevBalance,
      prev_paid: prevPaid,
    })
  }

  if (lines.length > 0) {
    await supabase.from('customer_receipt_lines').insert(lines)
  }

  return NextResponse.json({
    receipt: { id: receipt.id, transactionId: txn.id },
    note: receiptWords(plan, currency),
    settled: lines.length,
  })
}

/** DELETE ?id= — unwind a receipt: the entry goes, the invoices re-open. */
export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'Which receipt?' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: receipt } = await supabase.from('customer_receipts')
    .select('id, transaction_id').eq('id', id).eq('user_id', user.id).maybeSingle()
  if (!receipt) return NextResponse.json({ error: 'Receipt not found' }, { status: 404 })

  const { data: lines } = await supabase.from('customer_receipt_lines')
    .select('invoice_id, prev_status, prev_balance, prev_paid').eq('receipt_id', id).eq('user_id', user.id)

  for (const l of (lines ?? []) as Record<string, unknown>[]) {
    await supabase.from('recoverable_invoices').update({
      balance_due: l.prev_balance,
      paid_amount: l.prev_paid,
      status: (l.prev_status as string | null) ?? 'sent',
      paid_at: null,
      transaction_id: null,
    }).eq('id', String(l.invoice_id)).eq('user_id', user.id)

    const { data: invLines } = await supabase.from('recoverable_invoice_lines')
      .select('allocation_id').eq('invoice_id', String(l.invoice_id))
    const allocationIds = ((invLines ?? []) as { allocation_id: string | null }[])
      .map(a => a.allocation_id).filter((v): v is string => !!v)
    if (allocationIds.length > 0) {
      // Back to billed: the expense was invoiced, it is simply not paid.
      await supabase.from('recoverable_allocations').update({ status: 'billed' }).in('id', allocationIds)
    }
  }

  if (receipt.transaction_id) {
    await supabase.from('transactions').delete().eq('id', receipt.transaction_id).eq('user_id', user.id)
  }
  // The lines go with it.
  await supabase.from('customer_receipts').delete().eq('id', id).eq('user_id', user.id)

  return NextResponse.json({ ok: true, reopened: (lines ?? []).length })
}
