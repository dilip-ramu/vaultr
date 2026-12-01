// The number on an invoice.
//
// It is generated from the company's counter, which is right nearly always
// and wrong exactly when it matters: a number already used on paper, a
// series started mid-year, a customer who requires their own format, a
// duplicate left by a half-finished invoice. Those are the moments somebody
// needs to type the number themselves.
//
// So it can be typed — and then it has to be checked, because two invoices
// with the same number is the one thing nobody can explain to an auditor.
//
// Pure. The route reads the taken numbers and asks.

/** Trimmed, upper-cased, inner runs of space squeezed. Never reformatted
 *  beyond that: a number is whatever the series says it is. */
export function normalizeInvoiceNumber(v: unknown): string {
  return String(v ?? '').trim().replace(/\s+/g, ' ').toUpperCase()
}

export const MAX_INVOICE_NUMBER = 40

export interface NumberCheck {
  ok: boolean
  /** The number to save. Null means "leave it as it is / generate one". */
  number: string | null
  reason?: string
}

/**
 * Is this number usable?
 *
 * `taken` maps an already-used number to the invoice that has it, so the
 * invoice being edited does not clash with itself.
 */
export function checkInvoiceNumber(
  raw: unknown,
  taken: ReadonlyMap<string, string>,
  selfId?: string,
): NumberCheck {
  const number = normalizeInvoiceNumber(raw)

  // Nothing typed: the caller keeps what it had, or generates one.
  if (!number) return { ok: true, number: null }

  if (number.length > MAX_INVOICE_NUMBER) {
    return { ok: false, number: null, reason: `That number is too long — ${MAX_INVOICE_NUMBER} characters at most.` }
  }
  // A number is printed, searched and read aloud down a phone. Characters
  // that break a filename or a URL make all three worse.
  if (!/^[A-Z0-9][A-Z0-9 /_.-]*$/.test(number)) {
    return {
      ok: false, number: null,
      reason: 'Letters, numbers, and - / . _ only, starting with a letter or a number.',
    }
  }

  const owner = taken.get(number)
  if (owner && owner !== selfId) {
    return { ok: false, number: null, reason: `${number} is already used by another invoice.` }
  }

  return { ok: true, number }
}

/** What the field says underneath, when it has something to say. */
export function numberHint(current: string | null, generated: boolean): string {
  if (generated) return 'Left blank, the next number in your series is used.'
  return current
    ? 'Changing this changes the number on the invoice everywhere — the PDF, the ledger and anything already sent.'
    : 'Left blank, the next number in your series is used.'
}
