'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Plus, Trash2, Loader2, Download, Banknote, FileMinus, FilePlus } from 'lucide-react'
import { notify } from '@/components/shared/Toast'
import { confirmDialog } from '@/components/shared/ConfirmDialog'
import { money } from '@/lib/documents/money'
import {
  PAYMENT_KINDS, paymentTotals, partyBalance, balanceWords, kindLabel, kindHint,
  direction, paymentProblem, type PaymentKind, type PaymentParty,
} from '@/lib/orders/payments'
import { paymentSlipDocModel, paymentSlipFilename, type PaymentSlipInput } from '@/lib/orders/paymentSlip'
import { computeReceipt, receiptWorkings, blendedRate, type AdjustmentCurrency, type AdjustmentSign } from '@/lib/orders/receipt'
import { settledFromRow } from '@/lib/orders/settleRunner'

export interface OrderPaymentRow {
  id: string
  kind: PaymentKind
  party: PaymentParty
  amount: number
  paid_date: string
  account_id: string | null
  party_name: string | null
  reference: string | null
  note: string | null
  transaction_id: string | null
  /** Filled in on a foreign-currency receipt. */
  realised_rate: number | null
  settled_fx: number | null
  remittance_inr: number | null
  bank_charges: number | null
  /** The paper this payment marked as paid, so deleting it can put it back. */
  settled?: unknown
}

interface Props {
  orderId: string
  orderNumber: string
  customerPoNo: string | null
  locked: boolean
  payments: OrderPaymentRow[]
  accounts: { id: string; name: string }[]
  suppliers: { id: string; name: string }[]
  /** Everything the supplier has billed on this order. */
  billedTotal: number
  /** Everything invoiced to the customer, in rupees. */
  invoicedTotal: number
  /** Who the purchase order went to, if one has been raised. */
  defaultParty: string | null
  customerName: string
  customers: { id: string; name: string }[]
  /** The order's currency. 'INR' means no rate to work out. */
  currency: string
  /** What is still uninvoiced-to-settled, in the order currency, as a default. */
  invoiceFxOutstanding: number
  /** Letterhead for the slip. */
  brand: Omit<PaymentSlipInput, 'number' | 'kind' | 'amount' | 'date' | 'orderNumber'>
  /** Customer invoices on this order with money still on them. */
  openInvoices: OpenPaperSummary
  /** Supplier bills on this order still to be paid. */
  openBills: OpenPaperSummary
  /**
   * Where to go when one payment covers invoices on OTHER orders too.
   *
   * That receipt does not belong to this order — it belongs to the
   * invoices — so it is recorded on the invoices list, where they can all
   * be ticked together and one bank entry posted for the lot. Null when
   * this order has nothing open.
   */
  acrossOrdersHref?: string | null
  /**
   * Every invoice this customer still owes on — this order's and the other
   * orders'. A remittance rarely respects the boundary between one order
   * and the next, so the payment form lets you tick whichever ones it
   * actually covers.
   */
  settleableInvoices?: SettleableInvoice[]
}

export interface SettleableInvoice {
  id: string
  invoice_number: string
  invoice_date: string
  currency: string
  outstanding: number
  onThisOrder: boolean
  orderNumber: string | null
}

export interface OpenPaperSummary {
  count: number
  total: number
  currency: string
}

const card = { borderColor: 'var(--border)', background: 'var(--surface)' }

/**
 * One side of the order. The two are never netted together: an order fully
 * paid out with nothing collected yet is the case worth seeing, and a single
 * combined figure hides exactly that.
 */
