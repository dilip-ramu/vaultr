import { describe, it, expect } from 'vitest'
import {
  paymentSpeeds, speedWords, speedDetail, speedTone, daysApart, speedLines, lineWords,
  type CollectionRow, type AuctionRow, type SpeedLine,
} from '@/lib/chit/paymentSpeed'

const auctions: AuctionRow[] = [
  { group_id: 'g1', month_number: 1, auction_date: '2026-10-15' },  // 47 days before 01-12
  { group_id: 'g1', month_number: 2, auction_date: '2026-11-14' },  // 17 days before
  { group_id: 'g2', month_number: 1, auction_date: '2026-11-01' },
]

const paid = (over: Partial<CollectionRow> & { member_id: string }): CollectionRow => ({
  group_id: 'g1', month_number: 1, paid_date: '2026-12-01', ...over,
})

describe('daysApart', () => {
  it('counts whole days', () => {
    expect(daysApart('2026-10-15', '2026-12-01')).toBe(47)
    expect(daysApart('2026-11-14', '2026-12-01')).toBe(17)
  })

  it('is negative when the money came first', () => {
    expect(daysApart('2026-12-01', '2026-11-20')).toBe(-11)
  })

  it('says nothing about an unreadable date', () => {
    expect(daysApart('', '2026-12-01')).toBeNull()
  })
})

describe('paymentSpeeds', () => {
  it('averages the months, as the chit operator would', () => {
    // Two months cleared today: one auctioned 47 days ago, one 17.
    const s = paymentSpeeds({
      auctions,
      collections: [
        paid({ member_id: 'm1', month_number: 1 }),
        paid({ member_id: 'm1', month_number: 2 }),
      ],
    }).get('m1')!
    expect(s.days).toBe(32)
    expect(s.months).toBe(2)
    expect(s.fastest).toBe(17)
    expect(s.slowest).toBe(47)
  })

  it('counts a month paid in instalments once', () => {
    // Three receipts towards one month is one slow month, not three.
    const s = paymentSpeeds({
      auctions,
      collections: [
        paid({ member_id: 'm1', paid_date: '2026-10-20' }),
        paid({ member_id: 'm1', paid_date: '2026-11-05' }),
        paid({ member_id: 'm1', paid_date: '2026-12-01' }),
      ],
    }).get('m1')!
    expect(s.months).toBe(1)
    // Measured to the day it was finally cleared.
    expect(s.days).toBe(47)
  })

  it('adds up seats in different groups', () => {
    const s = paymentSpeeds({
      auctions,
      collections: [
        paid({ member_id: 'm1', group_id: 'g1', month_number: 2 }),            // 17
        paid({ member_id: 'm1', group_id: 'g2', month_number: 1, paid_date: '2026-11-10' }), // 9
      ],
    }).get('m1')!
    expect(s.months).toBe(2)
    expect(s.days).toBe(13)
  })

  it('skips a payment for a month with no auction on record', () => {
    // No day to count from. A guessed figure is one you cannot explain to
    // the member it labels.
    const s = paymentSpeeds({
      auctions,
      collections: [paid({ member_id: 'm1', month_number: 9 })],
    }).get('m1')
    expect(s).toBeUndefined()
  })

  it('counts paying before the auction as nothing, not as a negative', () => {
    const s = paymentSpeeds({
      auctions,
      collections: [paid({ member_id: 'm1', paid_date: '2026-10-01' })],
    }).get('m1')!
    expect(s.days).toBe(0)
    expect(s.early).toBe(1)
  })

  it('ignores a collection with no date', () => {
    const s = paymentSpeeds({
      auctions,
      collections: [paid({ member_id: 'm1', paid_date: null })],
    }).get('m1')
    expect(s).toBeUndefined()
  })

  it('keeps members apart', () => {
    const speeds = paymentSpeeds({
      auctions,
      collections: [
        paid({ member_id: 'm1', month_number: 1 }),                 // 47
        paid({ member_id: 'm2', month_number: 2 }),                 // 17
      ],
    })
    expect(speeds.get('m1')!.days).toBe(47)
    expect(speeds.get('m2')!.days).toBe(17)
  })
})

describe('how it reads', () => {
  const s = (days: number, months = 2, fastest = days, slowest = days, early = 0, pending = 0) =>
    ({ days, months, fastest, slowest, early, pending })

  it('says the number plainly', () => {
    expect(speedWords(s(32))).toBe('32 days')
    expect(speedWords(s(1))).toBe('1 day')
    expect(speedWords(s(0))).toBe('same day')
    expect(speedWords(undefined)).toBe('—')
  })

  it('says what the average is built from', () => {
    expect(speedDetail(s(32, 2, 17, 47))).toBe('2 months · 17–47 days')
    expect(speedDetail(s(10, 1))).toBe('1 month')
    expect(speedDetail(s(10, 3, 10, 10, 2))).toBe('3 months · 2 paid early')
    expect(speedDetail(undefined)).toBeNull()
  })

  it('is generous about what counts as slow', () => {
    // A chit is not a credit card. A fortnight is normal.
    expect(speedTone(s(5))).toBe('good')
    expect(speedTone(s(14))).toBe('fine')
    expect(speedTone(s(31))).toBe('slow')
    expect(speedTone(undefined)).toBe('none')
  })
})

