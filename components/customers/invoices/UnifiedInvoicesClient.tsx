'use client'

/**
 * Customers → Invoices → Invoices tab.
 * A flat unified list of every invoice — courier tax invoices AND
 * reimbursement invoices — with type + status badges and inline mark-paid.
 *
 * Design goals:
 *   ─ One glance: type badge, customer, month, amount, status.
 *   ─ Mark-paid appears when settlement makes sense:
 *       • non-reimbursable customer → primary CTA (this IS the final bill)
 *       • reimbursement invoice     → primary CTA (customer pays this to us)
 *       • reimbursable customer's courier invoice → secondary + hint
 *         (will auto-cascade when the parent reimbursement invoice is paid;
 *         see v65 DB trigger)
 */

import { useMemo, useState } from 'react'
import { useBalanceVisibility } from '@/components/shared/BalanceVisibility'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { CheckCircle2, DollarSign, Clock, Loader2, Truck, FileText, Filter, Pencil, Trash2, Plus, Download } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { downloadRouteAsTextPdf } from '@/lib/pdf/downloadElementPdf'
import MarkPaidModal from '@/components/recoverables/invoices/MarkPaidModal'
import CombinedReceiptModal, { type ReceiptInvoice } from './CombinedReceiptModal'
import type { RecoverableInvoice } from '@/lib/recoverables/types'
import { notify } from '@/components/shared/Toast'
import { confirmDialog } from '@/components/shared/ConfirmDialog'
import EmptyState from '@/components/shared/EmptyState'

interface Invoice {
  id:             string
  invoice_number: string
  invoice_type:   'tax_invoice' | 'reimbursement'
  invoice_date:   string
  invoice_month:  string | null
  customer_id:    string | null
  customer_name:  string
  total:          number
  balance_due:    number
  status:         'draft' | 'sent' | 'paid' | 'overdue' | 'cancelled' | 'finalized'
  currency:       string
  sent_at:        string | null
  paid_at:        string | null
  created_at:     string
}

interface Props {
  invoices: Invoice[]
  reimbursableCustomerIds: string[]
}

const MONTHS_LONG = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
function fmtDate(iso: string) {
  const d = new Date(iso)
  return `${d.getDate()} ${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`
}
function fmtMonth(ym: string | null): string | null {
  if (!ym) return null
  const [y, m] = ym.split('-')
  return `${MONTHS_LONG[parseInt(m) - 1]} ${y}`
}
function fmtCur(n: number, cur: string): string {
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(n)
  } catch {
    return `${cur} ${Math.round(n).toLocaleString('en-IN')}`
  }
}