function Side({ title, paperLabel, paper, moved, advances, balance, party, emptyHint, open, onSettle }: {
  title: string; paperLabel: string; paper: number; moved: number; advances: number
  balance: number; party: PaymentParty; emptyHint: string
  /** The paper on this side still carrying money. */
  open?: OpenPaperSummary
  /** Offered only when there is something to settle and the order is open. */
  onSettle?: () => void
}) {
  const words = balanceWords(balance, party)
  const good = party === 'customer' ? balance <= 0 : balance <= 0
  return (
    <div className="rounded-xl p-3" style={{ background: 'var(--surface-2)' }}>
      <div className="text-[10px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>{title}</div>
      {paper === 0 && moved === 0 ? (
        <p className="text-[12px] mt-1" style={{ color: 'var(--text-faint)' }}>{emptyHint}</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-4 gap-y-0.5 mt-1 text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
            <span>{paperLabel} <b className="tabular-nums" style={{ color: 'var(--text)' }}>{money(paper)}</b></span>
            <span>{party === 'customer' ? 'Received' : 'Paid'} <b className="tabular-nums" style={{ color: 'var(--text)' }}>{money(moved)}</b></span>
            {advances > 0 && <span>advance <b className="tabular-nums" style={{ color: 'var(--text)' }}>{money(advances)}</b></span>}
          </div>
          <div className="text-[13px] mt-1">
            {words === 'Settled'
              ? <b style={{ color: 'var(--income)' }}>Settled</b>
              : <><b className="tabular-nums" style={{ color: good ? 'var(--income)' : 'var(--expense)' }}>{money(Math.abs(balance))}</b>
                  <span style={{ color: 'var(--text-muted)' }}> {words}</span></>}
          </div>
          {/* The paper behind the figure. Saying how many are still open is
              the difference between "they owe us" and "these two invoices
              are the ones to chase". */}
          {open && open.count > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <span className="text-[11.5px]" style={{ color: 'var(--text-faint)' }}>
                {open.count} {party === 'customer' ? 'invoice' : 'bill'}{open.count === 1 ? '' : 's'} still open
              </span>
              {onSettle && (
                <button onClick={onSettle} className="text-[11.5px] font-bold" style={{ color: 'var(--brand)' }}>
                  {party === 'customer' ? 'Record the receipt' : 'Pay the supplier'}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
const iStyle = { background: 'var(--surface-2)', borderColor: 'var(--border)', color: 'var(--text)' }
const iCls = 'w-full px-3 py-2 rounded-lg border text-sm mt-1'
const n = (v: string) => parseFloat(v) || 0

export default function OrderPayments(p: Props) {
  const router = useRouter()
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [slipBusy, setSlipBusy] = useState<string | null>(null)

  const [party, setParty] = useState<PaymentParty>('supplier')
  const [kind, setKind] = useState<PaymentKind>('advance')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [accountId, setAccountId] = useState(p.accounts[0]?.id ?? '')
  const [supplierId, setSupplierId] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  // Mark the order's own paper paid along with the payment. On by default:
  // a receipt that leaves its invoice open is the thing people forget, and
  // it is the reason the same money gets chased twice.
  const [settle, setSettle] = useState(true)
  // Which invoices this payment closes. Starts as the ones on this order,
  // and anything else the customer owes can be added.
  const [tickedInvoices, setTickedInvoices] = useState<Set<string> | null>(null)
  // What the last save actually did to the paper. A toast disappears; this
  // stays until the next one, because "nothing was marked paid" is exactly
  // the sentence somebody needs to still be able to read.
  const [lastNote, setLastNote] = useState<string | null>(null)

  // A foreign-currency receipt: what came in, what the bank took, and what
  // the customer actually settled. The rate is worked out, never typed.
  const [remittance, setRemittance] = useState('')
  const [bankCharges, setBankCharges] = useState('')
  const [invoiceFx, setInvoiceFx] = useState('')
  const [adjAmount, setAdjAmount] = useState('')
  const [adjCurrency, setAdjCurrency] = useState<AdjustmentCurrency>('fx')
  const [adjSign, setAdjSign] = useState<AdjustmentSign>('deduct')
  const [adjReason, setAdjReason] = useState('')

  const settleable = p.settleableInvoices ?? []
  const mine = settleable.filter(i => i.onThisOrder)
  const theirs = settleable.filter(i => !i.onThisOrder)
  // Untouched, the tick marks are this order's invoices. Once you touch
  // one, your choice stands.
  const ticked = tickedInvoices ?? new Set(mine.map(i => i.id))
  function toggleInvoice(id: string) {
    const next = new Set(ticked)
    if (next.has(id)) next.delete(id); else next.add(id)
    setTickedInvoices(next)
  }
  const tickedRows = settleable.filter(i => ticked.has(i.id))
  const tickedTotal = Math.round(tickedRows.reduce((t, i) => t + i.outstanding, 0) * 100) / 100
  const tickedCurrency = tickedRows[0]?.currency ?? p.currency
  const inInvoiceCurrency = (v: number) => tickedCurrency === 'INR'
    ? money(v)
    : `${tickedCurrency} ${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  // On an export receipt the rate divides by what the TICKED invoices owe,
  // not by a number typed again beside them: the denominator and the thing
  // being settled cannot be allowed to disagree.
  const invoiceFxDefault = tickedRows.length > 0 && tickedCurrency !== 'INR'
    ? tickedTotal
    : p.invoiceFxOutstanding

  const isExport = p.currency !== 'INR'
  const fxMode = isExport && party === 'customer'
  const receipt = computeReceipt({
    remittanceInr: n(remittance),
    bankCharges: n(bankCharges),
    invoiceFx: n(invoiceFx) || invoiceFxDefault,
    adjustment: n(adjAmount) ? { amount: n(adjAmount), currency: adjCurrency, sign: adjSign } : null,
  })

  // What every receipt so far adds up to, weighted by what it settled.
  const achieved = blendedRate(
    p.payments
      .filter(r => r.party === 'customer' && r.realised_rate && r.settled_fx)
      .map(r => ({ netInr: Number(r.realised_rate) * Number(r.settled_fx), settledFx: Number(r.settled_fx) })))

  const supplierSide = paymentTotals(p.payments, 'supplier')
  const customerSide = paymentTotals(p.payments, 'customer')
  const supplierOwed = partyBalance(p.billedTotal, p.payments, 'supplier')
  const customerOwed = partyBalance(p.invoicedTotal, p.payments, 'customer')
  const accountName = (id: string | null) => p.accounts.find(a => a.id === id)?.name ?? null

  // The paper behind whichever side the form is on.
  const openPaper = party === 'customer' ? p.openInvoices : p.openBills
  const paperWord = party === 'customer' ? 'invoice' : 'bill'


  /** Open the form already filled in to clear one side outright. */
  function settleInFull(side: PaymentParty) {
    const paper = side === 'customer' ? p.openInvoices : p.openBills
    setParty(side)
    setKind('settlement')
    setSettle(true)
    if (side === 'customer' && fxModeFor(side)) setInvoiceFx(String(paper.total))
    else setAmount(String(paper.total))
    setAdding(true)
  }
  function fxModeFor(side: PaymentParty) { return isExport && side === 'customer' }

  async function add() {
    const partyName = party === 'customer'
      ? (p.customers.find(c => c.id === customerId)?.name ?? p.customerName)
      : (p.suppliers.find(s => s.id === supplierId)?.name ?? p.defaultParty ?? null)
    const input = {
      kind, party, date, accountId, partyName, reference, note,
      // On a foreign receipt the amount IS the net of the workings, so the
      // bank entry matches the statement rather than the remittance advice.
      amount: fxMode && n(remittance) > 0 ? receipt.netInr : parseFloat(amount),
    }
    const bad = paymentProblem(input)
    if (bad) { notify(bad, 'info'); return }

    setBusy(true)
    try {
      const res = await fetch(`/api/orders/${p.orderId}/payments`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...input,
          supplierId: party === 'supplier' ? (supplierId || null) : null,
          customerId: party === 'customer' ? (customerId || null) : null,
          settle: settle && (party === 'customer' ? tickedRows.length > 0 : openPaper.count > 0),
          // Exactly these, when the customer side has a list to tick. The
          // payment can close invoices on other orders, which is what a
          // single remittance usually does.
          settleInvoiceIds: party === 'customer' ? tickedRows.map(i => i.id) : null,
          ...(fxMode && n(remittance) > 0 ? {
            fx: {
              remittanceInr: n(remittance), bankCharges: n(bankCharges),
              invoiceFx: n(invoiceFx) || p.invoiceFxOutstanding,
              adjustmentAmount: n(adjAmount), adjustmentCurrency: adjCurrency,
              adjustmentSign: adjSign, adjustmentReason: adjReason.trim() || null,
            },
          } : {}),
        }),
      })
      const data = await res.json()
      if (!res.ok) { notify(data.error ?? 'Could not record that', 'error'); return }
      setLastNote(data.settleNote ?? null)
      notify(data.settleNote
        ? `${kindLabel(kind, party)} recorded. ${data.settleNote}`
        : `${kindLabel(kind, party)} recorded — the bank entry is posted too`, 'success')
      setAdding(false); setAmount(''); setReference(''); setNote('')
      setRemittance(''); setBankCharges(''); setInvoiceFx(''); setAdjAmount(''); setAdjReason('')
      router.refresh()
    } finally { setBusy(false) }
  }

  async function remove(row: OrderPaymentRow) {
    // A payment that settled paper takes that back too, and the person
    // deleting it should know before, not find out on the invoices page.
    const settledHere = settledFromRow(row.settled)
    const alsoWord = settledHere.length > 0
      ? ` ${settledHere.length === 1 ? 'The ' : `The ${settledHere.length} `}${
          settledHere[0].side === 'customer' ? 'invoice' : 'bill'}${
          settledHere.length === 1 ? '' : 's'} it marked as paid goes back to unpaid.`
      : ''
    const ok = await confirmDialog({
      title: `Delete this ${kindLabel(row.kind, row.party).toLowerCase()}?`,
      message: (row.transaction_id
        ? `${money(row.amount)} on ${row.paid_date}. The bank entry it posted goes with it, and the account balance changes.`
        : `${money(row.amount)} on ${row.paid_date}. There is no bank entry linked to it.`) + alsoWord,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    setBusy(true)
    try {
      const res = await fetch(`/api/orders/${p.orderId}/payments?paymentId=${row.id}`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { notify(data.error ?? 'Could not delete', 'error'); return }
      notify('Deleted, bank entry and all', 'success')
      router.refresh()
    } finally { setBusy(false) }
  }

  async function slip(row: OrderPaymentRow) {
    setSlipBusy(row.id)
    try {
      const { downloadDocModelPdf } = await import('@/lib/pdf/renderDocModelPdf')
      const input: PaymentSlipInput = {
        ...p.brand,
        number: row.reference?.trim() || row.id.slice(0, 8).toUpperCase(),
        kind: row.kind,
        party: row.party,
        amount: Number(row.amount),
        date: row.paid_date,
        partyName: row.party_name ?? (row.party === 'customer' ? p.customerName : p.defaultParty) ?? null,
        accountName: accountName(row.account_id),
        reference: row.reference,
        note: row.note,
        orderNumber: p.orderNumber,
        customerPoNo: p.customerPoNo,
      }
      await downloadDocModelPdf(paymentSlipDocModel(input), paymentSlipFilename(input))
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not make the slip', 'error')
    } finally { setSlipBusy(null) }
  }

  return (
    <div className="rounded-2xl border p-5 space-y-3" style={card}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-extrabold" style={{ color: 'var(--text)' }}>Money on this order</h2>
          <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Advances and payments to the supplier. Each one posts a real bank entry, so the balances and the
            Books move with it — and deleting one takes that entry with it.
          </p>
        </div>
        {!p.locked && (
          <button onClick={() => setAdding(v => !v)} className="shrink-0 flex items-center gap-1.5 text-[12px] font-bold" style={{ color: 'var(--brand)' }}>
            <Plus className="w-3.5 h-3.5" /> Record a payment
          </button>
        )}
      </div>

      {/* Both sides of the order, kept apart. Netting them would hide the
          case that matters: fully paid out and nothing collected yet. */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <Side
          title="From the customer" paperLabel="Invoiced"
          paper={p.invoicedTotal} moved={customerSide.net} advances={customerSide.advances}
          balance={customerOwed} party="customer"
          open={p.openInvoices}
          onSettle={p.locked ? undefined : () => settleInFull('customer')}
          emptyHint="Nothing invoiced yet — attach a customer invoice below and this fills in."
        />
        <Side
          title="To the supplier" paperLabel="Billed"
          paper={p.billedTotal} moved={supplierSide.net} advances={supplierSide.advances}
          balance={supplierOwed} party="supplier"
          open={p.openBills}
          onSettle={p.locked ? undefined : () => settleInFull('supplier')}
          emptyHint="Nothing billed yet — attach a supplier bill below and this fills in."
        />
      </div>

      {lastNote && (
        <div className="rounded-xl px-3 py-2 text-[12.5px] flex items-start justify-between gap-3"
          style={{ background: 'var(--surface-2)', color: 'var(--text-muted)' }}>
          <span>{lastNote}</span>
          <button onClick={() => setLastNote(null)} className="shrink-0 font-bold" style={{ color: 'var(--text-faint)' }}>×</button>
        </div>
      )}

      {/* The case the two buttons above cannot handle: one payment covering
          invoices from several orders. It is recorded where the invoices
          are, not here, because it is not this order's payment alone. */}
      {p.acrossOrdersHref && !p.locked && (
        <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
          Paid together with other orders?{' '}
          <Link href={p.acrossOrdersHref} className="font-bold" style={{ color: 'var(--brand)' }}>
            Record one receipt across invoices
          </Link>{' '}
          — tick every invoice it covers and one bank entry is posted for the lot.
        </p>
      )}

      {adding && !p.locked && (
        <div className="rounded-xl border p-3" style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Which side
              <select value={party} onChange={e => setParty(e.target.value as PaymentParty)} className={iCls} style={iStyle}>
                <option value="customer">From the customer</option>
                <option value="supplier">To the supplier</option>
              </select>
            </label>
            <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>What is it
              <select value={kind} onChange={e => setKind(e.target.value as PaymentKind)} className={iCls} style={iStyle}>
                {PAYMENT_KINDS.map(k => <option key={k.key} value={k.key}>{kindLabel(k.key, party)}</option>)}
              </select>
              <span className="block mt-1 text-[10px] font-normal" style={{ color: 'var(--text-faint)' }}>
                {kindHint(kind, party)}
              </span>
            </label>
            {fxMode ? (
              <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Rupees received
                <input value={remittance} onChange={e => setRemittance(e.target.value)} inputMode="decimal" placeholder="4150000" className={iCls} style={iStyle} />
                <span className="block mt-1 text-[10px] font-normal" style={{ color: 'var(--text-faint)' }}>
                  What the bank credited, before charges.
                </span>
              </label>
            ) : (
              <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Amount (₹)
                <input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" placeholder="100000" className={iCls} style={iStyle} />
              </label>
            )}
            <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Date
              <input type="date" value={date} onChange={e => setDate(e.target.value)} className={iCls} style={iStyle} />
            </label>
            <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
              {direction(kind, party) === 'in' ? 'Into which account' : 'Out of which account'}
              <select value={accountId} onChange={e => setAccountId(e.target.value)} className={iCls} style={iStyle}>
                <option value="">— pick —</option>
                {p.accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            {party === 'supplier' ? (
              <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Supplier
                <select value={supplierId} onChange={e => setSupplierId(e.target.value)} className={iCls} style={iStyle}>
                  <option value="">{p.defaultParty ?? '— pick —'}</option>
                  {p.suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
            ) : (
              <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Customer
                <select value={customerId} onChange={e => setCustomerId(e.target.value)} className={iCls} style={iStyle}>
                  <option value="">{p.customerName}</option>
                  {p.customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
            )}
            <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Reference
              <input value={reference} onChange={e => setReference(e.target.value)} placeholder="NEFT / cheque no." className={iCls} style={iStyle} />
            </label>
          </div>
          {/* A receipt in rupees against an invoice in another currency. The
              rate is never typed — it falls out of the bank advice. */}
          {fxMode && (
            <div className="rounded-xl border p-3 mt-3" style={{ borderColor: 'var(--border)', background: 'var(--surface)' }}>
              <div className="text-[10px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                Rate you actually got
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-1">
                <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Bank charges (₹)
                  <input value={bankCharges} onChange={e => setBankCharges(e.target.value)} inputMode="decimal" placeholder="1500" className={iCls} style={iStyle} />
                </label>
                <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Invoice value ({p.currency})
                  <input value={invoiceFx} onChange={e => setInvoiceFx(e.target.value)} inputMode="decimal"
                    placeholder={invoiceFxDefault ? String(invoiceFxDefault) : '48000'} className={iCls} style={iStyle} />
                  {!invoiceFx && invoiceFxDefault > 0 && (
                    <span className="block mt-1 text-[10px] font-normal" style={{ color: 'var(--text-faint)' }}>
                      Left blank, the ticked invoices' {p.currency} {invoiceFxDefault} is used.
                    </span>
                  )}
                </label>
                <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Addition / deduction
                  <div className="flex gap-1.5 mt-1">
                    <select value={adjSign} onChange={e => setAdjSign(e.target.value as AdjustmentSign)}
                      className="px-2 py-2 rounded-lg border text-sm" style={iStyle}>
                      <option value="add">+ add</option>
                      <option value="deduct">− deduct</option>
                    </select>
                    <input value={adjAmount} onChange={e => setAdjAmount(e.target.value)} inputMode="decimal" placeholder="500"
                      className="flex-1 min-w-0 px-3 py-2 rounded-lg border text-sm" style={iStyle} />
                    <select value={adjCurrency} onChange={e => setAdjCurrency(e.target.value as AdjustmentCurrency)}
                      className="px-2 py-2 rounded-lg border text-sm" style={iStyle}>
                      <option value="fx">{p.currency}</option>
                      <option value="inr">INR</option>
                    </select>
                  </div>
                  <span className="block mt-1 text-[10px] font-normal" style={{ color: 'var(--text-faint)' }}>
                    In {p.currency} it changes what the customer settled. In rupees it changes the rupees that came in.
                  </span>
                </label>
                <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>What it was
                  <input value={adjReason} onChange={e => setAdjReason(e.target.value)} placeholder="Short payment / discount" className={iCls} style={iStyle} />
                </label>
              </div>

              <div className="mt-3 rounded-lg p-2.5" style={{ background: 'var(--surface-2)' }}>
                {receipt.realisedRate ? (
                  <>
                    <div className="text-[13px]" style={{ color: 'var(--text)' }}>
                      Rate on this receipt <b className="tabular-nums text-[15px]">₹{receipt.realisedRate.toFixed(4)}</b>
                      <span style={{ color: 'var(--text-muted)' }}> per {p.currency}</span>
                    </div>
                    {receiptWorkings({
                      remittanceInr: n(remittance), bankCharges: n(bankCharges),
                      invoiceFx: n(invoiceFx) || p.invoiceFxOutstanding,
                      adjustment: n(adjAmount) ? { amount: n(adjAmount), currency: adjCurrency, sign: adjSign } : null,
                    }, p.currency).map((line, i) => (
                      <div key={i} className="text-[11.5px] tabular-nums mt-0.5" style={{ color: 'var(--text-muted)' }}>{line}</div>
                    ))}
                    <div className="text-[11.5px] mt-1" style={{ color: 'var(--text-faint)' }}>
                      {money(receipt.netInr)} is what gets posted to the bank, so it matches the statement.
                    </div>
                  </>
                ) : (
                  <div className="text-[12px]" style={{ color: 'var(--text-faint)' }}>
                    {/* Before anything is typed there is no problem yet, only
                        an empty form. Saying "nothing received after charges"
                        to someone who has not typed a figure reads as a fault. */}
                    {n(remittance) > 0
                      ? (receipt.problem ?? 'Fill in the rupees received and the invoice value, and the rate works itself out.')
                      : 'Put in the rupees the bank credited and the charges, and the rate works itself out.'}
                  </div>
                )}
                {achieved && (
                  <div className="text-[11.5px] mt-1.5 pt-1.5" style={{ color: 'var(--text-muted)', borderTop: '1px solid var(--border)' }}>
                    Across every receipt so far: <b className="tabular-nums" style={{ color: 'var(--text)' }}>₹{achieved.toFixed(4)}</b> per {p.currency}
                  </div>
                )}
              </div>
            </div>
          )}
          <input value={note} onChange={e => setNote(e.target.value)} placeholder="What this payment is for — 30% on order confirmation, say"
            className="w-full px-3 py-2 rounded-lg border text-sm mt-3" style={iStyle} />

          {/* The bookwork that used to be left undone. A receipt posted the
              bank entry and the invoice behind it stayed open, so the same
              money got chased twice. Oldest first, as far as the money goes. */}
          {/* WHICH INVOICES THIS CLOSES.
              One remittance usually pays whatever was outstanding, not
              whatever happens to sit on the order you opened. So this
              order's invoices are ticked to start with and the customer's
              other open invoices are right underneath, ready to be added. */}
          {party === 'customer' && settleable.length > 0 && (
            <div className="mt-3 rounded-xl p-3" style={{ background: 'var(--surface-2)' }}>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={settle} onChange={e => setSettle(e.target.checked)} />
                <span className="text-[12.5px] font-bold" style={{ color: 'var(--text)' }}>
                  Mark these invoices paid with this payment
                </span>
              </label>

              {settle && (
                <div className="mt-2 space-y-1.5">
                  {mine.map(i => (
                    <label key={i.id} className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={ticked.has(i.id)} onChange={() => toggleInvoice(i.id)} />
                      <span className="flex-1 min-w-0 text-[12.5px] truncate" style={{ color: 'var(--text)' }}>
                        {i.invoice_number} <span style={{ color: 'var(--text-faint)' }}>· this order</span>
                      </span>
                      <span className="tabular-nums text-[12.5px]" style={{ color: 'var(--text)' }}>
                        {i.currency === 'INR' ? money(i.outstanding) : `${i.currency} ${i.outstanding.toLocaleString('en-IN')}`}
                      </span>
                    </label>
                  ))}

                  {theirs.length > 0 && (
                    <>
                      <p className="text-[10.5px] font-bold uppercase tracking-wide pt-1.5"
                        style={{ color: 'var(--text-faint)', borderTop: '1px solid var(--border)' }}>
                        Also open for {p.customerName}
                      </p>
                      {theirs.map(i => (
                        <label key={i.id} className="flex items-center gap-2 cursor-pointer">
                          <input type="checkbox" checked={ticked.has(i.id)} onChange={() => toggleInvoice(i.id)} />
                          <span className="flex-1 min-w-0 text-[12.5px] truncate" style={{ color: 'var(--text)' }}>
                            {i.invoice_number}
                            <span style={{ color: 'var(--text-faint)' }}> · {i.orderNumber ?? 'no order'}</span>
                          </span>
                          <span className="tabular-nums text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
                            {i.currency === 'INR' ? money(i.outstanding) : `${i.currency} ${i.outstanding.toLocaleString('en-IN')}`}
                          </span>
                        </label>
                      ))}
                    </>
                  )}

                  <div className="flex justify-between pt-1.5 text-[12.5px] font-bold"
                    style={{ borderTop: '1px solid var(--border)', color: 'var(--text)' }}>
                    <span>{tickedRows.length} ticked</span>
                    <span className="tabular-nums">{inInvoiceCurrency(tickedTotal)}</span>
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
                    Oldest first, as far as this payment goes. One bank entry, not one per invoice.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* The supplier side has no list to tick: a bill is paid or it is
              not, and they are all on this order. */}
          {party === 'supplier' && openPaper.count > 0 && (
            <label className="flex items-start gap-2 mt-3 cursor-pointer">
              <input type="checkbox" checked={settle} onChange={e => setSettle(e.target.checked)} className="mt-0.5" />
              <span className="text-[12.5px]" style={{ color: 'var(--text)' }}>
                Also mark the {openPaper.count === 1 ? paperWord : `${openPaper.count} ${paperWord}s`} on this order as paid
                <span className="block text-[11px]" style={{ color: 'var(--text-faint)' }}>
                  {money(openPaper.total)} still open. Oldest first, as far as this payment goes — no second bank entry.
                </span>
              </span>
            </label>
          )}

          <div className="flex justify-end gap-2 mt-3">
            <button onClick={() => setAdding(false)} className="px-3.5 py-2 rounded-xl text-[13px] font-bold" style={{ background: 'var(--surface)', color: 'var(--text)' }}>Cancel</button>
            <button onClick={add} disabled={busy} className="flex items-center gap-2 px-3.5 py-2 rounded-xl text-white text-[13px] font-bold disabled:opacity-60" style={{ background: 'var(--brand)' }}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Banknote className="w-4 h-4" />} Record and post
            </button>
          </div>
        </div>
      )}

      {p.payments.length === 0 ? (
        <p className="text-[13px] py-2" style={{ color: 'var(--text-faint)' }}>Nothing paid on this order yet.</p>
      ) : (
        <div className="space-y-1.5">
          {p.payments.map(row => (
            <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-3 py-2" style={{ background: 'var(--surface-2)' }}>
              <div className="min-w-0">
                <div className="text-[13px] font-semibold" style={{ color: 'var(--text)' }}>
                  {kindLabel(row.kind, row.party)}
                  {row.party_name && <span style={{ color: 'var(--text-muted)' }}> · {row.party_name}</span>}
                </div>
                <div className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                  {row.paid_date}
                  {accountName(row.account_id) && ` · ${accountName(row.account_id)}`}
                  {row.reference && ` · ${row.reference}`}
                  {/* A payment whose bank entry was deleted elsewhere. Said
                      plainly rather than quietly showing a figure that is no
                      longer in the balances. */}
                  {!row.transaction_id && <span style={{ color: 'var(--expense)' }}> · no bank entry</span>}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[14px] font-extrabold tabular-nums" style={{ color: direction(row.kind, row.party) === 'in' ? 'var(--income)' : 'var(--text)' }}>
                  {direction(row.kind, row.party) === 'in' ? '+' : '−'}{money(row.amount)}
                </span>
                <button onClick={() => slip(row)} disabled={slipBusy === row.id}
                  className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: 'var(--surface)' }}
                  aria-label={direction(row.kind, row.party) === 'in' ? 'Receipt' : 'Payment slip'}>
                  {slipBusy === row.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" style={{ color: 'var(--text-muted)' }} />}
                </button>
                {!p.locked && (
                  <button onClick={() => remove(row)} disabled={busy}
                    className="w-8 h-8 rounded-lg flex items-center justify-center" style={{ background: 'var(--surface)' }} aria-label="Delete">
                    <Trash2 className="w-3.5 h-3.5 text-[var(--expense)]" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Adjustments both ways. These are documents, not cash — the money
          follows when the note is settled. */}
      {!p.locked && (
        <div className="flex flex-wrap gap-2 pt-2" style={{ borderTop: '1px solid var(--border)' }}>
          <Link href={`/suppliers/documents/debit_note/new?fromOrder=${p.orderId}`}
            className="flex items-center gap-1.5 text-[12px] font-bold px-2.5 py-1.5 rounded-lg" style={{ background: 'var(--surface-2)', color: 'var(--brand)' }}>
            <FileMinus className="w-3.5 h-3.5" /> Debit note — supplier owes me
          </Link>
          <Link href={`/suppliers/documents/credit_note/new?fromOrder=${p.orderId}`}
            className="flex items-center gap-1.5 text-[12px] font-bold px-2.5 py-1.5 rounded-lg" style={{ background: 'var(--surface-2)', color: 'var(--brand)' }}>
            <FilePlus className="w-3.5 h-3.5" /> Credit note — I owe the supplier
          </Link>
        </div>
      )}
    </div>
  )
}
