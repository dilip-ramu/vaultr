// Settling an order's paper against a payment, and putting it back when the
// payment is deleted.
//
// Kept out of the route so both ends of the story — do it, undo it — sit
// next to each other and cannot drift apart. The arithmetic is in
// ./settle.ts; this is the part that touches the database.
//
// WHAT IT DELIBERATELY DOES NOT DO
//
// It does not post a second bank entry. The order payment already posted
// one for the whole amount. Marking the invoice paid from here is bookwork,
// not money: posting again would double the day's income and nobody would
// find the extra rupees for a week.

import type { SupabaseClient } from '@supabase/supabase-js'
import { planSettlement, settleWords, type OpenPaper, type SettledRecord } from './settle'

export interface SettleOutcome {
  records: SettledRecord[]
  words: string
  /**
   * Rows that would not update, named. These used to be skipped in silence
   * while the screen said the paper was settled — the worst of both, since
   * the money moved and the invoice stayed open with nobody told.
   */
  problems: string[]
}

/**
 * The customer invoices this payment is being put against.
 *
 * By default, the ones on this order. Given a list of ids it uses those
 * instead, wherever they sit — one remittance usually pays whatever was
 * outstanding, not whatever happens to belong to the order you had open.
 */
async function openInvoices(
  sb: SupabaseClient, uid: string, orderId: string, only?: readonly string[],
): Promise<{
  papers: OpenPaper[]
  rows: Map<string, Record<string, unknown>>
}> {
  let q = sb.from('recoverable_invoices')
    .select('id, invoice_number, invoice_date, total, balance_due, paid_amount, status')
    .eq('user_id', uid)
  q = only && only.length > 0 ? q.in('id', only as string[]) : q.eq('order_id', orderId)
  const { data } = await q
  const rows = new Map<string, Record<string, unknown>>()
  const papers: OpenPaper[] = []
  for (const r of (data ?? []) as Record<string, unknown>[]) {
    const status = String(r.status ?? '')
    // A cancelled invoice is not owed and a draft was never sent.
    if (status === 'cancelled' || status === 'paid' || status === 'draft') continue
    const outstanding = Number(r.balance_due ?? r.total) || 0
    rows.set(String(r.id), r)
    papers.push({
      id: String(r.id),
      number: (r.invoice_number as string | null) ?? null,
      date: String(r.invoice_date ?? '').slice(0, 10),
      outstanding,
    })
  }
  return { papers, rows }
}

/** The supplier bills on this order still to be paid. */
async function openBills(sb: SupabaseClient, uid: string, orderId: string): Promise<{
  papers: OpenPaper[]
  rows: Map<string, Record<string, unknown>>
}> {
  const { data } = await sb.from('supplier_invoices')
    .select('id, invoice_number, invoice_date, amount, is_paid, status')
    .eq('user_id', uid).eq('order_id', orderId).eq('is_paid', false)
  const rows = new Map<string, Record<string, unknown>>()
  const papers: OpenPaper[] = []
  for (const r of (data ?? []) as Record<string, unknown>[]) {
    if (String(r.status ?? '') === 'cancelled') continue
    rows.set(String(r.id), r)
    papers.push({
      id: String(r.id),
      number: (r.invoice_number as string | null) ?? null,
      date: String(r.invoice_date ?? '').slice(0, 10),
      // A bill is paid or it is not; there is no part-payment column on it.
      outstanding: Number(r.amount) || 0,
    })
  }
  return { papers, rows }
}

/**
 * Put this payment against the order's open paper, oldest first.
 *
 * Returns what it did, for the payment row to keep and for the screen to
 * say out loud.
 */
