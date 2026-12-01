'use client'

/**
 * One payment, several invoices.
 *
 * A customer pays once for four invoices. Entering it four times posts four
 * bank entries and the statement shows one. This records what actually
 * happened: one arrival of money, spread across the invoices it paid, with
 * their numbers written on the bank entry.
 *
 * On an export receipt the rate is NOT typed. It falls out of the rupees the
 * bank credited, less its charges, over what the ticked invoices owe — the
 * whole remittance at once, because that is the only figure the rate is
 * honest about. The workings are shown so nobody has to trust one number.
 */

import { useEffect, useMemo, useState } from 'react'
import { Loader2, Banknote } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { notify } from '@/components/shared/Toast'
import { money } from '@/lib/documents/money'
import { planReceipt, receiptProblem, overpaid } from '@/lib/customers/combinedReceipt'
import type { AdjustmentCurrency, AdjustmentSign } from '@/lib/orders/receipt'
import type { OpenPaper } from '@/lib/orders/settle'

export interface ReceiptInvoice {
  id: string
  invoice_number: string
  invoice_date: string
  customer_name: string
  currency: string
  outstanding: number
}

const iStyle = { background: 'var(--surface-2)', borderColor: 'var(--border)', color: 'var(--text)' }
const iCls = 'w-full px-3 py-2 rounded-lg border text-sm mt-1'
const n = (v: string) => parseFloat(v) || 0

