// One payment, several invoices.
//
// A customer pays once for four invoices. Entering it four times posts four
// bank entries, and the statement shows one — so the books and the bank stop
// agreeing on the simplest fact there is.
//
// An export receipt makes it worse. The money arrives in rupees for invoices
// written in dollars, less whatever the bank took. The rate it achieved can
// only be worked out across the WHOLE remittance: split it four ways by hand
// and all four are wrong.
//
// So: one arrival of money, one bank entry, spread across the invoices it
// paid, with their numbers written on the entry so the statement line says
// what it was for.
//
// Pure. The route does the writing.

import { planSettlement, type OpenPaper, type SettlePlan } from '@/lib/orders/settle'
import { computeReceipt, type Adjustment, type ReceiptResult } from '@/lib/orders/receipt'

export interface ReceiptDraft {
  /** The invoices ticked, with what is still owed on each. */
  papers: readonly OpenPaper[]
  /** What those invoices are written in. 'INR' means no rate to find. */
  currency: string
  /** INR receipt: the rupees received. Ignored on a foreign receipt. */
  amountInr?: number
  /** Foreign receipt: what the bank credited, before charges. */
  remittanceInr?: number
  bankCharges?: number
  adjustment?: Adjustment | null
  accountId?: string | null
  paymentDate?: string | null
}

export interface ReceiptPlan {
  /** True when the invoices are in a currency the money is not. */
  foreign: boolean
  /** The rate workings. null on a rupee receipt, where there is no rate. */
  receipt: ReceiptResult | null
  /** What lands in the bank account, in rupees. */
  bankedInr: number
  /** What that settles, in the invoice currency. */
  settles: number
  /** How it spreads across the ticked invoices. */
  split: SettlePlan
  /** What the invoices add up to, in their own currency. */
  owed: number
}

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100

/**
 * Work out the whole receipt: the rate, what reaches the bank, and which
 * invoice gets what.
 *
 * On a foreign receipt the invoice value is NOT typed — it is what the
 * ticked invoices still owe. Typing it again is a chance to get it wrong,
 * and the rate is only honest if its denominator is the real one.
 */
export function planReceipt(d: ReceiptDraft): ReceiptPlan {
  const owed = r2(d.papers.reduce((t, p) => t + (Number(p.outstanding) || 0), 0))
  const foreign = (d.currency || 'INR') !== 'INR'

  if (!foreign) {
    const banked = r2(d.amountInr ?? 0)
    return {
      foreign, receipt: null, bankedInr: banked, settles: banked,
      split: planSettlement(d.papers, banked), owed,
    }
  }

  const receipt = computeReceipt({
    remittanceInr: Number(d.remittanceInr) || 0,
    bankCharges: Number(d.bankCharges) || 0,
    invoiceFx: owed,
    adjustment: d.adjustment ?? null,
  })
  return {
    foreign, receipt,
    bankedInr: receipt.netInr,
    settles: receipt.settledFx,
    split: planSettlement(d.papers, receipt.settledFx),
    owed,
  }
}

/** Everything that would make this receipt wrong, in the order it is read. */
export function receiptProblem(d: ReceiptDraft): string | null {
  if (d.papers.length === 0) return 'Tick the invoices this payment is for.'
  if (!d.accountId) return 'Which account did the money land in?'
  if (!d.paymentDate) return 'What date did it arrive?'

  const plan = planReceipt(d)
  if (plan.foreign) {
    if (!(Number(d.remittanceInr) > 0)) return 'How many rupees did the bank credit?'
    if (plan.receipt?.problem) return plan.receipt.problem
  } else if (!(plan.bankedInr > 0)) {
    return 'How much was received?'
  }
  if (plan.bankedInr <= 0) return 'Nothing was received after charges.'
  return null
}

/** True when the money is more than the invoices add up to. */
export function overpaid(plan: ReceiptPlan): boolean {
  return plan.split.leftover > 0.005
}

/**
 * What goes on the bank entry, so a statement line explains itself.
 *
 * The numbers, not a count: "Receipt — INV-204, INV-205" is something you
 * can match against an advice. "Receipt — 2 invoices" is not.
 */
export function receiptNote(numbers: readonly (string | null)[], customer?: string | null): string {
  const named = numbers.filter((n): n is string => !!n)
  const head = named.length > 0 ? named.join(', ') : 'invoices'
  return customer ? `${head} — ${customer}` : head
}

/** The sentence after it is saved. */
export function receiptWords(plan: ReceiptPlan, currency: string): string {
  const cleared = plan.split.lines.filter(l => l.clears).length
  const part = plan.split.lines.filter(l => !l.clears).length
  const bits: string[] = []
  if (cleared > 0) bits.push(`${cleared} invoice${cleared === 1 ? '' : 's'} marked paid`)
  if (part > 0) bits.push(`${part} part-paid`)
  if (plan.receipt?.realisedRate) bits.push(`rate ₹${plan.receipt.realisedRate.toFixed(4)} per ${currency}`)
  if (overpaid(plan)) bits.push(`${plan.split.leftover.toFixed(2)} unapplied`)
  return bits.length > 0 ? `${bits.join(', ')}.` : 'Nothing was settled.'
}