export default function UnifiedInvoicesClient({ invoices, reimbursableCustomerIds }: Props) {
  const { mask } = useBalanceVisibility()
  const router = useRouter()
  const params = useSearchParams()
  const reimbursableSet = useMemo(() => new Set(reimbursableCustomerIds), [reimbursableCustomerIds])

  // "+ New invoice" — preserves the currently-picked customer chip so the
  // builder lands on the same customer. Behaviour depends on the customer:
  //   • reimbursable customer → chooser (reimbursable expense invoice vs a
  //     blank typed invoice — both are valid for them)
  //   • normal customer / All → straight to the blank typed builder
  const pickedCustomer = params.get('customer')
  const pickedIsReimbursable = !!pickedCustomer && pickedCustomer !== 'all' && reimbursableSet.has(pickedCustomer)
  const custQs = pickedCustomer && pickedCustomer !== 'all' ? `?customer=${pickedCustomer}` : ''
  const typedHref       = `/customers/invoices/new${custQs}`
  const reimbursableHref = `/customers/invoices/reimbursables/new${custQs}`
  const [chooserOpen, setChooserOpen] = useState(false)

  function handleNewInvoice() {
    if (pickedIsReimbursable) { setChooserOpen(true); return }
    router.push(typedHref)
  }
  const [markingId,  setMarkingId]  = useState<string | null>(null)
  const [payFor,     setPayFor]     = useState<RecoverableInvoice | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  // One payment covering several invoices. A customer pays once; entering it
  // four times posts four bank entries and the statement shows one.
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [receiptOpen, setReceiptOpen] = useState(false)
  const [filterType,   setFilterType]   = useState<'all' | 'tax_invoice' | 'reimbursement'>('all')
  const [filterStatus, setFilterStatus] = useState<'all' | 'open' | 'paid'>('all')

  const filtered = useMemo(() => invoices.filter(inv => {
    if (filterType   !== 'all' && inv.invoice_type !== filterType) return false
    if (filterStatus === 'open' && (inv.status === 'paid' || inv.status === 'cancelled')) return false
    if (filterStatus === 'paid' && inv.status !== 'paid') return false
    return true
  }), [invoices, filterType, filterStatus])

  /** Type-aware delete. Both API paths cascade-unlink related rows
   *  (transactions, payroll_months, courier links) before dropping the
   *  invoice — that logic already lives on the server so we just call it. */
  async function handleDelete(inv: Invoice) {
    const isReimbursement = inv.invoice_type === 'reimbursement'
    const label = isReimbursement ? 'reimbursement invoice' : 'courier tax invoice'
    if (!await confirmDialog({
      title: `Delete ${label}?`,
      message: `${inv.invoice_number} · ${inv.customer_name} · ${fmtCur(Number(inv.total), inv.currency)}. This cannot be undone. Linked expenses, courier links, and payroll entries will be unlinked so they can be re-billed.`,
      confirmLabel: 'Delete',
    })) return
    setDeletingId(inv.id)
    try {
      const url = isReimbursement
        ? `/api/contrast/invoices/${inv.id}`
        : `/api/recoverables/invoices/${inv.id}`
      const res = await fetch(url, { method: 'DELETE' })
      if (!res.ok) {
        const { error } = await res.json().catch(() => ({ error: 'Delete failed' }))
        notify(error ?? 'Delete failed')
        return
      }
      router.refresh()
    } finally {
      setDeletingId(null)
    }
  }

  /** The printable copy of an invoice, which is not the same page for both
   *  kinds. Downloading used to mean opening the invoice first and finding
   *  the button in there; the list has it now, because wanting a PDF of a
   *  bill is not a reason to open the thing that can change it. */
  function printHref(inv: Invoice): string {
    return inv.invoice_type === 'reimbursement'
      ? `/reimbursables/invoices/${inv.id}/print`
      : `/recoverables/invoices/${inv.id}/print`
  }

  async function handleDownload(inv: Invoice) {
    setDownloadingId(inv.id)
    try {
      await downloadRouteAsTextPdf(printHref(inv), `${inv.invoice_number || 'Invoice'}.pdf`)
    } catch {
      notify('Could not build that PDF. Open the invoice and try from there.', 'error')
    } finally {
      setDownloadingId(null)
    }
  }

  /** Edit target — depends on invoice type. Courier tax invoices have a
   *  proper detail page; reimbursement invoices open in the builder with a
   *  pre-filled invoice id (the builder handles the "already finalized"
   *  path — see Deploy 3). */
  function editHref(inv: Invoice): string {
    if (inv.invoice_type === 'reimbursement') {
      const qs = new URLSearchParams()
      if (inv.customer_id) qs.set('customer', inv.customer_id)
      qs.set('invoice', inv.id)
      return `/customers/invoices/reimbursables/new?${qs.toString()}`
    }
    return `/customers/invoices/${inv.id}`
  }

  /**
   * Record a payment against an invoice.
   *
   * This used to flip the invoice straight to 'paid' with a direct update — no
   * account, no transaction, no TDS. The invoice read as PAID while not a rupee
   * entered any account, so the bank balance, Books and GSTR-3B never saw the
   * money. It now opens the same payment modal the invoice detail page uses:
   * pick the account, full or partial, the date and any TDS — and a real income
   * transaction is booked against that account.
   */
  async function handleMarkPaid(inv: Invoice) {
    setMarkingId(inv.id)
    try {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { notify('Session expired'); return }

      // The list row is only a summary; the payment modal needs the full invoice.
      const { data, error } = await supabase
        .from('recoverable_invoices')
        .select('*')
        .eq('id', inv.id)
        .eq('user_id', user.id)
        .single()

      if (error || !data) { notify(error?.message ?? 'Could not load that invoice'); return }
      setPayFor(data as RecoverableInvoice)
    } finally {
      setMarkingId(null)
    }
  }

  /** Only an invoice with money still on it can be in a receipt. */
  function settleable(inv: Invoice): boolean {
    return inv.status !== 'paid' && inv.status !== 'cancelled' && inv.status !== 'draft'
  }

  function togglePick(id: string) {
    setPicked(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  const pickedInvoices: ReceiptInvoice[] = useMemo(() =>
    filtered.filter(i => picked.has(i.id) && settleable(i)).map(i => ({
      id: i.id,
      invoice_number: i.invoice_number,
      invoice_date: String(i.invoice_date ?? '').slice(0, 10),
      customer_name: i.customer_name,
      currency: i.currency || 'INR',
      outstanding: Number(i.balance_due ?? i.total) || 0,
    })), [filtered, picked])

  const pickedTotal = pickedInvoices.reduce((t, i) => t + i.outstanding, 0)
  const pickedCurrency = pickedInvoices[0]?.currency ?? 'INR'

  // Totals for the current filter view.
  const totals = useMemo(() => {
    const t = { count: filtered.length, total: 0, outstanding: 0 }
    for (const i of filtered) {
      t.total       += Number(i.total ?? 0)
      t.outstanding += (i.status !== 'paid' && i.status !== 'cancelled') ? Number(i.balance_due ?? 0) : 0
    }
    return t
  }, [filtered])

  return (
    <div className="w-full px-4 md:px-8 py-6 space-y-4">

      {/* Action row — New invoice button. Courier tax invoices are created
          from the Couriers tab (via CSV import + batch allocations); this
          button drives the manual/reimbursement creation path. */}
      <div className="flex justify-end">
        <button
          onClick={handleNewInvoice}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold text-white"
          style={{ background: 'var(--brand)' }}
        >
          <Plus className="w-4 h-4" /> New invoice
        </button>
      </div>

      {/* Chooser — only shown for reimbursable customers, who can bill either
          a reimbursable expense invoice or a blank typed invoice. */}
      {chooserOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.5)' }} onClick={e => { if (e.target === e.currentTarget) setChooserOpen(false) }}>
          <div className="w-full max-w-md rounded-2xl p-5" style={{ background: 'var(--surface)', boxShadow: 'var(--shadow-lg)' }}>
            <h3 className="text-base font-bold" style={{ color: 'var(--text)' }}>New invoice</h3>
            <p className="text-sm mt-0.5 mb-4" style={{ color: 'var(--text-muted)' }}>
              This is a reimbursable customer — pick what you&apos;re billing.
            </p>
            <div className="space-y-2">
              <Link href={reimbursableHref} className="block rounded-xl px-4 py-3" style={{ border: '1px solid var(--border)' }}>
                <span className="block text-sm font-bold" style={{ color: 'var(--text)' }}>Reimbursable expense invoice</span>
                <span className="block text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>Bundle salaries, courier charges and queued expenses for this customer.</span>
              </Link>
              <Link href={typedHref} className="block rounded-xl px-4 py-3" style={{ border: '1px solid var(--border)' }}>
                <span className="block text-sm font-bold" style={{ color: 'var(--text)' }}>Blank typed invoice</span>
                <span className="block text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>Type each line yourself (description, qty, rate, GST) and bill it.</span>
              </Link>
            </div>
            <div className="flex justify-end mt-4">
              <button onClick={() => setChooserOpen(false)} className="px-4 py-2 rounded-xl text-sm font-semibold" style={{ background: 'var(--surface-2)', color: 'var(--text-muted)' }}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* Filter row */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 text-xs" style={{ color: 'var(--text-muted)' }}>
          <Filter className="w-3.5 h-3.5" />
          <span>Filter</span>
        </div>
        <FilterPill active={filterType === 'all'}           onClick={() => setFilterType('all')}           label="All types" />
        <FilterPill active={filterType === 'tax_invoice'}   onClick={() => setFilterType('tax_invoice')}   label="Courier"    hue="#3B4AC7" />
        <FilterPill active={filterType === 'reimbursement'} onClick={() => setFilterType('reimbursement')} label="Reimbursement" hue="#2A7A50" />
        <span className="mx-1" style={{ color: 'var(--border)' }}>·</span>
        <FilterPill active={filterStatus === 'all'}  onClick={() => setFilterStatus('all')}  label="All statuses" />
        <FilterPill active={filterStatus === 'open'} onClick={() => setFilterStatus('open')} label="Open" hue="var(--amber)" />
        <FilterPill active={filterStatus === 'paid'} onClick={() => setFilterStatus('paid')} label="Paid" hue="#059669" />
        <span className="ml-auto text-xs" style={{ color: 'var(--text-muted)' }}>
          {totals.count} invoice{totals.count === 1 ? '' : 's'}
          {totals.outstanding > 0 && ` · ${mask(`₹${Math.round(totals.outstanding).toLocaleString('en-IN')}`)} outstanding`}
        </span>
      </div>

      {/* List */}
      {filtered.length === 0 ? (
        <div className="py-10">
          <EmptyState
            icon={FileText}
            title={invoices.length === 0 ? 'No invoices yet' : 'No invoices match'}
            message={invoices.length === 0
              ? "Create your first invoice and it'll show up here with its payment status."
              : 'Try clearing the type or status filter.'}
            actionLabel={invoices.length === 0 ? 'New invoice' : undefined}
            onAction={invoices.length === 0 ? handleNewInvoice : undefined}
          />
        </div>
      ) : (
        <div className="space-y-1.5">
          {filtered.map(inv => (
            <InvoiceRow
              key={inv.id}
              invoice={inv}
              isReimbursableCustomer={!!inv.customer_id && reimbursableSet.has(inv.customer_id)}
              onMarkPaid={handleMarkPaid}
              onDelete={handleDelete}
              onDownload={handleDownload}
              downloading={downloadingId === inv.id}
              picked={picked.has(inv.id)}
              onPick={settleable(inv) ? () => togglePick(inv.id) : undefined}
              editHref={editHref(inv)}
              marking={markingId  === inv.id}
              deleting={deletingId === inv.id}
            />
          ))}
        </div>
      )}

      {/* The real payment flow: account, amount, date, TDS — and an income
          transaction booked against the account that received the money. */}
      {payFor && (
        <MarkPaidModal
          invoice={payFor}
          onClose={() => setPayFor(null)}
          onSaved={() => { setPayFor(null); router.refresh() }}
        />
      )}

      {/* One payment across the ticked invoices. */}
      {receiptOpen && pickedInvoices.length > 0 && (
        <CombinedReceiptModal
          invoices={pickedInvoices}
          onClose={() => setReceiptOpen(false)}
          onSaved={() => { setReceiptOpen(false); setPicked(new Set()); router.refresh() }}
        />
      )}

      {/* The bar that appears once something is ticked. Sits above the tab
          bar so it cannot hide the thing you are about to press. */}
      {pickedInvoices.length > 0 && !receiptOpen && (
        <div className="fixed left-0 right-0 bottom-0 z-40 px-4 pb-4 pointer-events-none">
          <div className="mx-auto max-w-3xl rounded-2xl shadow-2xl px-4 py-3 flex items-center justify-between gap-3 pointer-events-auto"
            style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
            <div className="min-w-0">
              <p className="text-[13px] font-bold" style={{ color: 'var(--text)' }}>
                {pickedInvoices.length} invoice{pickedInvoices.length === 1 ? '' : 's'} ticked
              </p>
              <p className="text-[11.5px] truncate" style={{ color: 'var(--text-muted)' }}>
                {pickedCurrency === 'INR' ? fmtCur(pickedTotal, 'INR') : `${pickedCurrency} ${pickedTotal.toLocaleString('en-IN')}`} owed · one bank entry, their numbers on it
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button onClick={() => setPicked(new Set())}
                className="px-3 py-2 rounded-xl text-[12.5px] font-bold"
                style={{ background: 'var(--surface-2)', color: 'var(--text-muted)' }}>
                Clear
              </button>
              <button onClick={() => setReceiptOpen(true)}
                className="px-3.5 py-2 rounded-xl text-white text-[12.5px] font-bold"
                style={{ background: 'var(--brand)' }}>
                Record one payment
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function FilterPill({
  active, onClick, label, hue,
}: { active: boolean; onClick: () => void; label: string; hue?: string }) {
  const color = hue ?? '#6B7280'
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-xs px-2.5 py-1 rounded-full border font-medium whitespace-nowrap transition-colors"
      style={{
        borderColor: active ? color : 'var(--border)',
        background:  active ? `${color}18` : 'var(--surface)',
        color:       active ? color : 'var(--text-muted)',
      }}
    >
      {label}
    </button>
  )
}

function InvoiceRow({
  invoice, isReimbursableCustomer, onMarkPaid, onDelete, onDownload, editHref,
  marking, deleting, downloading, picked, onPick,
}: {
  invoice: Invoice
  isReimbursableCustomer: boolean
  onMarkPaid: (inv: Invoice) => void
  onDelete:   (inv: Invoice) => void
  onDownload: (inv: Invoice) => void
  editHref:   string
  marking:    boolean
  deleting:   boolean
  downloading: boolean
  picked:     boolean
  /** Absent on an invoice with nothing left to pay. */
  onPick?:    () => void
}) {
  const isReimbursement = invoice.invoice_type === 'reimbursement'
  const isPaid          = invoice.status === 'paid'
  const isCancelled     = invoice.status === 'cancelled'
  const isDraft         = invoice.status === 'draft'
  const canMarkPaid     = !isPaid && !isCancelled && !isDraft

  // Secondary CTA styling for reimbursable-customer courier invoices —
  // paying via the cascade is the normal flow, so we de-emphasize the button.
  const cascadedByReimbursement = !isReimbursement && isReimbursableCustomer

  return (
    // ONE LINE ON A COMPUTER, TWO ON A PHONE.
    //
    // A tick box, a type icon, the number, two badges, the customer, the
    // date, the amount and four controls need about 620px. At 390 the
    // number broke across two lines, the customer name went one word per
    // line, and the amount landed on top of the status chip. Below sm the
    // amount and the controls drop to their own line instead.
    <div className="px-4 py-3 rounded-xl" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
    <div className="flex items-center gap-3">
      {/* Tick it to put it in one combined payment. Missing on an invoice
          that is already paid or cancelled — there is nothing to settle. */}
      <input type="checkbox" checked={picked} onChange={() => onPick?.()} disabled={!onPick}
        className="shrink-0 disabled:opacity-25"
        title={onPick ? 'Include in one payment' : 'Nothing left to pay on this one'} />

      {/* Type icon */}
      <div
        className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
        style={{ background: isReimbursement ? 'rgba(42,122,80,0.12)' : 'color-mix(in srgb, var(--transfer) 12%, transparent)' }}
      >
        {isReimbursement
          ? <FileText className="w-4 h-4" style={{ color: '#2A7A50' }} />
          : <Truck    className="w-4 h-4" style={{ color: '#3B4AC7' }} />}
      </div>

      {/* Main body */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-semibold whitespace-nowrap" style={{ color: 'var(--text)' }}>{invoice.invoice_number}</span>
          <span
            className="text-[10px] px-1.5 py-0.5 rounded font-semibold uppercase tracking-widest"
            style={{
              background: isReimbursement ? 'rgba(42,122,80,0.12)' : 'color-mix(in srgb, var(--transfer) 12%, transparent)',
              color:      isReimbursement ? '#2A7A50' : '#3B4AC7',
            }}
          >
            {isReimbursement ? 'Reimbursement' : 'Courier'}
          </span>
          <StatusChip status={invoice.status} />
          {cascadedByReimbursement && (
            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }} title="Will settle automatically when the customer's reimbursement invoice is paid.">
              via reimbursement
            </span>
          )}
        </div>
        <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
          {invoice.customer_name} · {fmtMonth(invoice.invoice_month) ?? fmtDate(invoice.invoice_date)}
        </p>
      </div>

      {/* Amount */}
      <div className="hidden sm:block text-right shrink-0">
        <p className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{fmtCur(Number(invoice.total), invoice.currency)}</p>
        {!isPaid && invoice.balance_due > 0 && (
          <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{fmtCur(Number(invoice.balance_due), invoice.currency)} due</p>
        )}
      </div>

      {/* Actions — Mark paid + Edit + Delete */}
      <div className="hidden sm:flex items-center gap-1 shrink-0">
        {canMarkPaid && (
          <button
            onClick={() => onMarkPaid(invoice)}
            disabled={marking}
            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-50"
            style={{
              background: cascadedByReimbursement ? 'var(--surface)' : 'var(--brand)',
              color:      cascadedByReimbursement ? 'var(--text-muted)' : '#fff',
              border:     cascadedByReimbursement ? '1px solid var(--border)' : 'none',
            }}
            title={cascadedByReimbursement
              ? 'Usually not needed — auto-settles when the reimbursement invoice is paid.'
              : 'Mark this invoice as paid'}
          >
            {marking ? <Loader2 className="w-3.5 h-3.5 animate-spin inline" /> : 'Mark paid'}
          </button>
        )}
        {/* Download — the PDF without opening the invoice. The same text
            PDF the invoice's own page produces, from the same print view. */}
        <button
          onClick={() => onDownload(invoice)}
          disabled={downloading}
          className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-[var(--surface-2)] transition-colors disabled:opacity-50"
          title={`Download ${invoice.invoice_number} as PDF`}
        >
          {downloading
            ? <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--text-muted)' }} />
            : <Download className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />}
        </button>
        {/* Edit — opens the detail page (courier) or the builder with the
            existing invoice loaded (reimbursement). */}
        <Link
          href={editHref}
          className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-[var(--surface-2)] transition-colors"
          title="Edit invoice"
        >
          <Pencil className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
        </Link>
        {/* Delete — confirm dialog before firing. */}
        <button
          onClick={() => onDelete(invoice)}
          disabled={deleting}
          className="w-8 h-8 flex items-center justify-center rounded-lg  disabled:opacity-50 transition-colors"
          title="Delete invoice"
        >
          {deleting
            ? <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--expense)' }} />
            : <Trash2 className="w-3.5 h-3.5 " />}
        </button>
      </div>
    </div>

    {/* Phone: the amount and the controls, under the invoice. */}
    <div className="flex sm:hidden items-center justify-between gap-2 mt-2 pl-[2.75rem]">
      <p className="text-sm font-semibold shrink-0" style={{ color: 'var(--text)' }}>
        {fmtCur(Number(invoice.total), invoice.currency)}
        {!isPaid && invoice.balance_due > 0 && (
          <span className="text-[10px] font-normal ml-1.5" style={{ color: 'var(--text-muted)' }}>
            {fmtCur(Number(invoice.balance_due), invoice.currency)} due
          </span>
        )}
      </p>
      <div className="flex items-center gap-0.5 shrink-0">
        {canMarkPaid && (
          <button
            onClick={() => onMarkPaid(invoice)}
            disabled={marking}
            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-50"
            style={{
              background: cascadedByReimbursement ? 'var(--surface)' : 'var(--brand)',
              color:      cascadedByReimbursement ? 'var(--text-muted)' : '#fff',
              border:     cascadedByReimbursement ? '1px solid var(--border)' : 'none',
            }}
          >
            {marking ? <Loader2 className="w-3.5 h-3.5 animate-spin inline" /> : 'Mark paid'}
          </button>
        )}
        <button onClick={() => onDownload(invoice)} disabled={downloading}
          className="w-8 h-8 flex items-center justify-center rounded-lg disabled:opacity-50"
          title={`Download ${invoice.invoice_number} as PDF`}>
          {downloading
            ? <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--text-muted)' }} />
            : <Download className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />}
        </button>
        <Link href={editHref} className="w-8 h-8 flex items-center justify-center rounded-lg" title="Edit invoice">
          <Pencil className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />
        </Link>
        <button onClick={() => onDelete(invoice)} disabled={deleting}
          className="w-8 h-8 flex items-center justify-center rounded-lg disabled:opacity-50" title="Delete invoice">
          {deleting
            ? <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--expense)' }} />
            : <Trash2 className="w-3.5 h-3.5 " />}
        </button>
      </div>
    </div>
    </div>
  )
}

