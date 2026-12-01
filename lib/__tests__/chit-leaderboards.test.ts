import { describe, it, expect } from 'vitest'
import {
  standings, board, monthsSince, sinceWords, bookTotals,
  type MemberRow, type SeatRow, type GroupRow,
} from '@/lib/chit/leaderboards'

const members: MemberRow[] = [
  { id: 'a', name: 'Anand', member_code: 'M-001', created_at: '2022-04-01' },
  { id: 'b', name: 'Bala', member_code: 'M-002', referred_by_member_id: 'a', created_at: '2023-06-01' },
  { id: 'c', name: 'Chitra', member_code: 'M-003', referred_by_member_id: 'a', created_at: '2024-01-01' },
  { id: 'd', name: 'Deepa', member_code: 'M-004', referred_by_member_id: 'b', created_at: '2025-02-01' },
  { id: 'e', name: 'Elango', member_code: 'M-005', created_at: '2026-01-01' },
]

const groups: GroupRow[] = [
  { id: 'g1', chit_value: 500000, members: 20, status: 'active' },
  { id: 'g2', chit_value: 1000000, members: 25, status: 'active' },
  { id: 'g3', chit_value: 200000, members: 10, status: 'cancelled' },
]

const seats: SeatRow[] = [
  { group_id: 'g1', member_id: 'a' },
  { group_id: 'g2', member_id: 'a' },   // two seats, two groups
  { group_id: 'g1', member_id: 'b' },
  { group_id: 'g1', member_id: 'b' },   // two seats in the SAME group
  { group_id: 'g1', member_id: 'c' },
  { group_id: 'g3', member_id: 'e' },   // only in a cancelled group
]

const base = { members, seats, groups }

describe('standings', () => {
  it('counts a seat, not a member', () => {
    // Two seats in one group is twice the commitment. Counting the member
    // once ranks your biggest customer second.
    const s = standings(base).find(r => r.id === 'b')!
    expect(s.seats).toBe(2)
    expect(s.committed).toBe(1000000)
  })

  it('adds up commitment across different groups', () => {
    const s = standings(base).find(r => r.id === 'a')!
    expect(s.committed).toBe(1500000)
  })

  it('can leave out groups that are not running', () => {
    const all = standings(base).find(r => r.id === 'e')!
    const live = standings({ ...base, activeOnly: true }).find(r => r.id === 'e')!
    expect(all.seats).toBe(1)
    expect(live.seats).toBe(0)
  })

  it('counts who they brought in, and who those brought in', () => {
    const a = standings(base).find(r => r.id === 'a')!
    expect(a.referred).toBe(2)     // Bala and Chitra
    expect(a.downline).toBe(3)     // and Deepa, below Bala
  })

  it('values the people they brought in', () => {
    const a = standings(base).find(r => r.id === 'a')!
    // Bala 10,00,000 + Chitra 5,00,000.
    expect(a.broughtValue).toBe(1500000)
  })

  it('ignores a referral pointing at nobody', () => {
    const ghost: MemberRow[] = [{ id: 'x', name: 'X', referred_by_member_id: 'deleted-member' }]
    expect(standings({ ...base, members: ghost })[0].referred).toBe(0)
  })

  it('survives a referral loop instead of hanging', () => {
    const loop: MemberRow[] = [
      { id: 'p', name: 'P', referred_by_member_id: 'q' },
      { id: 'q', name: 'Q', referred_by_member_id: 'p' },
    ]
    const s = standings({ ...base, members: loop })
    expect(s.find(r => r.id === 'p')!.downline).toBe(1)
  })

  it('adds up what each member paid', () => {
    const s = standings({ ...base, payments: [
      { member_id: 'a', amount: 25000 }, { member_id: 'a', amount: 25000 },
      { member_id: 'b', amount: 40000 },
    ] })
    expect(s.find(r => r.id === 'a')!.paid).toBe(50000)
  })

  it('counts auctions won, and ignores a month nobody won', () => {
    const s = standings({ ...base, wins: [
      { group_id: 'g1', winner_member_id: 'c' },
      { group_id: 'g1', winner_member_id: null },
    ] })
    expect(s.find(r => r.id === 'c')!.wins).toBe(1)
  })
})

describe('board', () => {
  const rows = standings({ ...base, payments: [{ member_id: 'c', amount: 90000 }] })

  it('ranks the biggest commitment first', () => {
    const top = board(rows, 'committed', 3)
    expect(top.map(r => r.id)).toEqual(['a', 'b', 'c'])
    expect(top[0].rank).toBe(1)
  })

  it('leaves out anyone with nothing on that measure', () => {
    // Only Chitra has paid anything.
    expect(board(rows, 'paid').map(r => r.id)).toEqual(['c'])
  })

  it('ranks referrers by people, then by the money they brought', () => {
    expect(board(rows, 'referred').map(r => r.id)).toEqual(['a', 'b'])
  })

  it('puts the longest standing member first', () => {
    expect(board(rows, 'loyal', 2).map(r => r.id)).toEqual(['a', 'b'])
  })

  it('never wobbles between two page loads', () => {
    const tied = standings({
      members: [
        { id: '1', name: 'Zara', created_at: '2024-01-01' },
        { id: '2', name: 'Arun', created_at: '2024-01-01' },
      ],
      seats: [{ group_id: 'g1', member_id: '1' }, { group_id: 'g1', member_id: '2' }],
      groups,
    })
    expect(board(tied, 'committed').map(r => r.name)).toEqual(['Arun', 'Zara'])
  })

  it('has nothing to show on an empty book', () => {
    expect(board([], 'committed')).toEqual([])
  })
})

describe('how long they have been here', () => {
  it('counts whole months', () => {
    expect(monthsSince('2026-01-15', '2026-12-01')).toBe(11)
    expect(monthsSince(null, '2026-12-01')).toBe(0)
  })

  it('says it the way a person would', () => {
    expect(sinceWords('2026-12-20', '2026-12-01')).toBe('joined this month')
    expect(sinceWords('2026-05-01', '2026-12-01')).toBe('7 months')
    expect(sinceWords('2024-12-01', '2026-12-01')).toBe('2 years')
    expect(sinceWords('2024-09-01', '2026-12-01')).toBe('2 years 3 months')
  })
})

describe('bookTotals', () => {
  it('counts only members who actually hold a seat', () => {
    const t = bookTotals(standings(base))
    expect(t.members).toBe(4)      // Deepa holds none
    expect(t.seats).toBe(6)
  })

  it('adds up the whole book', () => {
    const t = bookTotals(standings(base))
    expect(t.committed).toBe(3200000)
    expect(t.referredIn).toBe(2)   // Anand and Bala brought people in
  })
})
