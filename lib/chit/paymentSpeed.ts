// How long a member takes to pay.
//
// The books already know. Every collection has a date and every auctioned
// month has one, and the gap between them is the only honest measure of a
// member there is: not whether they owe money today, but how long they
// usually take.
//
// WHY PER MONTH AND NOT PER RECEIPT
//
// A member who pays one month in three instalments has not been slow three
// times; they have been slow once. So each MONTH of each group is measured
// once, from its auction to the day the last rupee for it came in. Someone
// who clears two months today, one auctioned 47 days ago and one 17, took
// 47 and 17 — an average of 32. That is the number this produces.
//
// Pure. A figure that labels a customer slow had better be checkable.

export interface CollectionRow {
  member_id: string
  group_id: string
  month_number: number
  paid_date?: string | null
  /**
   * Days this month should count as, overriding the dates.
   *
   * For the seat an operator takes himself to fill a group: his own money
   * moving between his own pockets is not a late payment, and leaving it in
   * drags an average that is supposed to describe customers. Zero means
   * "treat it as paid on the day"; any number is allowed, because the honest
   * figure is sometimes neither zero nor what the dates say.
   */
  stats_days?: number | null
}

export interface AuctionRow {
  group_id: string
  month_number: number
  auction_date?: string | null
}

/** A month a member still owes, so the clock on it is still running. */
export interface OpenDueRow {
  member_id: string
  group_id: string
  month_number: number
}

/** A seat. Every auctioned month of that group is owed by whoever sits in it. */
export interface SeatRow {
  member_id: string
  group_id: string
}

export interface Speed {
  /** Average days from auction to payment. Null when nothing can be measured. */
  days: number | null
  /** How many month-dues that average is built from. */
  months: number
  fastest: number | null
  slowest: number | null
  /** Months cleared before the auction was even held. */
  early: number
  /** Months still owed, counted as the days they have run so far. */
  pending: number
}

const EMPTY: Speed = { days: null, months: 0, fastest: null, slowest: null, early: 0, pending: 0 }

/** Whole days from one ISO date to another. Negative when `to` is earlier. */
export function daysApart(from: string, to: string): number | null {
  const a = Date.parse(`${String(from).slice(0, 10)}T00:00:00Z`)
  const b = Date.parse(`${String(to).slice(0, 10)}T00:00:00Z`)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  return Math.round((b - a) / 86400000)
}

/**
 * Every member's average, across every seat in every group.
 *
 * A payment for a month with no auction on record is skipped rather than
 * guessed at: there is no day to count from, and inventing one would put a
 * number against a member that cannot be explained to them.
 */
