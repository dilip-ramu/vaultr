// Settling the paper when the money moves.
//
// THE GAP THIS FILLS
//
// Recording a receipt on an order posted the bank entry and nothing else.
// The customer invoice it paid still read "sent", so the same money was
// chased twice: once on the order, once on the invoices page. Payroll has
// never had this problem — paying a month marks every slip in it. An order
// should behave the same way.
//
// So: when a payment settles the order, it settles the paper behind it too.
// Oldest bill first, which is how anyone pays, and only as far as the money
// goes — ten lakhs against fifteen lakhs of invoices clears the older ones
// and leaves the rest alone rather than marking everything paid.
//
// Everything here is arithmetic. No database, no request: what gets settled
// is decided before anything is written, so it can be tested and so the
// route can say in plain words what it is about to do.

/** One piece of paper with money still on it. */
export interface OpenPaper {
  id: string
  /** The invoice or bill number, for the sentence afterwards. */
  number: string | null
  /** Its date, so the oldest is settled first. */
  date: string
  /** What is still owed on it. */
  outstanding: number
}

export interface SettleLine {
  id: string
  number: string | null
  /** How much of this payment goes against this paper. */
  apply: number
  /** True when that leaves nothing on it. */
  clears: boolean
}

export interface SettlePlan {
  lines: SettleLine[]
  /** Money with no paper left to put it against. */
  leftover: number
  /** What the papers added up to before any of this. */
  owed: number
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** Oldest first, and never one with nothing left on it. */
export function openFirst(papers: readonly OpenPaper[]): OpenPaper[] {
  return papers
    .filter(p => p.outstanding > 0.005)
    .slice()
    .sort((a, b) => (a.date === b.date ? String(a.number ?? '').localeCompare(String(b.number ?? '')) : a.date.localeCompare(b.date)))
}

/**
 * Spread one payment across the open paper, oldest first.
 *
 * A payment bigger than everything outstanding clears the lot and the rest is
 * leftover — an advance, usually, and the caller says so rather than
 * inventing an invoice to swallow it.
 */
export function planSettlement(papers: readonly OpenPaper[], amount: number): SettlePlan {
  const owed = round2(openFirst(papers).reduce((t, p) => t + p.outstanding, 0))
  const lines: SettleLine[] = []
  let left = round2(Math.max(0, amount))

  for (const paper of openFirst(papers)) {
    if (left <= 0.005) break
    const apply = round2(Math.min(left, paper.outstanding))
    lines.push({
      id: paper.id,
      number: paper.number,
      apply,
      // A rupee of rounding should not keep an invoice open for ever.
      clears: apply >= paper.outstanding - 0.005,
    })
    left = round2(left - apply)
  }

  return { lines, leftover: left, owed }
}

/**
 * True when this payment leaves nothing open on that side.
 *
 * Measured against what was owed, not against the lines it touched: a
 * payment that clears the oldest invoice and never reaches the newer one
 * has cleared every line it has, and has settled nothing like the order.
 */
export function clearsEverything(plan: SettlePlan): boolean {
  if (plan.owed <= 0) return false
  const applied = plan.lines.reduce((t, l) => t + l.apply, 0)
  return applied >= plan.owed - 0.005
}

const list = (names: string[]): string => {
  if (names.length === 0) return ''
  if (names.length === 1) return names[0]
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/**
 * What just happened, for the person who pressed the button.
 *
 * Named, not counted, while the list is short: "marked INV-204 and INV-205
 * as paid" is checkable at a glance in a way that "2 invoices settled" never
 * is.
 */
export function settleWords(plan: SettlePlan, side: 'customer' | 'supplier'): string {
  const cleared = plan.lines.filter(l => l.clears)
  const part = plan.lines.filter(l => !l.clears)
  const paper = side === 'customer' ? 'invoice' : 'bill'

  if (cleared.length === 0 && part.length === 0) {
    return plan.owed > 0
      ? `No ${paper} was settled.`
      : `There is no open ${paper} on this order.`
  }

  const bits: string[] = []
  if (cleared.length > 0) {
    const names = cleared.map(l => l.number).filter((n): n is string => !!n)
    bits.push(names.length === cleared.length && cleared.length <= 3
      ? `Marked ${list(names)} as paid`
      : `Marked ${cleared.length} ${paper}${cleared.length === 1 ? '' : 's'} as paid`)
  }
  if (part.length > 0) {
    const p = part[0]
    bits.push(`part-paid ${p.number ?? `one ${paper}`}`)
  }
  if (plan.leftover > 0.005) {
    bits.push(`${plan.leftover.toFixed(2)} left over as an advance`)
  }
  return `${bits.join(', ')}.`
}

/** What was settled, kept on the payment so deleting it can put it back. */
export interface SettledRecord {
  side: 'customer' | 'supplier'
  id: string
  number: string | null
  /** How much this payment took off it. */
  apply: number
  /** What it looked like before, so the undo is exact. */
  prevStatus: string | null
  prevBalance: number | null
  prevPaid: number | null
}
