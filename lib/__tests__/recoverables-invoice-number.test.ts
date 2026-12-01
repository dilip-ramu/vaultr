import { describe, it, expect } from 'vitest'
import {
  normalizeInvoiceNumber, checkInvoiceNumber, numberHint, MAX_INVOICE_NUMBER,
} from '@/lib/recoverables/invoiceNumber'

const taken = new Map<string, string>([['INV-000004', 'inv-4'], ['PNGN/26-27/11', 'inv-11']])

describe('normalizeInvoiceNumber', () => {
  it('trims and upper-cases', () => {
    expect(normalizeInvoiceNumber('  inv-000012 ')).toBe('INV-000012')
  })

  it('squeezes inner spaces rather than deleting them', () => {
    expect(normalizeInvoiceNumber('INV  12')).toBe('INV 12')
  })

  it('treats nothing as nothing', () => {
    expect(normalizeInvoiceNumber(null)).toBe('')
    expect(normalizeInvoiceNumber('   ')).toBe('')
  })
})

describe('checkInvoiceNumber', () => {
  it('lets a blank through as "use the series"', () => {
    expect(checkInvoiceNumber('', taken)).toEqual({ ok: true, number: null })
  })

  it('accepts a free-typed number nobody has', () => {
    expect(checkInvoiceNumber('PNGN/26-27/12', taken)).toEqual({ ok: true, number: 'PNGN/26-27/12' })
  })

  it('refuses one another invoice already has', () => {
    const r = checkInvoiceNumber('inv-000004', taken)
    expect(r.ok).toBe(false)
    expect(r.reason).toContain('already used')
  })

  it('lets an invoice keep its own number', () => {
    // Editing INV-000004 and leaving the number alone is not a clash.
    expect(checkInvoiceNumber('INV-000004', taken, 'inv-4')).toEqual({ ok: true, number: 'INV-000004' })
  })

  it('refuses characters that break a filename or a link', () => {
    expect(checkInvoiceNumber('INV<004>', taken).ok).toBe(false)
    expect(checkInvoiceNumber('-INV-4', taken).ok).toBe(false)
  })

  it('allows the separators a real series uses', () => {
    for (const n of ['INV-26-0001', 'PNGN/26-27/12', 'INV_4', 'INV.4', 'EXP 12']) {
      expect(checkInvoiceNumber(n, taken).ok).toBe(true)
    }
  })

  it('refuses one too long to print', () => {
    expect(checkInvoiceNumber('I'.repeat(MAX_INVOICE_NUMBER + 1), taken).ok).toBe(false)
  })
})

describe('numberHint', () => {
  it('warns that an edit travels', () => {
    expect(numberHint('INV-000004', false)).toContain('everywhere')
  })

  it('explains a blank', () => {
    expect(numberHint(null, true)).toContain('next number in your series')
  })
})
