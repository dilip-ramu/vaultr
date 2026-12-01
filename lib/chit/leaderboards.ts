// Who matters, in a chit book.
//
// The overview said how much came in today and how many groups are running.
// Useful, and it answers none of the questions actually asked at the end of
// a year: who is worth keeping happy, who brings people in, who has been
// here since the beginning, and who quietly pays everything on time.
//
// A chit is a relationship business. These are the four facts that decide
// who gets the call before a new group opens.
//
// All of it is arithmetic over rows that are already on the screen
// elsewhere. Nothing here reads the database, so every ranking can be
// tested — and a ranking nobody can check is a ranking nobody should act
// on.

export interface MemberRow {
  id: string
  name: string
  member_code?: string | null
  /** Who brought them in. */
  referred_by_member_id?: string | null
  created_at?: string | null
}

/** One seat in one group. A member with two seats appears twice. */
export interface SeatRow {
  group_id: string
  member_id: string
}

export interface GroupRow {
  id: string
  chit_value: number
  members: number
  status?: string | null
}

export interface PaymentRow {
  member_id: string
  amount: number
  paid_date?: string | null
}

export interface WinRow {
  group_id: string
  winner_member_id?: string | null
}

export interface MemberStanding {
  id: string
  name: string
  code: string | null
  /** Seats held, across every group. */
  seats: number
  /** Chit value of every seat added up — what they have committed to. */
  committed: number
  /** Everything they have actually paid in. */
  paid: number
  /** Auctions won. */
  wins: number
  /** People they brought in themselves. */
  referred: number
  /** Everyone below them, referrals of referrals included. */
  downline: number
  /** What the people they brought in have committed. */
  broughtValue: number
  /** The day they joined the book. */
  since: string | null
}

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100

/**
 * Everything worth knowing about each member, in one pass.
 *
 * Committed value counts a SEAT, not a member: two seats in a five lakh
 * group is ten lakhs of commitment, and a chit operator who forgets that
 * ranks their biggest customer second.
 */
export function standings(i: {
  members: readonly MemberRow[]
  seats: readonly SeatRow[]
  groups: readonly GroupRow[]
  payments?: readonly PaymentRow[]
  wins?: readonly WinRow[]
  /** Count only groups that are running. Default: all of them. */
  activeOnly?: boolean
}): MemberStanding[] {
  const groupById = new Map(i.groups.map(g => [g.id, g]))
  const counts = (g: GroupRow | undefined) =>
    !!g && (!i.activeOnly || (g.status ?? 'active') === 'active')

  const seatsBy = new Map<string, number>()
  const committedBy = new Map<string, number>()
  for (const s of i.seats) {
    const g = groupById.get(s.group_id)
    if (!counts(g)) continue
    seatsBy.set(s.member_id, (seatsBy.get(s.member_id) ?? 0) + 1)
    committedBy.set(s.member_id, (committedBy.get(s.member_id) ?? 0) + (Number(g!.chit_value) || 0))
  }

  const paidBy = new Map<string, number>()
  for (const p of i.payments ?? []) {
    paidBy.set(p.member_id, (paidBy.get(p.member_id) ?? 0) + (Number(p.amount) || 0))
  }

  const winsBy = new Map<string, number>()
  for (const w of i.wins ?? []) {
    if (!w.winner_member_id) continue
    winsBy.set(w.winner_member_id, (winsBy.get(w.winner_member_id) ?? 0) + 1)
  }

  // Who brought whom. Only a referral pointing at a member on the roster
  // counts — a deleted member leaves a dangling id behind.
  const known = new Set(i.members.map(m => m.id))
  const children = new Map<string, string[]>()
  for (const m of i.members) {
    const by = m.referred_by_member_id
    if (!by || by === m.id || !known.has(by)) continue
    children.set(by, [...(children.get(by) ?? []), m.id])
  }

  /** Everyone below a member, however many steps down. */
  function downlineOf(id: string): string[] {
    const out: string[] = []
    const seen = new Set<string>([id])
    const queue = [...(children.get(id) ?? [])]
    while (queue.length > 0) {
      const next = queue.shift() as string
      // A referral loop in the data must not become an infinite loop here.
      if (seen.has(next)) continue
      seen.add(next)
      out.push(next)
      queue.push(...(children.get(next) ?? []))
    }
    return out
  }

  return i.members.map(m => {
    const direct = children.get(m.id) ?? []
    const below = downlineOf(m.id)
    return {
      id: m.id,
      name: m.name,
      code: m.member_code ?? null,
      seats: seatsBy.get(m.id) ?? 0,
      committed: r2(committedBy.get(m.id) ?? 0),
      paid: r2(paidBy.get(m.id) ?? 0),
      wins: winsBy.get(m.id) ?? 0,
      referred: direct.length,
      downline: below.length,
      broughtValue: r2(direct.reduce((t, id) => t + (committedBy.get(id) ?? 0), 0)),
      since: m.created_at ? String(m.created_at).slice(0, 10) : null,
    }
  })
}

