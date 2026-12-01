import { describe, it, expect } from 'vitest'
import {
  planReceipt, receiptProblem, overpaid, receiptNote, receiptWords,
} from '@/lib/customers/combinedReceipt'
import type { OpenPaper } from '@/lib/orders/settle'

const inv = (id: string, outstanding: number, date = '2026-01-10'): OpenPaper =>
  ({ id, number: `INV-${id}`, date, outstanding })

const base = { accountId: 'acc', paymentDate: '2026-02-01' }

describe('planReceipt — rupee invoices', () => {
  it('spreads one payment across the lot', () => {
    const plan = planReceipt({
      ...base, currency: 'INR', amountInr: 300000,
      papers: [inv('a', 100000), inv('b', 200000, '2026-01-11')],
    })
    expect(plan.foreign).toBe(false)
    expect(plan.bankedInr).toBe(300000)
    expect(plan.split.lines.every(l => l.clears)).toBe(true)
    expect(overpaid(plan)).toBe(false)
  })

  it('leaves the newest open when the money runs out', () => {
    const plan = planReceipt({
      ...base, currency: 'INR', amountInr: 120000,
      papers: [inv('old', 100000, '2026-01-01'), inv('new', 200000, '2026-02-01')],
    })
    expect(plan.split.lines[0].id).toBe('old')
    expect(plan.split.lines[0].clears).toBe(true)
    expect(plan.split.lines[1].clears).toBe(false)
    expect(plan.split.lines[1].apply).toBe(20000)
  })

  it('shows money no invoice could take', () => {
    const plan = planReceipt({ ...base, currency: 'INR', amountInr: 150000, papers: [inv('a', 100000)] })
    expect(overpaid(plan)).toBe(true)
    expect(plan.split.leftover).toBe(50000)
  })
})

describe('planReceipt — an export remittance', () => {
  // $50,000 of invoices, ₹41,50,000 credited, ₹2,000 taken by the bank.
  const papers = [inv('a', 20000), inv('b', 30000, '2026-01-12')]

  it('works the rate out across the whole remittance', () => {
    const plan = planReceipt({
      ...base, currency: 'USD', papers,
      remittanceInr: 4150000, bankCharges: 2000,
    })
    expect(plan.foreign).toBe(true)
    expect(plan.bankedInr).toBe(4148000)
    expect(plan.settles).toBe(50000)
    expect(plan.receipt?.realisedRate).toBe(82.96)
    expect(plan.split.lines.every(l => l.clears)).toBe(true)
  })

  it('takes the denominator from the invoices, not from typing', () => {
    // Nothing in the draft says 50000 — it is what the invoices still owe.
    const plan = planReceipt({ ...base, currency: 'USD', papers, remittanceInr: 4150000 })
    expect(plan.owed).toBe(50000)
  })

  it('a short payment in the invoice currency lowers what was settled', () => {
    const plan = planReceipt({
      ...base, currency: 'USD', papers,
      remittanceInr: 4000000, bankCharges: 2000,
      adjustment: { amount: 2000, currency: 'fx', sign: 'deduct' },
    })
    expect(plan.settles).toBe(48000)
    // And the invoice the money ran out on is left part-paid, not paid.
    expect(plan.split.lines.some(l => !l.clears)).toBe(true)
  })

  it('a rupee adjustment changes the rupees, not what was settled', () => {
    const plan = planReceipt({
      ...base, currency: 'USD', papers,
      remittanceInr: 4150000, bankCharges: 2000,
      adjustment: { amount: 5000, currency: 'inr', sign: 'deduct' },
    })
    expect(plan.settles).toBe(50000)
    expect(plan.bankedInr).toBe(4143000)
  })
})

describe('receiptProblem', () => {
  const papers = [inv('a', 100000)]

  it('asks for invoices first', () => {
    expect(receiptProblem({ ...base, currency: 'INR', papers: [], amountInr: 100 }))
      .toBe('Tick the invoices this payment is for.')
  })

  it('asks where the money landed', () => {
    expect(receiptProblem({ currency: 'INR', papers, amountInr: 100, paymentDate: '2026-02-01' }))
      .toBe('Which account did the money land in?')
  })

  it('asks when', () => {
    expect(receiptProblem({ currency: 'INR', papers, amountInr: 100, accountId: 'acc' }))
      .toBe('What date did it arrive?')
  })

  it('asks for the amount on a rupee receipt', () => {
    expect(receiptProblem({ ...base, currency: 'INR', papers })).toBe('How much was received?')
  })

  it('asks for the remittance on an export receipt', () => {
    expect(receiptProblem({ ...base, currency: 'USD', papers }))
      .toBe('How many rupees did the bank credit?')
  })

  it('passes a receipt that holds together', () => {
    expect(receiptProblem({ ...base, currency: 'USD', papers, remittanceInr: 8300000 })).toBeNull()
    expect(receiptProblem({ ...base, currency: 'INR', papers, amountInr: 100000 })).toBeNull()
  })

  it('refuses a remittance the bank charges swallow whole', () => {
    expect(receiptProblem({ ...base, currency: 'USD', papers, remittanceInr: 1000, bankCharges: 1000 }))
      .toBe('Nothing received after charges')
  })
})

describe('what it says afterwards', () => {
  it('writes the invoice numbers on the bank entry', () => {
    expect(receiptNote(['INV-204', 'INV-205'], 'Bergen AS')).toBe('INV-204, INV-205 — Bergen AS')
  })

  it('still says something when an invoice has no number', () => {
    expect(receiptNote([null], null)).toBe('invoices')
  })

  it('reports the rate it achieved', () => {
    const plan = planReceipt({
      ...base, currency: 'USD', papers: [inv('a', 50000)],
      remittanceInr: 4150000, bankCharges: 2000,
    })
    expect(receiptWords(plan, 'USD')).toBe('1 invoice marked paid, rate ₹82.9600 per USD.')
  })

  it('owns up to a part payment', () => {
    const plan = planReceipt({ ...base, currency: 'INR', amountInr: 40000, papers: [inv('a', 100000)] })
    expect(receiptWords(plan, 'INR')).toBe('1 part-paid.')
  })
})