export function paymentSpeeds(i: {
  collections: readonly CollectionRow[]
  auctions: readonly AuctionRow[]
  /**
   * Months still owed. Counted as the days they have run SO FAR, which is
   * the whole point: a member sitting on an unpaid month for forty days has
   * a worse record than one who paid in ten, and leaving the month out
   * until it is settled flatters them until the day they finally pay.
   * Tomorrow the same month counts as one more.
   */
  openDues?: readonly OpenDueRow[]
  /**
   * Seats, which is the better source of what is owed: every month a group
   * has auctioned is owed by everyone sitting in it. A receivables row can
   * be missing; a seat and an auction cannot, and a member who has paid
   * nothing at all should still read as "so many days and counting" rather
   * than as nothing to measure.
   */
  seats?: readonly SeatRow[]
  /** Today, so the running count is measured from somewhere. */
  today?: string
}): Map<string, Speed> {
  const auctionOn = new Map<string, string>()
  for (const a of i.auctions) {
    const d = String(a.auction_date ?? '').slice(0, 10)
    if (d) auctionOn.set(`${a.group_id}:${a.month_number}`, d)
  }

  // The day each month-due was finally cleared: the LAST payment towards it.
  // Paying in instalments is one slow month, not three.
  //
  // A receipt carrying stats_days settles the whole month at that figure. If
  // two receipts for one month disagree, the later one wins — it was the
  // later decision.
  const clearedOn = new Map<string, { member: string; date: string; override: number | null }>()
  for (const c of i.collections) {
    const paid = String(c.paid_date ?? '').slice(0, 10)
    if (!paid) continue
    const key = `${c.member_id}:${c.group_id}:${c.month_number}`
    const had = clearedOn.get(key)
    const override = typeof c.stats_days === 'number' && Number.isFinite(c.stats_days)
      ? Math.max(0, Math.round(c.stats_days))
      : null
    if (!had || paid > had.date) {
      // A later receipt moves the cleared date, but silence is not a
      // decision: an override already made stands until another is made.
      clearedOn.set(key, { member: c.member_id, date: paid, override: override ?? had?.override ?? null })
    } else if (override != null) {
      clearedOn.set(key, { ...had, override })
    }
  }

  const gathered = new Map<string, number[]>()
  const early = new Map<string, number>()

  for (const [key, { member, date, override }] of clearedOn) {
    const [, groupId, month] = key.split(':')

    // A month told what it counts as needs no auction to measure against.
    if (override != null) {
      gathered.set(member, [...(gathered.get(member) ?? []), override])
      continue
    }

    const auction = auctionOn.get(`${groupId}:${month}`)
    if (!auction) continue
    const days = daysApart(auction, date)
    if (days == null) continue

    if (days < 0) {
      // Paid before the auction was held. Not slow by any reading, and
      // counting it as a negative would flatter the average into nonsense.
      early.set(member, (early.get(member) ?? 0) + 1)
      gathered.set(member, [...(gathered.get(member) ?? []), 0])
      continue
    }
    gathered.set(member, [...(gathered.get(member) ?? []), days])
  }

  // Months still owed. The clock started at the auction and has not stopped.
  const pendingBy = new Map<string, number>()
  const today = i.today ?? new Date().toISOString().slice(0, 10)

  // What each group has auctioned, for working out what a seat owes.
  const monthsOf = new Map<string, { month: number; date: string }[]>()
  for (const a of i.auctions) {
    const d = String(a.auction_date ?? '').slice(0, 10)
    if (!d) continue
    monthsOf.set(a.group_id, [...(monthsOf.get(a.group_id) ?? []), { month: a.month_number, date: d }])
  }

  const dues: OpenDueRow[] = [...(i.openDues ?? [])]
  for (const seat of i.seats ?? []) {
    for (const m of monthsOf.get(seat.group_id) ?? []) {
      dues.push({ member_id: seat.member_id, group_id: seat.group_id, month_number: m.month })
    }
  }

  // Two seats in one group do not owe the same month twice.
  const counted = new Set<string>()
  for (const d of dues) {
    const key = `${d.member_id}:${d.group_id}:${d.month_number}`
    // Already cleared: not open, whatever the receivable row still says.
    if (clearedOn.has(key) || counted.has(key)) continue
    counted.add(key)
    const auction = auctionOn.get(`${d.group_id}:${d.month_number}`)
    if (!auction) continue
    const days = daysApart(auction, today)
    if (days == null || days < 0) continue
    gathered.set(d.member_id, [...(gathered.get(d.member_id) ?? []), days])
    pendingBy.set(d.member_id, (pendingBy.get(d.member_id) ?? 0) + 1)
  }

  const out = new Map<string, Speed>()
  for (const [member, list] of gathered) {
    if (list.length === 0) { out.set(member, EMPTY); continue }
    const total = list.reduce((t, d) => t + d, 0)
    out.set(member, {
      days: Math.round(total / list.length),
      months: list.length,
      fastest: Math.min(...list),
      slowest: Math.max(...list),
      early: early.get(member) ?? 0,
      pending: pendingBy.get(member) ?? 0,
    })
  }
  return out
}

/** '32 days', 'same day', '—'. */
export function speedWords(s: Speed | undefined): string {
  if (!s || s.days == null) return '—'
  if (s.days === 0) return 'same day'
  return `${s.days} day${s.days === 1 ? '' : 's'}`
}

/** What it is built from, for the line underneath. */
export function speedDetail(s: Speed | undefined): string | null {
  if (!s || s.days == null || s.months === 0) return null
  const bits = [`${s.months} month${s.months === 1 ? '' : 's'}`]
  if (s.fastest != null && s.slowest != null && s.fastest !== s.slowest) {
    bits.push(`${s.fastest}–${s.slowest} days`)
  }
  if (s.early > 0) bits.push(`${s.early} paid early`)
  if (s.pending > 0) bits.push(`${s.pending} still owing`)
  return bits.join(' · ')
}

/**
 * A rough reading, for colour.
 *
 * The cut-offs are deliberately generous: a chit is not a credit card, and
 * a fortnight is normal. Red is for a pattern, not a bad month.
 */
export function speedTone(s: Speed | undefined): 'good' | 'fine' | 'slow' | 'none' {
  if (!s || s.days == null) return 'none'
  if (s.days <= 7) return 'good'
  if (s.days <= 30) return 'fine'
  return 'slow'
}