export type BoardKey = 'committed' | 'paid' | 'referred' | 'loyal'

export interface BoardRow extends MemberStanding {
  rank: number
}

/**
 * The top few on one measure.
 *
 * Every board breaks a tie the same way: the bigger commitment first, then
 * the name, so the order never wobbles between two page loads. Members with
 * nothing to show on that measure are left out rather than listed at zero —
 * a leaderboard of noughts is just the member list again.
 */
export function board(rows: readonly MemberStanding[], key: BoardKey, limit = 5): BoardRow[] {
  const value = (r: MemberStanding): number =>
    key === 'committed' ? r.committed
      : key === 'paid' ? r.paid
      : key === 'referred' ? r.referred
      : 0

  let pool = rows.filter(r => (key === 'loyal' ? !!r.since && r.seats > 0 : value(r) > 0))

  pool = pool.slice().sort((a, b) => {
    if (key === 'loyal') {
      // Longest standing: the earliest date first.
      const d = String(a.since).localeCompare(String(b.since))
      if (d !== 0) return d
    } else {
      const v = value(b) - value(a)
      if (v !== 0) return v
      // A referrer who brought in more money outranks one who brought more
      // names, which is the question actually being asked.
      if (key === 'referred' && b.broughtValue !== a.broughtValue) return b.broughtValue - a.broughtValue
      if (b.committed !== a.committed) return b.committed - a.committed
    }
    return a.name.localeCompare(b.name)
  })

  return pool.slice(0, limit).map((r, n) => ({ ...r, rank: n + 1 }))
}

/** Months between a date and today, for 'with you 3 years'. */
export function monthsSince(since: string | null, today: string): number {
  if (!since) return 0
  const a = /^(\d{4})-(\d{2})/.exec(since)
  const b = /^(\d{4})-(\d{2})/.exec(today)
  if (!a || !b) return 0
  const months = (Number(b[1]) - Number(a[1])) * 12 + (Number(b[2]) - Number(a[2]))
  return Math.max(0, months)
}

/** '3 years', '7 months', 'joined this month'. */
export function sinceWords(since: string | null, today: string): string {
  const m = monthsSince(since, today)
  if (m <= 0) return 'joined this month'
  if (m < 12) return `${m} month${m === 1 ? '' : 's'}`
  const years = Math.floor(m / 12)
  const rest = m % 12
  const y = `${years} year${years === 1 ? '' : 's'}`
  return rest === 0 ? y : `${y} ${rest} month${rest === 1 ? '' : 's'}`
}

/** What the book is worth in total, for the line above the boards. */
export function bookTotals(rows: readonly MemberStanding[]): {
  members: number
  seats: number
  committed: number
  paid: number
  referredIn: number
} {
  return {
    members: rows.filter(r => r.seats > 0).length,
    seats: rows.reduce((t, r) => t + r.seats, 0),
    committed: r2(rows.reduce((t, r) => t + r.committed, 0)),
    paid: r2(rows.reduce((t, r) => t + r.paid, 0)),
    referredIn: rows.filter(r => r.referred > 0).length,
  }
}
