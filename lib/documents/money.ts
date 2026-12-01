// Money, in whatever currency the document is actually in.
//
// Every document in Inex printed rupees, because every amount went through
// one hard-coded '₹' + en-IN formatter. That was fine while the only
// documents were domestic. It is wrong the moment a sales order goes to a
// buyer in USD: the figures are dollars and the symbol says rupees, which is
// not a cosmetic problem — it is a document stating the wrong price.
//
// THE RULE, in one place:
//   Sales order, proforma, customer invoice → the customer's currency.
//   Purchase order to the supplier           → rupees.
//   The profit and loss                      → rupees.
//
// Grouping follows the currency, not the user: ₹12,34,567 is right for
// rupees and wrong for dollars, and $1,234,567 is right for dollars and
// wrong for rupees.

import { getCurrencyMeta } from '@/lib/currencies'

/** Indian grouping for rupees, Western grouping for everything else. */
function localeFor(currency: string): string {
  return currency === 'INR' ? 'en-IN' : 'en-US'
}

/**
 * INR is deliberately NOT in lib/currencies — that list is the FOREIGN
 * currencies offered in pickers, because the rupee is the base everything
 * converts to. So asking it for the rupee gets the fallback, which is the
 * literal code. Handled here rather than by adding INR to that list, which
 * would put "INR" in every "convert to" dropdown in the app.
 */
export function currencySymbol(currency: string): string {
  const code = currency || 'INR'
  if (code === 'INR') return '₹'
  return getCurrencyMeta(code).symbol
}

/** "₹2,59,600" / "$48,000" — the symbol and the grouping that belong together. */
export function money(amount: number, currency = 'INR', maximumFractionDigits = 2): string {
  const cur = currency || 'INR'
  const n = Number.isFinite(amount) ? amount : 0
  const body = new Intl.NumberFormat(localeFor(cur), { maximumFractionDigits }).format(n)
  return `${currencySymbol(cur)}${body}`
}

/** Always two decimals — for a form where the figure is being typed and
 *  "₹1,200" vs "₹1,200.00" jumping about as you type is distracting. */
export function moneyExact(amount: number, currency = 'INR'): string {
  const cur = currency || 'INR'
  const n = Number.isFinite(amount) ? amount : 0
  return currencySymbol(cur) + n.toLocaleString(localeFor(cur), { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** Negative money reads as −₹12,000, never ₹-12,000. */
export function signedMoney(amount: number, currency = 'INR'): string {
  const n = Number.isFinite(amount) ? amount : 0
  return (n < 0 ? '−' : '') + money(Math.abs(n), currency)
}

/** The number alone, grouped for the currency — for table cells with a column header. */
export function plainAmount(amount: number, currency = 'INR', maximumFractionDigits = 2): string {
  return new Intl.NumberFormat(localeFor(currency || 'INR'), { maximumFractionDigits }).format(Number.isFinite(amount) ? amount : 0)
}

/**
 * The GST rate a new document line starts at. ONE rule, used everywhere, so
 * a sales order, a purchase order and an invoice cannot disagree:
 *
 *   1. A document in another currency is zero-rated.
 *   2. Otherwise the rate set on the company (CGST + SGST).
 *   3. Otherwise 18.
 *
 * Currency wins over the company because an export invoice must not carry a
 * tax line at all — under an LUT no IGST is charged. Both are DEFAULTS, not
 * rules: exports made with payment of tax do carry IGST, and every line
 * stays editable.
 *
 * `companyRate` is the company's full rate, not half of it: CGST 6 + SGST 6
 * is passed as 12.
 */
/**
 * The GST to start a line at.
 *
 * Three rules, in order:
 *   - a foreign-currency invoice is zero-rated. An export document must not
 *     carry a tax line.
 *   - a customer with no GST number on file is billed at nil, because that
 *     is the house rule here: no GST details, no GST, unless it is typed in
 *     on the line.
 *   - otherwise the company's own rate, and 18 when the company has none,
 *     since Number(null) is 0 and would quietly nil-rate everybody.
 *
 * It only ever SEEDS a line. Whatever is typed over it stands.
 */
export function gstSeed(i: {
  currency: string
  companyRate?: number | null
  /** The customer's GST number, if they have one on file. */
  customerGstin?: string | null
}): string {
  if ((i.currency || 'INR') !== 'INR') return '0'
  if (!String(i.customerGstin ?? '').trim()) return '0'
  return defaultGstFor(i.currency, i.companyRate)
}

export function defaultGstFor(currency: string, companyRate?: number | null): string {
  if ((currency || 'INR') !== 'INR') return '0'
  // null is 'not set', and Number(null) is 0 — which would quietly make
  // every company with no rate nil-rated.
  if (companyRate == null) return '18'
  const rate = Number(companyRate)
  return Number.isFinite(rate) && rate >= 0 ? String(rate) : '18'
}
