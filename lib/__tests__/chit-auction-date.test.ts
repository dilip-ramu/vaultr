import { describe, it, expect } from 'vitest'
import { auctionDateProblem, outOfOrderNote, dateChangeWords } from '@/lib/chit/auctionDate'

const ctx = { today: '2026-12-02', startDate: '2026-04-05' }

describe('auctionDateProblem', () => {
  it('accepts a date the auction could have been held on', () => {
    expect(auctionDateProblem('2026-10-15', ctx)).toEqual({ ok: true, date: '2026-10-15' })
  })

  it('wants a date at all', () => {
    expect(auctionDateProblem('', ctx).reason).toBe('Pick a date.')
    expect(auctionDateProblem('next tuesday', ctx).reason).toBe('Pick a date.')
  })

  it('refuses a date that is not real', () => {
    expect(auctionDateProblem('2026-02-31', ctx).ok).toBe(false)
  })

  it('refuses the future', () => {
    // A recorded auction has happened. A future date would make everybody's
    // payment look early for ever.
    expect(auctionDateProblem('2027-01-01', ctx).reason)
      .toBe('An auction cannot have been held in the future.')
  })

  it('accepts today', () => {
    expect(auctionDateProblem('2026-12-02', ctx).ok).toBe(true)
  })

  it('refuses a date before the chit existed', () => {
    expect(auctionDateProblem('2026-01-01', ctx).reason).toContain('started on 2026-04-05')
  })

  it('does not argue when the chit has no start date', () => {
    expect(auctionDateProblem('2020-01-01', { today: ctx.today }).ok).toBe(true)
  })
})

describe('outOfOrderNote', () => {
  const others = [
    { month_number: 1, auction_date: '2026-04-05' },
    { month_number: 3, auction_date: '2026-06-05' },
  ]

  it('says nothing when the months run in order', () => {
    expect(outOfOrderNote(2, '2026-05-05', others)).toBeNull()
  })

  it('warns when an earlier month was held later', () => {
    expect(outOfOrderNote(2, '2026-03-01', others)).toContain('Month 1')
  })

  it('warns when a later month was held earlier', () => {
    expect(outOfOrderNote(2, '2026-07-01', others)).toContain('Month 3')
  })

  it('warns rather than refuses, because it really happens', () => {
    // A chit that skipped December and held two in January is a real thing.
    expect(outOfOrderNote(2, '2026-07-01', others)).toContain('Saved anyway')
  })

  it('has nothing to say about the only month there is', () => {
    expect(outOfOrderNote(1, '2026-04-05', [])).toBeNull()
  })
})

describe('dateChangeWords', () => {
  it('says what moves with it', () => {
    expect(dateChangeWords('2026-11-25', '2026-10-15'))
      .toBe('Auction date moved from 2026-11-25 to 2026-10-15. Everybody\'s pays-in figure for this month moves with it.')
  })

  it('is quiet when nothing changed', () => {
    expect(dateChangeWords('2026-10-15', '2026-10-15')).toBe('Unchanged.')
  })

  it('handles a month that had no date', () => {
    expect(dateChangeWords(null, '2026-10-15')).toBe('Auction date set to 2026-10-15.')
  })
})
