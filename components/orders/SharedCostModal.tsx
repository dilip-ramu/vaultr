'use client'

/**
 * One cost, several orders.
 *
 * A freight bill covers three shipments. Entered three times it means
 * inventing three numbers that add up to the bill, and by hand they never
 * quite do. This enters it once and divides it equally — the shares shown
 * before it is saved, adding back to the bill to the paisa.
 *
 * It becomes a normal cost line on each order, so every order's P/L reads
 * it the way it reads any other cost.
 */

import { useEffect, useState } from 'react'
import { Loader2, Scissors } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { notify } from '@/components/shared/Toast'
import { money } from '@/lib/documents/money'
import { splitEqually, shareTotal, sharedCostProblem, type CostOrder } from '@/lib/orders/sharedCost'

const iStyle = { background: 'var(--surface-2)', borderColor: 'var(--border)', color: 'var(--text)' }
const iCls = 'w-full px-3 py-2 rounded-lg border text-sm mt-1'

export default function SharedCostModal({
  orders, onClose, onSaved,
}: {
  orders: CostOrder[]
  onClose: () => void
  onSaved: () => void
}) {
  const [accounts, setAccounts] = useState<{ id: string; name: string }[]>([])
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [sign, setSign] = useState<'-1' | '1'>('-1')
  const [accountId, setAccountId] = useState('')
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
      if (alive) setAccounts((data ?? []) as { id: string; name: string }[])
    })()
    return () => { alive = false }
  }, [])

  const draft = { name, amount: parseFloat(amount) || 0, date, orders, accountId: accountId || null }
  const problem = sharedCostProblem(draft)
  const shares = splitEqually(draft.amount, orders)

  async function save() {
    if (problem) { notify(problem, 'info'); return }
    setBusy(true)
    try {
      const res = await fetch('/api/orders/shared-costs', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderIds: orders.map(o => o.id),
          name: name.trim(), amount: draft.amount, date, sign: Number(sign),
          accountId: accountId || null,
          reference: reference.trim() || null,
          notes: notes.trim() || null,
        }),
      })
      const data = await res.json()
      if (!res.ok) { notify(data.error ?? 'Could not save that', 'error'); return }
      notify(data.note ?? 'Split.', 'success')
      onSaved()
    } finally { setBusy(false) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4"
      style={{ background: 'rgba(0,0,0,0.55)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col"
        style={{ background: 'var(--surface)', maxHeight: '90dvh' }}>

        <div className="px-5 py-4 border-b shrink-0" style={{ borderColor: 'var(--border)' }}>
          <h2 className="text-base font-semibold" style={{ color: 'var(--text)' }}>
            One cost, {orders.length} order{orders.length === 1 ? '' : 's'}
          </h2>
          <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Divided equally and written on each one: {orders.map(o => o.number).join(', ')}
          </p>
        </div>

        <div className="px-5 py-4 space-y-3 overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-[11px] font-semibold sm:col-span-2" style={{ color: 'var(--text-muted)' }}>What is it
              <input value={name} onChange={e => setName(e.target.value)}
                placeholder="Freight to Hamburg · March clearing" className={iCls} style={iStyle} />
            </label>
            <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Amount (₹)
              <input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal"
                placeholder="90000" className={iCls} style={iStyle} />
            </label>
            <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Date
              <input type="date" value={date} onChange={e => setDate(e.target.value)} className={iCls} style={iStyle} />
            </label>
            <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Cost or credit
              <select value={sign} onChange={e => setSign(e.target.value as '-1' | '1')} className={iCls} style={iStyle}>
                <option value="-1">A cost — it comes off the profit</option>
                <option value="1">A credit — a rebate, a refund</option>
              </select>
            </label>
            <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Paid from
              <select value={accountId} onChange={e => setAccountId(e.target.value)} className={iCls} style={iStyle}>
                <option value="">— not paid yet, no bank entry —</option>
                {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <span className="block mt-1 text-[10px] font-normal" style={{ color: 'var(--text-faint)' }}>
                Pick an account only if the money has gone. One entry, not one per order.
              </span>
            </label>
            <label className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>Reference
              <input value={reference} onChange={e => setReference(e.target.value)}
                placeholder="Bill number" className={iCls} style={iStyle} />
            </label>
          </div>

          {/* The split, before it happens. A division that does not add up
              is the whole reason this screen exists. */}
          {draft.amount > 0 && (
            <div className="rounded-xl p-3 space-y-1" style={{ background: 'var(--surface-2)' }}>
              <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                What each order takes
              </p>
              {shares.map(s => (
                <div key={s.orderId} className="flex justify-between text-[12.5px]">
                  <span style={{ color: 'var(--text-muted)' }}>{s.number}</span>
                  <span className="tabular-nums" style={{ color: 'var(--text)' }}>{money(s.share)}</span>
                </div>
              ))}
              <div className="flex justify-between text-[13px] font-bold pt-1"
                style={{ borderTop: '1px solid var(--border)', color: 'var(--text)' }}>
                <span>Adds back to</span>
                <span className="tabular-nums">{money(shareTotal(shares))}</span>
              </div>
            </div>
          )}

          <input value={notes} onChange={e => setNotes(e.target.value)}
            placeholder="Anything worth writing on it" className={iCls} style={iStyle} />

          {problem && <p className="text-[12px]" style={{ color: 'var(--expense)' }}>{problem}</p>}
        </div>

        <div className="px-5 py-3 border-t flex justify-end gap-2 shrink-0" style={{ borderColor: 'var(--border)' }}>
          <button onClick={onClose} className="px-3.5 py-2 rounded-xl text-[13px] font-bold"
            style={{ background: 'var(--surface-2)', color: 'var(--text)' }}>Cancel</button>
          <button onClick={save} disabled={busy || !!problem}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl text-white text-[13px] font-bold disabled:opacity-50"
            style={{ background: 'var(--brand)' }}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Scissors className="w-4 h-4" />}
            Split it
          </button>
        </div>
      </div>
    </div>
  )
}