export default function CombinedReceiptModal({
  invoices, onClose, onSaved,
}: {
  invoices: ReceiptInvoice[]
  onClose: () => void
  onSaved: () => void
}) {
  const [accounts, setAccounts] = useState<{ id: string; name: string }[]>([])
  const [accountId, setAccountId] = useState('')
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [amount, setAmount] = useState('')
  const [remittance, setRemittance] = useState('')
  const [charges, setCharges] = useState('')
  const [adjAmount, setAdjAmount] = useState('')
  const [adjCurrency, setAdjCurrency] = useState<AdjustmentCurrency>('fx')
  const [adjSign, setAdjSign] = useState<AdjustmentSign>('deduct')
  const [adjReason, setAdjReason] = useState('')
  const [reference, setReference] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    void (async () => {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return
      const { data } = await supabase.from('accounts')
        .select('id, name').eq('user_id', user.id).order('name')
      if (!alive) return
      const rows = (data ?? []) as { id: string; name: string }[]
      setAccounts(rows)
      setAccountId(prev => prev || rows[0]?.id || '')
    })()
    return () => { alive = false }
  }, [])

  const currency = invoices[0]?.currency || 'INR'
  const mixed = new Set(invoices.map(i => i.currency || 'INR')).size > 1
  const foreign = currency !== 'INR'

  const papers: OpenPaper[] = useMemo(() => invoices.map(i => ({
    id: i.id, number: i.invoice_number, date: i.invoice_date, outstanding: i.outstanding,
  })), [invoices])

  const draft = {
    papers, currency, accountId, paymentDate: date,
    amountInr: n(amount),
    remittanceInr: n(remittance),
    bankCharges: n(charges),
    adjustment: n(adjAmount)
      ? { amount: n(adjAmount), currency: adjCurrency, sign: adjSign, reason: adjReason.trim() || null }
      : null,
  }
  const plan = planReceipt(draft)
  const problem = mixed
    ? `Those invoices are in ${Array.from(new Set(invoices.map(i => i.currency))).join(' and ')}. Record one payment per currency.`
    : receiptProblem(draft)

  async function save() {
    if (problem) { notify(problem, 'info'); return }
    setBusy(true)
    try {
      const res = await fetch('/api/customers/receipts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          invoiceIds: invoices.map(i => i.id),
          accountId, paymentDate: date,
          amountInr: n(amount),
          remittanceInr: n(remittance),
          bankCharges: n(charges),
          adjustmentAmount: n(adjAmount),
          adjustmentCurrency: adjCurrency,
          adjustmentSign: adjSign,
          adjustmentReason: adjReason.trim() || null,
          reference: reference.trim() || null,
          notes: notes.trim() || null,
        }),
      })
      const data = await res.json()
      if (!res.ok) { notify(data.error ?? 'Could not record that', 'error'); return }
      notify(`Receipt posted. ${data.note ?? ''}`.trim(), 'success')
      onSaved()
    } finally { setBusy(false) }
  }

  const fx = (v: number) => `${currency} ${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
      style={{ background: 'rgba(0,0,0,0.55)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col"
        style={{ background: 'var(--surface)', maxHeight: '90dvh' }}>

        <div className="px-5 py-4 border-b shrink-0" style={{ borderColor: 'var(--border)' }}>
          <h2 className="text-base font-semibold" style={{ color: 'var(--text)' }}>
            One payment, {invoices.length} invoice{invoices.length === 1 ? '' : 's'}
          </h2>
          <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
            One bank entry, with these numbers written on it: {invoices.map(i => i.invoice_number).join(', ')}
          </p>
        </div>

        <div className="px-5 py-4 space-y-3 overflow-y-auto">
          {/* What is owed, invoice by invoice, oldest first. */}
          <div className="rounded-xl p-3 space-y-1" style={{ background: 'var(--surface-2)' }}>
            {invoices.map(i => (
              <div key={i.id} className="flex justify-between text-[12.5px]">
                <span style={{ color: 'var(--text-muted)' }}>{i.invoice_number}</span>
                <span className="tabular-nums" style={{ color: 'var(--text)' }}>
                  {foreign ? fx(i.outstanding) : money(i.outstanding)}
                </span>
              </div>
            ))}
            <div className="flex justify-between text-[13px] font-bold pt-1"
              style={{ borderTop: '1px solid var(--border)', color: 'var(--text)' }}>
              <span>Owed</span>
              <span className="tabular-nums">{foreign ? fx(plan.owed) : money(plan.owed)}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {foreign ? (
              <>
                <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Rupees credited
                  <input value={remittance} onChange={e => setRemittance(e.target.value)} inputMode="decimal"
                    placeholder="4150000" className={iCls} style={iStyle} />
                  <span className="block mt-1 text-[10px] font-normal" style={{ color: 'var(--text-faint)' }}>
                    What the bank credited, before charges.
                  </span>
                </label>
                <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Bank charges (₹)
                  <input value={charges} onChange={e => setCharges(e.target.value)} inputMode="decimal"
                    placeholder="2000" className={iCls} style={iStyle} />
                </label>
              </>
            ) : (
              <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Amount received (₹)
                <input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal"
                  placeholder={String(plan.owed || '')} className={iCls} style={iStyle} />
              </label>
            )}
            <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Date
              <input type="date" value={date} onChange={e => setDate(e.target.value)} className={iCls} style={iStyle} />
            </label>
            <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Into which account
              <select value={accountId} onChange={e => setAccountId(e.target.value)} className={iCls} style={iStyle}>
                <option value="">— pick —</option>
                {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Reference
              <input value={reference} onChange={e => setReference(e.target.value)}
                placeholder="UTR / advice number" className={iCls} style={iStyle} />
            </label>
          </div>

          {foreign && (
            <div className="rounded-xl p-3 space-y-2" style={{ background: 'var(--surface-2)' }}>
              <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                Short payment or a charge the customer took
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <input value={adjAmount} onChange={e => setAdjAmount(e.target.value)} inputMode="decimal"
                  placeholder="0" className="px-3 py-2 rounded-lg border text-sm" style={iStyle} />
                <select value={adjCurrency} onChange={e => setAdjCurrency(e.target.value as AdjustmentCurrency)}
                  className="px-3 py-2 rounded-lg border text-sm" style={iStyle}>
                  <option value="fx">in {currency}</option>
                  <option value="inr">in ₹</option>
                </select>
                <select value={adjSign} onChange={e => setAdjSign(e.target.value as AdjustmentSign)}
                  className="px-3 py-2 rounded-lg border text-sm" style={iStyle}>
                  <option value="deduct">less</option>
                  <option value="add">more</option>
                </select>
                <input value={adjReason} onChange={e => setAdjReason(e.target.value)}
                  placeholder="why" className="px-3 py-2 rounded-lg border text-sm" style={iStyle} />
              </div>
              <p className="text-[10.5px]" style={{ color: 'var(--text-faint)' }}>
                In {currency} it changes what the customer settled. In rupees it changes the rupees.
              </p>
            </div>
          )}

          {/* The workings. A rate nobody can check is a rate nobody should
              put in a margin. */}
          {foreign && n(remittance) > 0 && (
            <div className="rounded-xl p-3 text-[12.5px] space-y-0.5"
              style={{ background: 'color-mix(in srgb, var(--brand) 7%, transparent)' }}>
              <div className="flex justify-between"><span style={{ color: 'var(--text-muted)' }}>Into the account</span>
                <b className="tabular-nums" style={{ color: 'var(--text)' }}>{money(plan.bankedInr)}</b></div>
              <div className="flex justify-between"><span style={{ color: 'var(--text-muted)' }}>Settles</span>
                <b className="tabular-nums" style={{ color: 'var(--text)' }}>{fx(plan.settles)}</b></div>
              <div className="flex justify-between pt-1" style={{ borderTop: '1px solid var(--border)' }}>
                <span style={{ color: 'var(--text-muted)' }}>Rate you got</span>
                <b className="tabular-nums" style={{ color: 'var(--text)' }}>
                  {plan.receipt?.realisedRate ? `₹${plan.receipt.realisedRate.toFixed(4)} per ${currency}` : '—'}
                </b>
              </div>
            </div>
          )}

          {/* What it will do to each invoice, before it does it. */}
          {plan.split.lines.length > 0 && (
            <div className="rounded-xl p-3 space-y-1" style={{ background: 'var(--surface-2)' }}>
              <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                What this settles
              </p>
              {plan.split.lines.map(l => (
                <div key={l.id} className="flex justify-between text-[12.5px]">
                  <span style={{ color: 'var(--text-muted)' }}>{l.number}</span>
                  <span style={{ color: l.clears ? 'var(--income)' : 'var(--text)' }}>
                    {l.clears ? 'paid in full' : `part-paid ${foreign ? fx(l.apply) : money(l.apply)}`}
                  </span>
                </div>
              ))}
              {overpaid(plan) && (
                <p className="text-[11.5px] pt-1" style={{ color: 'var(--expense)' }}>
                  {foreign ? fx(plan.split.leftover) : money(plan.split.leftover)} more than these invoices owe.
                  It will sit on the bank entry unapplied — untick nothing, or add the invoice it belongs to.
                </p>
              )}
            </div>
          )}

          <input value={notes} onChange={e => setNotes(e.target.value)}
            placeholder="Anything else worth writing on the entry" className={iCls} style={iStyle} />

          {problem && (
            <p className="text-[12px]" style={{ color: 'var(--expense)' }}>{problem}</p>
          )}
        </div>

        <div className="px-5 py-3 border-t flex justify-end gap-2 shrink-0" style={{ borderColor: 'var(--border)' }}>
          <button onClick={onClose} className="px-3.5 py-2 rounded-xl text-[13px] font-bold"
            style={{ background: 'var(--surface-2)', color: 'var(--text)' }}>Cancel</button>
          <button onClick={save} disabled={busy || !!problem}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl text-white text-[13px] font-bold disabled:opacity-50"
            style={{ background: 'var(--brand)' }}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Banknote className="w-4 h-4" />}
            Record and post
          </button>
        </div>
      </div>
    </div>
  )
}