describe('a month that should not count against the member', () => {
  it('counts a marked month as the days it is told, not as the dates', () => {
    // The seat the operator took himself to fill the group. His own money
    // between his own pockets is not a late payment.
    const s = paymentSpeeds({
      auctions,
      collections: [
        paid({ member_id: 'm1', month_number: 1, stats_days: 0 }),   // would be 47
        paid({ member_id: 'm1', month_number: 2 }),                  // 17
      ],
    }).get('m1')!
    expect(s.days).toBe(9)       // (0 + 17) / 2, rounded
    expect(s.fastest).toBe(0)
  })

  it('takes any figure, not only zero', () => {
    const s = paymentSpeeds({
      auctions,
      collections: [paid({ member_id: 'm1', stats_days: 5 })],
    }).get('m1')!
    expect(s.days).toBe(5)
  })

  it('needs no auction to measure a marked month against', () => {
    const s = paymentSpeeds({
      auctions,
      collections: [paid({ member_id: 'm1', month_number: 9, stats_days: 0 })],
    }).get('m1')!
    expect(s.months).toBe(1)
    expect(s.days).toBe(0)
  })

  it('keeps the decision when it was entered on an earlier receipt', () => {
    const s = paymentSpeeds({
      auctions,
      collections: [
        paid({ member_id: 'm1', paid_date: '2026-11-01', stats_days: 0 }),
        paid({ member_id: 'm1', paid_date: '2026-12-01' }),
      ],
    }).get('m1')!
    expect(s.days).toBe(0)
  })

  it('lets the later decision win when two disagree', () => {
    const s = paymentSpeeds({
      auctions,
      collections: [
        paid({ member_id: 'm1', paid_date: '2026-11-01', stats_days: 3 }),
        paid({ member_id: 'm1', paid_date: '2026-12-01', stats_days: 0 }),
      ],
    }).get('m1')!
    expect(s.days).toBe(0)
  })

  it('refuses to make a negative out of a typed figure', () => {
    const s = paymentSpeeds({
      auctions,
      collections: [paid({ member_id: 'm1', stats_days: -10 })],
    }).get('m1')!
    expect(s.days).toBe(0)
  })
})

describe('speedLines — the workings behind the average', () => {
  it('gives one row per month, slowest first', () => {
    const rows = speedLines({
      memberId: 'm1',
      auctions,
      collections: [
        { ...paid({ member_id: 'm1', month_number: 2 }), id: 'c2' },
        { ...paid({ member_id: 'm1', month_number: 1 }), id: 'c1' },
      ],
    })
    expect(rows.map(r => r.days)).toEqual([47, 17])
    expect(rows[0].collectionId).toBe('c1')
  })

  it('shows what the dates said next to what it counts as', () => {
    const rows = speedLines({
      memberId: 'm1',
      auctions,
      collections: [{ ...paid({ member_id: 'm1', stats_days: 0 }), id: 'c1' }],
    })
    expect(rows[0].days).toBe(0)
    expect(rows[0].byDates).toBe(47)
    expect(rows[0].marked).toBe(true)
  })

  it('leaves out other members', () => {
    const rows = speedLines({
      memberId: 'm1',
      auctions,
      collections: [{ ...paid({ member_id: 'm2' }), id: 'c9' }],
    })
    expect(rows).toEqual([])
  })

  it('says nothing for a month with no auction rather than guessing', () => {
    const rows = speedLines({
      memberId: 'm1',
      auctions,
      collections: [{ ...paid({ member_id: 'm1', month_number: 9 }), id: 'c9' }],
    })
    expect(rows[0].days).toBeNull()
    expect(rows[0].auctionDate).toBeNull()
  })
})

describe('lineWords — what one month\'s row says', () => {
  const line = (over: Partial<SpeedLine>): SpeedLine => ({
    collectionId: 'c', groupId: 'g1', monthNumber: 1,
    auctionDate: '2026-09-14', clearedOn: '2026-09-11',
    days: 0, marked: false, byDates: -3, ...over,
  })

  it('says a payment made before the auction was early, not same day', () => {
    // "Same day" for money that arrived three days BEFORE the auction is
    // how a figure loses its credibility.
    expect(lineWords(line({}))).toBe('3d early')
  })

  it('says same day when it really was the same day', () => {
    expect(lineWords(line({ days: 0, byDates: 0 }))).toBe('same day')
  })

  it('counts the days when there were some', () => {
    expect(lineWords(line({ days: 17, byDates: 17 }))).toBe('17d')
  })

  it('says what a marked month counts as, not what the dates said', () => {
    expect(lineWords(line({ days: 0, marked: true, byDates: 47 }))).toBe('same day')
    expect(lineWords(line({ days: 5, marked: true, byDates: 47 }))).toBe('5d')
  })

  it('has nothing to say about a month with no auction', () => {
    expect(lineWords(line({ days: null, byDates: null }))).toBe('—')
  })
})

