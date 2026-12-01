import { describe, it, expect } from 'vitest'
import {
  splitEqually, shareTotal, sharedCostProblem, sharedCostWords, type CostOrder,
} from '@/lib/orders/sharedCost'

const orders = (n: number): CostOrder[] =>
  Array.from({ length: n }, (_, i) => ({ id: `o${i + 1}`, number: `ORD-${i + 1}` }))

describe('splitEqually', () => {
  it('divides a round number evenly', () => {
    expect(splitEqually(90000, orders(3)).map(s => s.share)).toEqual([30000, 30000, 30000])
  })

  it('loses nothing to rounding', () => {
    // 100 / 3 is the case that goes wrong by hand.
    const shares = splitEqually(100, orders(3))
    expect(shares.map(s => s.share)).toEqual([33.34, 33.33, 33.33])
    expect(shareTotal(shares)).toBe(100)
  })

  it('still adds up on an awkward amount across seven', () => {
    const shares = splitEqually(12345.67, orders(7))
    expect(shareTotal(shares)).toBe(12345.67)
  })

  it('puts the odd paisa on the first orders, one each', () => {
    const shares = splitEqually(10, orders(4))      // 2.50 each, exact
    expect(shares.map(s => s.share)).toEqual([2.5, 2.5, 2.5, 2.5])
    const odd = splitEqually(10.01, orders(4))      // one paisa to share out
    expect(odd.map(s => s.share)).toEqual([2.51, 2.5, 2.5, 2.5])
    expect(shareTotal(odd)).toBe(10.01)
  })

  it('divides a credit the same way', () => {
    const shares = splitEqually(-100, orders(3))
    expect(shareTotal(shares)).toBe(-100)
  })

  it('gives one order the whole thing', () => {
    expect(splitEqually(5000, orders(1))[0].share).toBe(5000)
  })

  it('has nothing to say with no orders', () => {
    expect(splitEqually(5000, [])).toEqual([])
  })

  it('carries the order number through, for the line on each order', () => {
    expect(splitEqually(100, orders(2)).map(s => s.number)).toEqual(['ORD-1', 'ORD-2'])
  })
})

describe('sharedCostProblem', () => {
  const base = { name: 'Freight', amount: 90000, date: '2026-03-01', orders: orders(2) }

  it('asks for orders first', () => {
    expect(sharedCostProblem({ ...base, orders: [] })).toBe('Tick the orders this cost belongs to.')
  })

  it('asks what it is', () => {
    expect(sharedCostProblem({ ...base, name: '  ' })).toBe('What is the cost? Freight, clearing, inspection.')
  })

  it('asks how much', () => {
    expect(sharedCostProblem({ ...base, amount: 0 })).toBe('How much was it?')
  })

  it('asks when', () => {
    expect(sharedCostProblem({ ...base, date: '' })).toBe('What date?')
  })

  it('passes a cost that holds together', () => {
    expect(sharedCostProblem(base)).toBeNull()
  })
})

describe('sharedCostWords', () => {
  it('says what each order takes', () => {
    expect(sharedCostWords({ name: 'Freight', amount: 90000, date: '2026-03-01', orders: orders(3) }))
      .toBe('Freight split 3 ways — 30000.00 on each.')
  })

  it('owns up to the odd paisa', () => {
    expect(sharedCostWords({ name: 'Clearing', amount: 100, date: '2026-03-01', orders: orders(3) }))
      .toBe('Clearing split 3 ways — 33.34 on the first, 33.33 on the rest.')
  })
})
