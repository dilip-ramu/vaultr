import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { paymentProblem, paymentTransaction, withSettledPapers, type PaymentKind, type PaymentParty } from '@/lib/orders/payments'
import { computeReceipt, type Adjustment } from '@/lib/orders/receipt'
import { settleForPayment, unsettleForPayment, settledFromRow } from '@/lib/orders/settleRunner'

/**
 * Payments against an order.
 *
 * POST   records one and posts the bank entry it is. With settle: true it
 *        also marks the order's own paper paid — the customer invoices on a
 *        receipt, the supplier bills on a payment out — oldest first, as far
 *        as the money goes. No second bank entry is posted for that: the
 *        money moved once.
 * DELETE removes one and the entry it posted — that exact entry, by id, and
 *        nothing else — and re-opens any paper that payment settled.
 *
 * The transaction is written FIRST and rolled back if the payment row fails.
 * The other order would leave a payment pointing at nothing, which reads on
 * screen as money that moved and cannot be found in the ledger.
 */

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }) }

  const input = {
    kind: String(body.kind ?? '') as PaymentKind,
    party: String(body.party ?? 'supplier') as PaymentParty,
    amount: Number(body.amount),
    date: String(body.date ?? ''),
    accountId: String(body.accountId ?? ''),
    partyName: (body.partyName as string | null) ?? null,
    reference: (body.reference as string | null) ?? null,
    note: (body.note as string | null) ?? null,
  }

  // Checked again here. The form can be bypassed; the ledger cannot.
  const bad = paymentProblem(input)
  if (bad) return NextResponse.json({ error: bad }, { status: 400 })

  const { data: order } = await supabase.from('orders')
    .select('id, number').eq('id', id).eq('user_id', user.id).maybeSingle()
  if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 })

  const { data: account } = await supabase.from('accounts')
    .select('id').eq('id', input.accountId).eq('user_id', user.id).maybeSingle()
  if (!account) return NextResponse.json({ error: 'That account does not exist' }, { status: 400 })

  // A foreign-currency receipt carries its own workings: what was remitted,
  // what the bank took, what the customer actually settled. The rate falls
  // out of those and is never typed — see lib/orders/receipt.ts. The amount
  // that reaches the bank account is the remittance LESS the charges.
  const fx = body.fx as Record<string, unknown> | undefined
  let receipt: ReturnType<typeof computeReceipt> | null = null
  let adjustment: Adjustment | null = null
  if (fx && Number(fx.remittanceInr) > 0) {
    adjustment = Number(fx.adjustmentAmount)
      ? {
          amount: Number(fx.adjustmentAmount),
          currency: fx.adjustmentCurrency === 'inr' ? 'inr' : 'fx',
          sign: fx.adjustmentSign === 'deduct' ? 'deduct' : 'add',
          reason: (fx.adjustmentReason as string | null) ?? null,
        }
      : null
    receipt = computeReceipt({
      remittanceInr: Number(fx.remittanceInr),
      bankCharges: Number(fx.bankCharges) || 0,
      invoiceFx: Number(fx.invoiceFx) || 0,
      adjustment,
    })
    // What hit the account, which is what the statement will show.
    input.amount = receipt.netInr
  }

  const draft = paymentTransaction(input, String(order.number))
  const { data: txn, error: txnErr } = await supabase.from('transactions')
    .insert({
      user_id: user.id,
      ...draft,
      order_id: id,
      category_id: (body.categoryId as string | null) || null,
    })
    .select('id').single()
  if (txnErr || !txn) {
    return NextResponse.json({ error: `Could not post the payment: ${txnErr?.message ?? 'unknown error'}` }, { status: 500 })
  }

  const { data: payment, error } = await supabase.from('order_payments')
    .insert({
      order_id: id, user_id: user.id,
      kind: input.kind, party: input.party, amount: draft.amount, paid_date: input.date,
      account_id: input.accountId,
      supplier_id: (body.supplierId as string | null) || null,
      customer_id: (body.customerId as string | null) || null,
      party_name: input.partyName,
      reference: input.reference, note: input.note,
      transaction_id: txn.id,
      ...(receipt ? {
        remittance_inr: Number(fx?.remittanceInr) || 0,
        bank_charges: Number(fx?.bankCharges) || 0,
        invoice_fx: Number(fx?.invoiceFx) || 0,
        adjustment_amount: adjustment ? Math.abs(adjustment.amount) : 0,
        adjustment_currency: adjustment?.currency ?? null,
        adjustment_sign: adjustment?.sign ?? null,
        adjustment_reason: adjustment?.reason ?? null,
        realised_rate: receipt.realisedRate,
        settled_fx: receipt.settledFx,
      } : {}),
    })
    .select('*').single()

  if (error || !payment) {
    // Roll the money back. A bank entry with nothing pointing at it is worse
    // than no entry at all: it shows up in the balances and explains nothing.
    await supabase.from('transactions').delete().eq('id', txn.id).eq('user_id', user.id)
    return NextResponse.json({ error: `Could not save the payment: ${error?.message ?? 'unknown error'}` }, { status: 500 })
  }

  // Settle the order's own paper, if asked. This is bookwork on top of a
  // payment that is already saved, so a failure here is reported and does
  // not throw the payment away: the money did move.
  let settleNote: string | null = null
  if (body.settle === true) {
    try {
      const outcome = await settleForPayment({
        sb: supabase, uid: user.id, orderId: id,
        side: input.party === 'customer' ? 'customer' : 'supplier',
        // An export invoice is written in the customer's currency, so the
        // rupees that reached the bank cannot be set against it. The
        // workings already say what the customer settled in that currency —
        // that is the figure the invoice is measured in.
        amount: receipt ? receipt.settledFx : (Number(draft.amount) || 0),
        date: input.date,
        reference: input.reference,
        // The screen can name the invoices, and they are not always this
        // order's: one remittance often closes several orders at once.
        invoiceIds: Array.isArray(body.settleInvoiceIds)
          ? (body.settleInvoiceIds as unknown[]).map(String)
          : null,
      })
      settleNote = outcome.words
      if (outcome.records.length > 0) {
        await supabase.from('order_payments')
          .update({ settled: outcome.records })
          .eq('id', payment.id).eq('user_id', user.id)

        // Put the invoice numbers on the bank entry. A statement line
        // naming the order alone is no use to anyone matching a remittance
        // advice against four invoices.
        const named = withSettledPapers(draft, outcome.records.map(r => r.number))
        await supabase.from('transactions')
          .update({ name: named.name, notes: named.notes })
          .eq('id', txn.id).eq('user_id', user.id)
      } else {
        // Asked to settle and settled nothing. Saying so is the whole
        // point: the money has moved and the invoices have not.
        settleNote = `${outcome.words} Nothing was marked paid.`
      }
    } catch (e) {
      settleNote = `The payment is saved, but the paper could not be marked: ${
        e instanceof Error ? e.message : 'unknown error'}`
    }
  }

  return NextResponse.json({ payment, settleNote })
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const paymentId = new URL(req.url).searchParams.get('paymentId')
  if (!paymentId) return NextResponse.json({ error: 'Which payment?' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: payment } = await supabase.from('order_payments')
    .select('id, transaction_id, settled').eq('id', paymentId).eq('order_id', id).eq('user_id', user.id).maybeSingle()
  if (!payment) return NextResponse.json({ error: 'Payment not found' }, { status: 404 })

  // Whatever this payment marked as paid goes back to unpaid first. Taking
  // the money out of the bank and leaving the invoice settled would show an
  // order as collected with nothing behind it.
  const settled = settledFromRow((payment as { settled?: unknown }).settled)
  if (settled.length > 0) {
    await unsettleForPayment(supabase, user.id, settled)
  }

  const { error } = await supabase.from('order_payments')
    .delete().eq('id', paymentId).eq('user_id', user.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // The entry this payment posted, by id. Never a query by amount and date,
  // which would happily delete somebody else's identical payment.
  if (payment.transaction_id) {
    await supabase.from('transactions')
      .delete().eq('id', payment.transaction_id).eq('user_id', user.id)
  }

  return NextResponse.json({ ok: true })
}
