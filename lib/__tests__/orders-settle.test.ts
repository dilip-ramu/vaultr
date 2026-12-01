import { describe, it, expect } from 'vitest'
import {
  openFirst, planSettlement, clearsEverything, settleWords, type OpenPaper,
} from '@/lib/orders/settle'

const paper = (o: Partial<OpenPaper> & { id: string }): OpenPaper => ({
  number: `INV-${o.id}`, date: '2026-01-10', outstanding: 100000, ...o,
})

describe('openFirst', () => {
  it('leaves out anything already settled', () => {
    const rows = [paper({ id: 'a' }), paper({ id: 'b', outstanding: 0 })]
    expect(openFirst(rows).map(p => p.id)).toEqual(['a'])
  })

  it('ignores a rounding crumb', () => {
    // Half a paisa left on an invoice is not an open invoice.
    expect(openFirst([paper({ id: 'a', outstanding: 0.004 })])).toEqual([])
  })

  it('puts the oldest first, whatever order they arrive in', () => {
    const rows = [
      paper({ id: 'new', date: '2026-03-01' }),
      paper({ id: 'old', date: '2026-01-01' }),
      paper({ id: 'mid', date: '2026-02-01' }),
    ]
    expect(openFirst(rows).map(p => p.id)).toEqual(['old', 'mid', 'new'])
  })

  it('breaks a same-day tie by number, so the order never wobbles', () => {
    const rows = [
      paper({ id: 'b', number: 'INV-2', date: '2026-01-01' }),
      paper({ id: 'a', number: 'INV-1', date: '2026-01-01' }),
    ]
    expect(openFirst(rows).map(p => p.id)).toEqual(['a', 'b'])
  })
})

describe('planSettlement', () => {
  it('clears everything when the money covers it', () => {
    const plan = planSettlement([paper({ id: 'a' }), paper({ id: 'b' })], 200000)
    expect(plan.lines.map(l => l.clears)).toEqual([true, true])
    expect(plan.leftover).toBe(0)
    expect(clearsEverything(plan)).toBe(true)
  })

  it('pays the oldest first and leaves the rest open', () => {
    const plan = planSettlement([
      paper({ id: 'old', date: '2026-01-01' }),
      paper({ id: 'new', date: '2026-02-01' }),
    ], 100000)
    expect(plan.lines).toHaveLength(1)
    expect(plan.lines[0].id).toBe('old')
    expect(clearsEverything(plan)).toBe(false)
  })

  it('part-pays the one the money runs out on', () => {
    const plan = planSettlement([paper({ id: 'a' })], 40000)
    expect(plan.lines[0].apply).toBe(40000)
    expect(plan.lines[0].clears).toBe(false)
  })

  it('counts a rupee of rounding as cleared', () => {
    const plan = planSettlement([paper({ id: 'a', outstanding: 100000 })], 99999.998)
    expect(plan.lines[0].clears).toBe(true)
  })

  it('hands back what no invoice could take', () => {
    const plan = planSettlement([paper({ id: 'a' })], 150000)
    expect(plan.leftover).toBe(50000)
    expect(plan.owed).toBe(100000)
  })

  it('does nothing with no paper to settle', () => {
    const plan = planSettlement([], 100000)
    expect(plan.lines).toEqual([])
    expect(plan.leftover).toBe(100000)
    expect(clearsEverything(plan)).toBe(false)
  })

  it('refuses to make money out of a negative amount', () => {
    const plan = planSettlement([paper({ id: 'a' })], -5000)
    expect(plan.lines).toEqual([])
    expect(plan.leftover).toBe(0)
  })
})

describe('settleWords', () => {
  it('names them while there are few', () => {
    const plan = planSettlement([
      paper({ id: 'a', number: 'INV-204' }),
      paper({ id: 'b', number: 'INV-205', date: '2026-01-11' }),
    ], 200000)
    expect(settleWords(plan, 'customer')).toBe('Marked INV-204 and INV-205 as paid.')
  })

  it('counts them once naming would be a wall of text', () => {
    const many = ['a', 'b', 'c', 'd'].map((id, n) =>
      paper({ id, number: `INV-${n}`, date: `2026-01-0${n + 1}` }))
    expect(settleWords(planSettlement(many, 400000), 'customer'))
      .toBe('Marked 4 invoices as paid.')
  })

  it('says when one is only part-paid', () => {
    const plan = planSettlement([paper({ id: 'a', number: 'INV-204' })], 40000)
    expect(settleWords(plan, 'customer')).toBe('part-paid INV-204.')
  })

  it('calls the supplier side a bill', () => {
    const plan = planSettlement([paper({ id: 'a', number: 'B-1' })], 100000)
    expect(settleWords(plan, 'supplier')).toBe('Marked B-1 as paid.')
  })

  it('owns up to money nothing could absorb', () => {
    const plan = planSettlement([paper({ id: 'a', number: 'INV-1' })], 150000)
    expect(settleWords(plan, 'customer')).toBe('Marked INV-1 as paid, 50000.00 left over as an advance.')
  })

  it('says plainly when there was nothing to settle', () => {
    expect(settleWords(planSettlement([], 1000), 'customer'))
      .toBe('There is no open invoice on this order.')
  })
})
