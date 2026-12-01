'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ChevronLeft, Plus, Trash2, Loader2 } from 'lucide-react'
import { notify } from '@/components/shared/Toast'
import SignatorySelect from '@/components/company-details/SignatorySelect'
import { moneyExact, defaultGstFor, gstSeed } from '@/lib/documents/money'
import { CURRENCIES } from '@/lib/currencies'

interface CustomerOption {
  id: string; name: string
  /** No GST number on file means the invoice starts at nil. */
  gst_number?: string | null
}
interface CompanyOption {
  id: string; name: string; is_default: boolean
  cgst_rate: number; sgst_rate: number; hsn_sac: string
}
export interface InitialInvoice {
  customerId: string
  companyId: string
  invoiceDate: string
  paymentTerms: string
  notes: string
  signatoryId?: string | null
  /** The currency the invoice is raised in. Defaults to INR. */
  currency?: string
  lines: {
    description: string; hsn: string; qty: string; rate: string; cgst: string; sgst: string
    /** Which order and order line this bills, when it came from one. */
    orderId?: string | null
    orderLineId?: string | null
  }[]
}
interface Props {
  customers: CustomerOption[]
  companies: CompanyOption[]
  initialCustomerId: string | null
  /** When set, the form edits this existing invoice instead of creating one. */
  invoiceId?: string | null
  initial?: InitialInvoice
  /** When creating from a document (convert), the source document id — linked on save. */
  sourceDocId?: string | null
  /** Raised from an order — the invoice is filed against it. */
  orderId?: string | null
  /** Where the opening lines came from, when it is not obvious. */
  prefillNote?: string | null
  /** The number this invoice already carries, when editing one. */
  invoiceNumber?: string | null
  /**
   * The customer's other open orders, with their billable lines ready.
   * Adding one puts a second PO on the same invoice.
   */
  otherOrders?: { id: string; number: string; currency: string; lines: Omit<LineDraft, 'key'>[] }[]
}

interface LineDraft {
  key: string
  description: string
  hsn: string
  qty: string
  rate: string
  cgst: string
  sgst: string
  /**
   * The order this line bills. The money is on the line, so the order is too:
   * that is what lets one invoice cover two customer POs and two invoices
   * split one. See lib/orders/invoiceAllocation.ts.
   */
  orderId?: string | null
  orderLineId?: string | null
}

const PAYMENT_TERMS: { value: string; label: string }[] = [
  { value: 'due_on_receipt', label: 'Due on receipt' },
  { value: 'net_7',  label: 'Net 7' },
  { value: 'net_15', label: 'Net 15' },
  { value: 'net_30', label: 'Net 30' },
  { value: 'net_60', label: 'Net 60' },
  { value: 'net_90', label: 'Net 90' },
]

const r2 = (n: number) => Math.round(n * 100) / 100
// The invoice is shown in the currency it is raised in — the customer's, for
// an export. See lib/documents/money.ts for the rule.
const fmt = moneyExact
let seq = 0
const newKey = () => `l${++seq}`