/** One month of one seat, with its workings shown. */
export interface SpeedLine {
  /** True while the month is still owed and the count is still running. */
  open?: boolean
  /** The collection row carrying the decision, so a toggle knows what to patch. */
  collectionId: string | null
  groupId: string
  monthNumber: number
  auctionDate: string | null
  clearedOn: string
  /** What it counts as. */
  days: number | null
  /** True when that figure was typed rather than read off the dates. */
  marked: boolean
  /** What the dates alone would have said. */
  byDates: number | null
}

/**
 * The rows behind one member's average.
 *
 * An average nobody can check is an average nobody should act on — and the
 * first thing anybody does on seeing "32 days" is ask which months.
 */
export function speedLines(i: {
  memberId: string
  collections: readonly (CollectionRow & { id?: string | null })[]
  auctions: readonly AuctionRow[]
  openDues?: readonly OpenDueRow[]
  seats?: readonly SeatRow[]
  today?: string
}): SpeedLine[] {
  const auctionOn = new Map<string, string>()
  for (const a of i.auctions) {
    const d = String(a.auction_date ?? '').slice(0, 10)
    if (d) auctionOn.set(`${a.group_id}:${a.month_number}`, d)
  }

  const byMonth = new Map<string, SpeedLine>()
  for (const c of i.collections) {
    if (c.member_id !== i.memberId) continue
    const paid = String(c.paid_date ?? '').slice(0, 10)
    if (!paid) continue

    const key = `${c.group_id}:${c.month_number}`
    const auction = auctionOn.get(key) ?? null
    const byDates = auction ? daysApart(auction, paid) : null
    const override = typeof c.stats_days === 'number' && Number.isFinite(c.stats_days)
      ? Math.max(0, Math.round(c.stats_days))
      : null

    const had = byMonth.get(key)
    const later = !had || paid > had.clearedOn
    const marked = override != null || (had?.marked ?? false)
    const days = override ?? (marked && had ? had.days : (byDates == null ? null : Math.max(0, byDates)))

    if (later || override != null) {
      byMonth.set(key, {
        // The row that carries the decision, or the latest one, which is
        // where a decision would be written.
        collectionId: (c.id as string | null) ?? had?.collectionId ?? null,
        groupId: c.group_id,
        monthNumber: c.month_number,
        auctionDate: auction,
        clearedOn: later ? paid : (had?.clearedOn ?? paid),
        days,
        marked,
        byDates: later ? byDates : (had?.byDates ?? byDates),
      })
    }
  }

  // Months still owed, counted as the days they have run so far.
  const today = i.today ?? new Date().toISOString().slice(0, 10)

  const owed: OpenDueRow[] = [...(i.openDues ?? [])]
  for (const seat of i.seats ?? []) {
    if (seat.member_id !== i.memberId) continue
    for (const a of i.auctions) {
      if (a.group_id !== seat.group_id) continue
      owed.push({ member_id: seat.member_id, group_id: seat.group_id, month_number: a.month_number })
    }
  }

  for (const d of owed) {
    if (d.member_id !== i.memberId) continue
    const key = `${d.group_id}:${d.month_number}`
    if (byMonth.has(key)) continue
    const auction = auctionOn.get(key) ?? null
    if (!auction) continue
    const days = daysApart(auction, today)
    if (days == null || days < 0) continue
    byMonth.set(key, {
      open: true,
      collectionId: null,
      groupId: d.group_id,
      monthNumber: d.month_number,
      auctionDate: auction,
      clearedOn: '',
      days,
      marked: false,
      byDates: days,
    })
  }

  return [...byMonth.values()].sort((a, b) =>
    (b.days ?? -1) - (a.days ?? -1) || b.clearedOn.localeCompare(a.clearedOn))
}

/**
 * What one month's row says.
 *
 * "Same day" was wrong for a month paid BEFORE its auction. The average
 * counts it as nothing — being early is not being late — but telling
 * somebody a payment made three days before the auction happened on the
 * day is how a figure loses its credibility. The row says what happened.
 */
export function lineWords(l: Pick<SpeedLine, 'days' | 'marked' | 'byDates' | 'open'>): string {
  // Still owed: the count is running, so say so.
  if (l.open) return l.days === 0 ? 'owed today' : `${l.days}d owing`
  // A month told what it counts as says that, and nothing else: the dates
  // are printed beside it anyway.
  if (l.marked) return l.days === 0 ? 'same day' : `${l.days}d`
  if (l.days == null) return '—'
  if (l.byDates != null && l.byDates < 0) {
    const early = Math.abs(l.byDates)
    return `${early}d early`
  }
  if (l.days === 0) return 'same day'
  return `${l.days}d`
}
