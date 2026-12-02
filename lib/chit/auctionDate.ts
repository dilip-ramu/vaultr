// Correcting the date an auction was held on.
//
// WHY THIS IS A SEPARATE THING FROM RE-CONDUCTING
//
// Re-conducting a month recalculates the bid, the commission, the dividend
// and the payout, so it is refused once the payout has been paid: that is
// real money, already out of the account.
//
// A DATE is not money. Three auctions keyed in on the same evening all
// carry that evening's date, and every member then looks like they paid
// early — the pays-in figure reads from these dates, so a wrong date here
// is a wrong verdict on a dozen people. Fixing it must stay possible after
// the payout, because that is exactly when somebody notices.
//
// Pure. Nothing here is allowed to touch money, and nothing does.

const ISO = /^\d{4}-\d{2}-\d{2}$/

export interface DateCheck {
  ok: boolean
  date: string | null
  reason?: string
}

/**
 * Is this a date an auction could have been held on?
 *
 * Deliberately permissive. A correction is somebody who knows what happened
 * typing what happened; the job here is to catch a slip of the keyboard, not
 * to argue with them.
 */
export function auctionDateProblem(raw: unknown, i: {
  today: string
  /** The chit's own start date, when it has one. */
  startDate?: string | null
}): DateCheck {
  const date = String(raw ?? '').slice(0, 10)
  if (!ISO.test(date)) return { ok: false, date: null, reason: 'Pick a date.' }
  if (Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    return { ok: false, date: null, reason: 'That is not a real date.' }
  }
  if (date > i.today) {
    // An auction that has been recorded has happened. A future date would
    // make everybody's payment look early for ever.
    return { ok: false, date: null, reason: 'An auction cannot have been held in the future.' }
  }
  const start = String(i.startDate ?? '').slice(0, 10)
  if (ISO.test(start) && date < start) {
    return { ok: false, date: null, reason: `The chit started on ${start}. An auction cannot be before that.` }
  }
  return { ok: true, date }
}

/**
 * Does this date sit oddly among the other months?
 *
 * A WARNING, not a refusal. Months usually run in order, and one that does
 * not is worth a second look — but a chit that skipped December and held
 * two in January is a real thing that happened, and the app should not
 * pretend otherwise.
 */
export function outOfOrderNote(
  month: number,
  date: string,
  others: readonly { month_number: number; auction_date?: string | null }[],
): string | null {
  const before = others
    .filter(o => o.month_number < month && o.auction_date)
    .sort((a, b) => b.month_number - a.month_number)[0]
  const after = others
    .filter(o => o.month_number > month && o.auction_date)
    .sort((a, b) => a.month_number - b.month_number)[0]

  if (before && String(before.auction_date).slice(0, 10) > date) {
    return `Month ${before.month_number} was held on ${String(before.auction_date).slice(0, 10)}, which is later. Saved anyway.`
  }
  if (after && String(after.auction_date).slice(0, 10) < date) {
    return `Month ${after.month_number} was held on ${String(after.auction_date).slice(0, 10)}, which is earlier. Saved anyway.`
  }
  return null
}

/** What changes when this date moves: the figure every member is judged by. */
export function dateChangeWords(from: string | null, to: string): string {
  const was = String(from ?? '').slice(0, 10)
  if (!was) return `Auction date set to ${to}.`
  if (was === to) return 'Unchanged.'
  return `Auction date moved from ${was} to ${to}. Everybody's pays-in figure for this month moves with it.`
}