function StatusChip({ status }: { status: Invoice['status'] }) {
  const map: Record<Invoice['status'], { bg: string; fg: string; label: string; icon: React.ReactNode }> = {
    draft:      { bg: 'rgba(107,114,128,0.15)', fg: '#6B7280',  label: 'Draft',      icon: <Clock       className="w-3 h-3" /> },
    sent:      { bg: 'rgba(180,83,9,0.15)',    fg: 'var(--amber)', label: 'Sent',       icon: <Clock       className="w-3 h-3" /> },
    finalized:  { bg: 'color-mix(in srgb, var(--income) 15%, transparent)',   fg: '#16A34A', label: 'Finalized',  icon: <CheckCircle2 className="w-3 h-3" /> },
    paid:       { bg: 'rgba(16,185,129,0.15)',  fg: '#059669', label: 'Paid',       icon: <DollarSign  className="w-3 h-3" /> },
    overdue:    { bg: 'color-mix(in srgb, var(--expense) 15%, transparent)',   fg: 'var(--expense)', label: 'Overdue',    icon: <Clock       className="w-3 h-3" /> },
    cancelled:  { bg: 'rgba(107,114,128,0.15)', fg: '#6B7280', label: 'Cancelled',  icon: <Clock       className="w-3 h-3" /> },
  }
  const s = map[status] ?? map.draft
  return (
    <span className="text-[10px] px-1.5 py-0.5 rounded font-semibold flex items-center gap-1" style={{ background: s.bg, color: s.fg }}>
      {s.icon}
      {s.label}
    </span>
  )
}
