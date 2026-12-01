// One cost, several orders.
//
// A freight bill covers three shipments. A clearing agent invoices for the
// month. Entering it three times means inventing three numbers that add up
// to the bill, and they never quite do — a rupee goes missing and the P/L
// on one order is quietly wrong.
//
// So the bill is entered once and divided. Equally, which is what you asked
// for: the same cost against each order, with the odd paisa landing on the
// first one so the shares add back to the bill EXACTLY. A split that does
// not add up is the whole reason for doing this in code.
//
// Pure. The route writes one cost line per order.

export interface CostOrder {
  id: string
  number: string
  /** Shown when picking between orders, since a number alone is not a memory. */
  customerName?: string | null
}

export interface CostShare {
  orderId: string
  number: string
  share: number
}

const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * Divide equally, to the paisa, with nothing lost.
 *
 * 100 across 3 is 33.34 + 33.33 + 33.33, not three times 33.33 with a paisa
 * unaccounted for. The remainder goes on the first orders, one paisa each,
 * so the shares always add to the total.
 */
export function splitEqually(total: number, orders: readonly CostOrder[]): CostShare[] {
  const n = orders.length
  if (n === 0) return []

  // Work in paise so the division is exact and nothing rounds twice.
  const paise = Math.round((Number(total) || 0) * 100)
  const base = Math.trunc(paise / n)
  let spare = paise - base * n        // 0 .. n-1, and negative on a credit

  const step = spare >= 0 ? 1 : -1
  let left = Math.abs(spare)

  return orders.map(o => {
    const extra = left > 0 ? step : 0
    if (left > 0) left -= 1
    spare -= extra
    return { orderId: o.id, number: o.number, share: r2((base + extra) / 100) }
  })
}

/** What the shares add up to — the check worth having on screen. */
export function shareTotal(shares: readonly CostShare[]): number {
  return r2(shares.reduce((t, s) => t + s.share, 0))
}

export interface SharedCostDraft {
  name: string
  amount: number
  date: string
  orders: readonly CostOrder[]
  /** Optional: post one bank entry for the money as well. */
  accountId?: string | null
}

export function sharedCostProblem(d: SharedCostDraft): string | null {
  if (d.orders.length < 1) return 'Tick the orders this cost belongs to.'
  if (!d.name.trim()) return 'What is the cost? Freight, clearing, inspection.'
  if (!(Number(d.amount) > 0)) return 'How much was it?'
  if (!d.date) return 'What date?'
  return null
}

/** The sentence afterwards. */
export function sharedCostWords(d: SharedCostDraft): string {
  const shares = splitEqually(d.amount, d.orders)
  if (shares.length === 0) return 'Nothing to divide.'
  const each = shares[0].share
  const even = shares.every(s => s.share === each)
  return even
    ? `${d.name.trim()} split ${shares.length} ways — ${each.toFixed(2)} on each.`
    : `${d.name.trim()} split ${shares.length} ways — ${each.toFixed(2)} on the first, ${shares[shares.length - 1].share.toFixed(2)} on the rest.`
}