export async function settleForPayment(i: {
  sb: SupabaseClient
  uid: string
  orderId: string
  side: 'customer' | 'supplier'
  amount: number
  date: string
  reference?: string | null
  /** Exactly these invoices, when the screen said which. */
  invoiceIds?: readonly string[] | null
}): Promise<SettleOutcome> {
  const { sb, uid, orderId, side, amount } = i

  const { papers, rows } = side === 'customer'
    ? await openInvoices(sb, uid, orderId, i.invoiceIds ?? undefined)
    : await openBills(sb, uid, orderId)

  const plan = planSettlement(papers, amount)
  const records: SettledRecord[] = []
  const problems: string[] = []

  if (papers.length === 0) {
    return {
      records: [], problems,
      words: side === 'customer'
        ? 'No open invoice was found to settle.'
        : 'No open bill was found to settle.',
    }
  }

  for (const line of plan.lines) {
    const row = rows.get(line.id)
    if (!row) continue

    if (side === 'customer') {
      const prevBalance = Number(row.balance_due ?? row.total) || 0
      const prevPaid = Number(row.paid_amount) || 0
      const newBalance = Math.max(0, Math.round((prevBalance - line.apply) * 100) / 100)
      const patch: Record<string, unknown> = {
        paid_amount: Math.round((prevPaid + line.apply) * 100) / 100,
        balance_due: newBalance,
        status: newBalance <= 0.005 ? 'paid' : 'sent',
      }
      if (newBalance <= 0.005) patch.paid_at = new Date(i.date).toISOString()

      const { error } = await sb.from('recoverable_invoices')
        .update(patch).eq('id', line.id).eq('user_id', uid)
      if (error) {
        problems.push(`${line.number ?? 'An invoice'}: ${error.message}`)
        continue
      }

      // A reimbursement invoice is built out of allocations, and those have
      // their own paid flag that the invoices page reads. Left behind, an
      // expense shows as still recoverable after the customer has paid.
      if (newBalance <= 0.005) {
        const { data: lines } = await sb.from('recoverable_invoice_lines')
          .select('allocation_id').eq('invoice_id', line.id)
        const allocationIds = ((lines ?? []) as { allocation_id: string | null }[])
          .map(l => l.allocation_id).filter((v): v is string => !!v)
        if (allocationIds.length > 0) {
          await sb.from('recoverable_allocations').update({ status: 'paid' }).in('id', allocationIds)
        }
      }

      records.push({
        side, id: line.id, number: line.number, apply: line.apply,
        prevStatus: (row.status as string | null) ?? null,
        prevBalance, prevPaid,
      })
    } else {
      // Only a bill the payment clears outright is marked paid. There is no
      // part-paid state on a supplier bill, and pretending otherwise would
      // tell the supplier screen a bill is settled when it is not.
      if (!line.clears) continue
      const { error } = await sb.from('supplier_invoices').update({
        is_paid: true,
        status: 'paid',
        payment_date: i.date,
        payment_reference: i.reference ?? null,
        updated_at: new Date().toISOString(),
      }).eq('id', line.id).eq('user_id', uid)
      if (error) {
        problems.push(`${line.number ?? 'A bill'}: ${error.message}`)
        continue
      }

      records.push({
        side, id: line.id, number: line.number, apply: line.apply,
        prevStatus: (row.status as string | null) ?? null,
        prevBalance: null, prevPaid: null,
      })
    }
  }

  // The sentence describes what was actually written, not what was planned:
  // a row that refused to update should not be reported as settled.
  const done = {
    ...plan,
    lines: plan.lines.filter(l => records.some(r => r.id === l.id)),
    leftover: Math.round((amount - records.reduce((t, r) => t + r.apply, 0)) * 100) / 100,
  }

  return {
    records,
    problems,
    words: problems.length > 0
      ? `${settleWords(done, side)} Could not mark: ${problems.join('; ')}`
      : settleWords(done, side),
  }
}

/**
 * Undo it. Deleting the payment takes the money back out of the bank, so the
 * paper it settled has to open again or the order reads as collected with no
 * money behind it.
 *
 * Each row is restored to exactly what it was, from what the payment kept —
 * including an invoice that was already part-paid before this payment.
 */
export async function unsettleForPayment(
  sb: SupabaseClient, uid: string, settled: readonly SettledRecord[],
): Promise<void> {
  for (const r of settled) {
    if (r.side === 'customer') {
      await sb.from('recoverable_invoices').update({
        balance_due: r.prevBalance,
        paid_amount: r.prevPaid,
        status: r.prevStatus ?? 'sent',
        paid_at: null,
      }).eq('id', r.id).eq('user_id', uid)

      const { data: lines } = await sb.from('recoverable_invoice_lines')
        .select('allocation_id').eq('invoice_id', r.id)
      const allocationIds = ((lines ?? []) as { allocation_id: string | null }[])
        .map(l => l.allocation_id).filter((v): v is string => !!v)
      if (allocationIds.length > 0) {
        // Back to billed: the expense was invoiced, it is simply not paid.
        await sb.from('recoverable_allocations').update({ status: 'billed' }).in('id', allocationIds)
      }
    } else {
      await sb.from('supplier_invoices').update({
        is_paid: false,
        status: r.prevStatus ?? 'pending',
        payment_date: null,
        payment_reference: null,
        updated_at: new Date().toISOString(),
      }).eq('id', r.id).eq('user_id', uid)
    }
  }
}

/** Reads the column back, which is JSON from the database and so unknown. */
export function settledFromRow(value: unknown): SettledRecord[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is SettledRecord =>
    !!v && typeof v === 'object' && typeof (v as SettledRecord).id === 'string')
}