export default function TypedInvoiceClient({ customers, companies, initialCustomerId, invoiceId = null, initial, sourceDocId = null, orderId = null, prefillNote = null, invoiceNumber: existingNumber = null, otherOrders = [] }: Props) {
  const router = useRouter()
  const isEdit = !!invoiceId
  const defaultCompany = companies.find(c => c.is_default) ?? companies[0] ?? null

  const [customerId, setCustomerId] = useState<string>(initial?.customerId || initialCustomerId || '')
  const [companyId, setCompanyId]   = useState<string>(initial?.companyId || defaultCompany?.id || '')
  const [invoiceDate, setInvoiceDate] = useState(initial?.invoiceDate || new Date().toISOString().slice(0, 10))
  const [paymentTerms, setPaymentTerms] = useState(initial?.paymentTerms || 'due_on_receipt')
  const [notes, setNotes] = useState(initial?.notes || '')
  const [signatoryId, setSignatoryId] = useState<string | null>(initial?.signatoryId ?? null)
  const [currency, setCurrency] = useState(initial?.currency ?? 'INR')
  // The number. Generated from the company's series unless it is typed in —
  // a series started mid-year, a number already used on paper, a customer
  // with their own format.
  const [number, setNumber] = useState(existingNumber ?? '')
  const [saving, setSaving] = useState(false)

  const company = companies.find(c => c.id === companyId) ?? defaultCompany

  const customer = customers.find(c => c.id === customerId)

  /**
   * Half the GST a new line starts at — CGST and SGST are each half of it.
   *
   * Nil on an export invoice, and nil for a customer with no GST number on
   * file. Only ever a starting point: what is typed on the line stands.
   */
  const seedHalf = () => String(Number(gstSeed({
    currency,
    companyRate: company == null ? null : (Number(company.cgst_rate) || 0) + (Number(company.sgst_rate) || 0),
    customerGstin: customer?.gst_number ?? null,
  })) / 2)

  /**
   * A fresh line. Given the lines already there, it copies the tax off the
   * last one — setting a line to nil and watching the next come back at
   * 2.5% is how an invoice goes out with tax nobody meant to charge.
   */
  const seedLine = (prev?: readonly LineDraft[]): LineDraft => {
    const last = prev && prev.length > 0 ? prev[prev.length - 1] : null
    return {
      key: newKey(),
      description: '',
      hsn:  company?.hsn_sac ?? '996812',
      qty:  '1',
      rate: '',
      cgst: last ? last.cgst : seedHalf(),
      sgst: last ? last.sgst : seedHalf(),
    }
  }
  const [lines, setLines] = useState<LineDraft[]>(() =>
    initial?.lines?.length ? initial.lines.map(l => ({ key: newKey(), ...l })) : [seedLine()])

  function updateLine(key: string, patch: Partial<LineDraft>) {
    setLines(prev => prev.map(l => l.key === key ? { ...l, ...patch } : l))
  }
  function addLine() { setLines(prev => [...prev, seedLine(prev)]) }
  function removeLine(key: string) {
    setLines(prev => prev.length > 1 ? prev.filter(l => l.key !== key) : prev)
  }

  const computed = useMemo(() => {
    const rows = lines.map(l => {
      const qty = Number(l.qty) || 0
      const rate = Number(l.rate) || 0
      const amount = r2(qty * rate)
      const cgst = r2(amount * (Number(l.cgst) || 0) / 100)
      const sgst = r2(amount * (Number(l.sgst) || 0) / 100)
      return { amount, cgst, sgst }
    })
    const subtotal = r2(rows.reduce((s, r) => s + r.amount, 0))
    const cgstTotal = r2(rows.reduce((s, r) => s + r.cgst, 0))
    const sgstTotal = r2(rows.reduce((s, r) => s + r.sgst, 0))
    return { rows, subtotal, cgstTotal, sgstTotal, total: r2(subtotal + cgstTotal + sgstTotal) }
  }, [lines])

  const canSave = customerId &&
    lines.some(l => l.description.trim() && Number(l.qty) > 0 && Number(l.rate) > 0)

  /** Which orders this invoice is billing, from the lines themselves. */
  const usedOrders = useMemo(
    () => [...new Set(lines.map(l => l.orderId).filter((x): x is string => !!x))],
    [lines])

  // An order already on the invoice is not offered again: its lines are here.
  const available = useMemo(
    () => otherOrders.filter(o => !usedOrders.includes(o.id) && o.lines.length > 0),
    [otherOrders, usedOrders])

  /** Drop another order's billable lines onto this invoice. */
  function addOrderLines(o: { id: string; number: string; lines: Omit<LineDraft, 'key'>[] }) {
    setLines(prev => [
      ...prev.filter(l => l.description.trim() || Number(l.qty) > 0 || Number(l.rate) > 0),
      ...o.lines.map(l => ({ ...l, key: newKey() })),
    ])
    notify(`Added ${o.lines.length} line${o.lines.length === 1 ? '' : 's'} from ${o.number}`, 'success')
  }

  async function handleCreate() {
    if (!customerId) { notify('Pick a customer first', 'error'); return }
    const payloadLines = lines
      .filter(l => l.description.trim() && Number(l.qty) > 0 && Number(l.rate) > 0)
      .map(l => ({
        description: l.description.trim(),
        qty: Number(l.qty),
        rate: Number(l.rate),
        hsn: l.hsn.trim(),
        cgst: Number(l.cgst) || 0,
        sgst: Number(l.sgst) || 0,
        // Carried so each order's figure follows its own lines.
        orderId: l.orderId ?? orderId ?? null,
        orderLineId: l.orderLineId ?? null,
      }))
    if (!payloadLines.length) { notify('Add at least one complete line', 'error'); return }

    setSaving(true)
    try {
      const res = await fetch(isEdit ? `/api/recoverables/invoices/typed/${invoiceId}` : '/api/recoverables/invoices/typed', {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoiceNumber: number.trim() || null, customerId, companyId, invoiceDate, paymentTerms, notes, signatoryId, sourceDocId, orderId, currency, lines: payloadLines }),
      })
      const data = await res.json()
      if (!res.ok) { notify(data.error ?? (isEdit ? 'Could not update invoice' : 'Could not create invoice'), 'error'); return }
      notify(isEdit ? 'Invoice updated' : 'Invoice created', 'success')
      // Raised from an order? Go back to it — that page is the thread of the job.
      router.push(orderId && !isEdit ? `/orders/${orderId}` : `/customers/invoices/${isEdit ? invoiceId : data.id}`)
    } catch {
      notify('Network error', 'error')
    } finally {
      setSaving(false)
    }
  }

  const inputCls = 'w-full px-3 py-2 rounded-lg text-sm'
  const inputStyle = { background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' } as const

  return (
    <div className="w-full px-4 md:px-8 py-6 space-y-5 max-w-5xl">
      <div className="flex items-center gap-3">
        <Link href="/customers/invoices/list" className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: 'var(--surface-2)', color: 'var(--text-muted)' }}>
          <ChevronLeft className="w-4 h-4" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--text)' }}>{isEdit ? 'Edit invoice' : 'New invoice'}</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {isEdit ? 'Edit every detail — customer, dates, terms and line items.' : 'A blank GST tax invoice — type each line and bill it.'}
          </p>
        </div>
      </div>

      {/* Header fields */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-2xl p-4" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
        <label className="block">
          <span className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>Customer</span>
          <select className={inputCls} style={inputStyle} value={customerId}
            onChange={e => {
              const next = e.target.value
              setCustomerId(next)
              // A customer with no GST number on file is billed at nil.
              // Done on the change, not quietly at save, so what is on the
              // screen is what goes on the invoice — and still editable.
              const picked = customers.find(c => c.id === next)
              const half = String(Number(gstSeed({
                currency,
                companyRate: company == null ? null : (Number(company.cgst_rate) || 0) + (Number(company.sgst_rate) || 0),
                customerGstin: picked?.gst_number ?? null,
              })) / 2)
              setLines(prev => prev.map(l => ({ ...l, cgst: half, sgst: half })))
            }}>
            <option value="">Select customer…</option>
            {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>Bill from (company)</span>
          <select className={inputCls} style={inputStyle} value={companyId} onChange={e => setCompanyId(e.target.value)}>
            {companies.length === 0 && <option value="">No companies</option>}
            {companies.map(c => <option key={c.id} value={c.id}>{c.name}{c.is_default ? ' · default' : ''}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>Authorised signatory</span>
          <SignatorySelect companyId={companyId || null} value={signatoryId} onChange={setSignatoryId} className={inputCls} style={inputStyle} autoDefault={!isEdit} />
        </label>
        <label className="block">
          <span className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>Invoice number</span>
          <input className={inputCls} style={inputStyle} value={number} onChange={e => setNumber(e.target.value)}
            placeholder={isEdit ? '' : 'next in your series'} />
          <span className="block mt-1 text-[10px]" style={{ color: 'var(--text-faint)' }}>
            {isEdit
              ? 'Changing this changes the number everywhere — the PDF, the ledger, anything already sent.'
              : 'Leave it blank and the next number in your series is used.'}
          </span>
        </label>
        <label className="block">
          <span className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>Invoice date</span>
          <input type="date" className={inputCls} style={inputStyle} value={invoiceDate} onChange={e => setInvoiceDate(e.target.value)} />
        </label>
        <label className="block">
          <span className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>Currency</span>
          <select className={inputCls} style={inputStyle} value={currency}
            onChange={e => {
              const next = e.target.value
              setCurrency(next)
              // An export invoice is zero-rated: leaving 9% + 9% on a USD
              // invoice would put a tax line on a document that must not
              // carry one. Still editable per line.
              const whole = company == null ? null : (Number(company.cgst_rate) || 0) + (Number(company.sgst_rate) || 0)
              const half = String(Number(gstSeed({
                currency: next, companyRate: whole, customerGstin: customer?.gst_number ?? null,
              })) / 2)
              setLines(prev => prev.map(l => ({ ...l, cgst: half, sgst: half })))
            }}>
            <option value="INR">INR — Indian Rupee</option>
            {CURRENCIES.filter(c => c.code !== 'INR').map(c => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>Payment terms</span>
          <select className={inputCls} style={inputStyle} value={paymentTerms} onChange={e => setPaymentTerms(e.target.value)}>
            {PAYMENT_TERMS.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </label>
      </div>

      {/* Where the opening lines came from. Filled from the order rather
          than from a shipment is a sensible default and a thing worth being
          told — silence there reads as a guess. */}
      {prefillNote && (
        <p className="text-[12.5px] rounded-xl px-3 py-2"
          style={{ background: 'color-mix(in srgb, var(--brand) 8%, transparent)', color: 'var(--text-muted)' }}>
          {prefillNote}
        </p>
      )}

      {/* Lines */}
      <div className="rounded-2xl overflow-hidden" style={{ border: '1px solid var(--border)' }}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm" style={{ minWidth: '760px' }}>
            <thead>
              <tr style={{ background: 'var(--surface-2)', color: 'var(--text-muted)' }}>
                <th className="text-left font-semibold px-3 py-2">Description</th>
                <th className="text-left font-semibold px-3 py-2 w-[92px]">HSN/SAC</th>
                <th className="text-right font-semibold px-3 py-2 w-[70px]">Qty</th>
                <th className="text-right font-semibold px-3 py-2 w-[110px]">Rate</th>
                <th className="text-right font-semibold px-3 py-2 w-[76px]">CGST%</th>
                <th className="text-right font-semibold px-3 py-2 w-[76px]">SGST%</th>
                <th className="text-right font-semibold px-3 py-2 w-[110px]">Amount</th>
                <th className="px-2 py-2 w-[40px]"></th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.key} style={{ borderTop: '1px solid var(--border-2)' }}>
                  <td className="px-2 py-1.5">
                    <input className="w-full px-2 py-1.5 rounded-md text-sm" style={inputStyle} placeholder="Item / service description" value={l.description} onChange={e => updateLine(l.key, { description: e.target.value })} />
                  </td>
                  <td className="px-2 py-1.5">
                    <input className="w-full px-2 py-1.5 rounded-md text-sm" style={inputStyle} value={l.hsn} onChange={e => updateLine(l.key, { hsn: e.target.value })} />
                  </td>
                  <td className="px-2 py-1.5">
                    <input type="number" min="0" className="w-full px-2 py-1.5 rounded-md text-sm text-right" style={inputStyle} value={l.qty} onChange={e => updateLine(l.key, { qty: e.target.value })} />
                  </td>
                  <td className="px-2 py-1.5">
                    <input type="number" min="0" step="0.01" className="w-full px-2 py-1.5 rounded-md text-sm text-right" style={inputStyle} placeholder="0.00" value={l.rate} onChange={e => updateLine(l.key, { rate: e.target.value })} />
                  </td>
                  <td className="px-2 py-1.5">
                    <input type="number" min="0" step="0.01" className="w-full px-2 py-1.5 rounded-md text-sm text-right" style={inputStyle} value={l.cgst} onChange={e => updateLine(l.key, { cgst: e.target.value })} />
                  </td>
                  <td className="px-2 py-1.5">
                    <input type="number" min="0" step="0.01" className="w-full px-2 py-1.5 rounded-md text-sm text-right" style={inputStyle} value={l.sgst} onChange={e => updateLine(l.key, { sgst: e.target.value })} />
                  </td>
                  <td className="px-3 py-1.5 text-right font-semibold" style={{ color: 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>
                    {fmt(computed.rows[i]?.amount ?? 0, currency)}
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <button onClick={() => removeLine(l.key)} disabled={lines.length === 1} className="w-7 h-7 rounded-md inline-flex items-center justify-center disabled:opacity-30" style={{ color: 'var(--expense)' }} title="Remove line">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-3 py-2 flex flex-wrap items-center gap-2" style={{ borderTop: '1px solid var(--border-2)', background: 'var(--surface)' }}>
          <button onClick={addLine} className="inline-flex items-center gap-1.5 text-sm font-semibold px-3 py-1.5 rounded-lg" style={{ color: 'var(--brand)', background: 'var(--surface-2)' }}>
            <Plus className="w-4 h-4" /> Add line
          </button>

          {/* A second customer PO on the same invoice. Each line arrives
              tagged with its own order, so both orders' figures stay right
              without anything being split by hand. */}
          {available.length > 0 && (
            <select
              value=""
              onChange={e => { const o = available.find(x => x.id === e.target.value); if (o) addOrderLines(o) }}
              className="px-3 py-1.5 rounded-lg text-sm font-semibold"
              style={{ color: 'var(--brand)', background: 'var(--surface-2)', border: '1px solid var(--border)' }}
            >
              <option value="">+ Add another order&rsquo;s lines…</option>
              {available.map(o => (
                <option key={o.id} value={o.id}>
                  {o.number} — {o.lines.length} line{o.lines.length === 1 ? '' : 's'} to bill
                </option>
              ))}
            </select>
          )}

          {usedOrders.length > 1 && (
            <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              This invoice covers {usedOrders.length} orders.
            </span>
          )}
        </div>
      </div>

      {/* Totals + notes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <label className="block">
          <span className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>Notes (optional)</span>
          <textarea rows={4} className="w-full px-3 py-2 rounded-lg text-sm" style={inputStyle} placeholder="Notes shown on the invoice…" value={notes} onChange={e => setNotes(e.target.value)} />
        </label>
        <div className="rounded-2xl p-4 space-y-2 text-sm" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
          <Row label="Subtotal" value={fmt(computed.subtotal, currency)} />
          <Row label="CGST" value={fmt(computed.cgstTotal, currency)} />
          <Row label="SGST" value={fmt(computed.sgstTotal, currency)} />
          <div style={{ borderTop: '1px solid var(--border)' }} className="pt-2 mt-1">
            <Row label="Total" value={fmt(computed.total, currency)} bold />
          </div>
        </div>
      </div>

      <div className="flex justify-end gap-2">
        <Link href="/customers/invoices/list" className="px-4 py-2 rounded-xl text-sm font-semibold" style={{ background: 'var(--surface-2)', color: 'var(--text-muted)' }}>Cancel</Link>
        <button onClick={handleCreate} disabled={!canSave || saving} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold text-white disabled:opacity-50" style={{ background: 'var(--brand)' }}>
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          {isEdit ? 'Save changes' : 'Create invoice'}
        </button>
      </div>
    </div>
  )
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span style={{ color: bold ? 'var(--text)' : 'var(--text-muted)', fontWeight: bold ? 700 : 500 }}>{label}</span>
      <span style={{ color: 'var(--text)', fontWeight: bold ? 700 : 600, fontVariantNumeric: 'tabular-nums' }}>{value}</span>
    </div>
  )
}
