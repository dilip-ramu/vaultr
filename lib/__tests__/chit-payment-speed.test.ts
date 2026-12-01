import { describe, it, expect } from 'vitest'
import {
  paymentSpeeds, speedWords, speedDetail, speedTone, daysApart,
  type CollectionRow, type AuctionRow,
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
  const s = (days: number, months = 2, fastest = days, slowest = days, early = 0) =>
    ({ days, months, fastest, slowest, early })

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