describe('a month still owed keeps counting', () => {
  // Month 1 was auctioned on 15 October. Today is 1 December: 47 days and
  // still unpaid. Leaving it out until it is settled flatters the member
  // until the day they finally pay.
  const open = [{ member_id: 'm1', group_id: 'g1', month_number: 1 }]

  it('counts the days it has run so far', () => {
    const s = paymentSpeeds({
      auctions, collections: [], openDues: open, today: '2026-12-01',
    }).get('m1')!
    expect(s.days).toBe(47)
    expect(s.pending).toBe(1)
    expect(s.months).toBe(1)
  })

  it('counts one more tomorrow', () => {
    const d = (today: string) => paymentSpeeds({
      auctions, collections: [], openDues: open, today,
    }).get('m1')!.days
    expect(d('2026-12-02')! - d('2026-12-01')!).toBe(1)
  })

  it('drags the average down beside the months they did pay', () => {
    const s = paymentSpeeds({
      auctions,
      collections: [paid({ member_id: 'm1', month_number: 2 })],   // 17 days
      openDues: open, today: '2026-12-01',                         // 47 and counting
    }).get('m1')!
    expect(s.days).toBe(32)
  })

  it('ignores a due that was in fact paid', () => {
    const s = paymentSpeeds({
      auctions,
      collections: [paid({ member_id: 'm1', month_number: 1 })],
      openDues: open, today: '2026-12-01',
    }).get('m1')!
    expect(s.pending).toBe(0)
    expect(s.months).toBe(1)
  })

  it('ignores a month whose auction has not happened', () => {
    const s = paymentSpeeds({
      auctions, collections: [],
      openDues: [{ member_id: 'm1', group_id: 'g1', month_number: 9 }],
      today: '2026-12-01',
    }).get('m1')
    expect(s).toBeUndefined()
  })

  it('shows up in the workings as still owing', () => {
    const rows = speedLines({
      memberId: 'm1', auctions, collections: [], openDues: open, today: '2026-12-01',
    })
    expect(rows[0].open).toBe(true)
    expect(lineWords(rows[0])).toBe('47d owing')
  })

  it('says so in the line under the figure', () => {
    const s = paymentSpeeds({
      auctions, collections: [], openDues: open, today: '2026-12-01',
    }).get('m1')
    expect(speedDetail(s)).toContain('1 still owing')
  })
})

describe('a member who has paid nothing at all', () => {
  const seats = [{ member_id: 'm1', group_id: 'g1' }]

  it('still has a figure, from the months their seat owes', () => {
    // Nothing paid, two months auctioned: 47 days and 17 days, both still
    // running. "Nothing to measure" was the wrong answer.
    const s = paymentSpeeds({ auctions, collections: [], seats, today: '2026-12-01' }).get('m1')!
    expect(s.months).toBe(2)
    expect(s.pending).toBe(2)
    expect(s.days).toBe(32)
  })

  it('needs no receivables row to know what is owed', () => {
    const s = paymentSpeeds({ auctions, collections: [], seats, today: '2026-12-01' }).get('m1')
    expect(s).toBeDefined()
  })

  it('does not owe a month it has already paid', () => {
    const s = paymentSpeeds({
      auctions, seats, today: '2026-12-01',
      collections: [paid({ member_id: 'm1', month_number: 1 })],
    }).get('m1')!
    expect(s.pending).toBe(1)
    expect(s.months).toBe(2)
  })

  it('does not owe the same month twice for two seats in one group', () => {
    const s = paymentSpeeds({
      auctions, collections: [], today: '2026-12-01',
      seats: [{ member_id: 'm1', group_id: 'g1' }, { member_id: 'm1', group_id: 'g1' }],
    }).get('m1')!
    expect(s.pending).toBe(2)
  })

  it('owes months in every group they sit in', () => {
    const s = paymentSpeeds({
      auctions, collections: [], today: '2026-12-01',
      seats: [{ member_id: 'm1', group_id: 'g1' }, { member_id: 'm1', group_id: 'g2' }],
    }).get('m1')!
    expect(s.pending).toBe(3)
  })

  it('shows every owed month in the workings', () => {
    const rows = speedLines({ memberId: 'm1', auctions, collections: [], seats, today: '2026-12-01' })
    expect(rows.map(r => r.open)).toEqual([true, true])
    expect(lineWords(rows[0])).toBe('47d owing')
  })
})
