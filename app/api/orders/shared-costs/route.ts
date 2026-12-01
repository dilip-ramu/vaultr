// One cost, several orders.
//
// POST   divides it equally and writes a normal cost line on each order, so
//        every order's P/L reads it the way it reads any other cost. One
//        bank entry if an account is given, none if the bill is not paid yet.
// DELETE takes the lines off again, and the entry with them.
//
// The division is in lib/orders/sharedCost.ts and adds up to the paisa.

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { splitEqually, sharedCostProblem, sharedCostWords, type CostOrder } from '@/lib/orders/sharedCost'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }) }

  const orderIds = Array.isArray(body.orderIds) ? body.orderIds.map(String) : []
  const name = String(body.name ?? '').trim()
  const amount = Number(body.amount) || 0
  const date = String(body.date ?? '')
  const accountId = (body.accountId as string | null) || null
  const reference = (body.reference as string | null) || null
  const notes = (body.notes as string | null) || null
  // A rebate or a credit note shared across orders is the same shape with
  // the sign turned round.
  const sign = Number(body.sign) === 1 ? 1 : -1

  const { data: rows } = await supabase.from('orders')
    .select('id, number').eq('user_id', user.id).in('id', orderIds)
  const found = (rows ?? []) as { id: string; number: string }[]
  if (found.length !== orderIds.length) {
    return NextResponse.json({ error: 'One of those orders is no longer there.' }, { status: 404 })
  }

  // Divided in the order they were ticked, so the odd paisa lands somewhere
  // predictable rather than wherever the database felt like returning them.
  const orders: CostOrder[] = orderIds
    .map(id => found.find(f => f.id === id))
    .filter((o): o is { id: string; number: string } => !!o)
    .map(o => ({ id: o.id, number: o.number }))

  const draft = { name, amount, date, orders, accountId }
  const bad = sharedCostProblem(draft)
  if (bad) return NextResponse.json({ error: bad }, { status: 400 })

  if (accountId) {
    const { data: account } = await supabase.from('accounts')
      .select('id').eq('id', accountId).eq('user_id', user.id).maybeSingle()
    if (!account) return NextResponse.json({ error: 'That account does not exist' }, { status: 400 })
  }

  const shares = splitEqually(amount, orders)

  // ── The money, once, and only if it has actually gone ────────────────
  let transactionId: string | null = null
  if (accountId) {
    const { data: txn, error: txnErr } = await supabase.from('transactions')
      .insert({
        user_id: user.id,
        account_id: accountId,
        type: sign === 1 ? 'income' : 'expense',
        amount: Math.abs(amount),
        date,
        name,
        notes: [
          `Split across ${orders.length} orders: ${orders.map(o => o.number).join(', ')}`,
          reference ? `Ref ${reference}` : null,
          notes,
        ].filter(Boolean).join(' · '),
      })
      .select('id').single()
    if (txnErr || !txn) {
      return NextResponse.json({ error: `Could not post it: ${txnErr?.message ?? 'unknown error'}` }, { status: 500 })
    }
    transactionId = txn.id
  }

  const { data: shared, error: shErr } = await supabase.from('shared_costs')
    .insert({
      user_id: user.id, name, amount, cost_date: date,
      account_id: accountId, transaction_id: transactionId, reference, notes,
    })
    .select('id').single()

  if (shErr || !shared) {
    if (transactionId) await supabase.from('transactions').delete().eq('id', transactionId).eq('user_id', user.id)
    return NextResponse.json({ error: `Could not save it: ${shErr?.message ?? 'unknown error'}` }, { status: 500 })
  }

  // ── A normal cost line on each order ─────────────────────────────────
  const lines: Record<string, unknown>[] = []
  for (const s of shares) {
    // After whatever is already on that order, so the P/L reads in the
    // order things were added.
    const { data: last } = await supabase.from('order_costs')
      .select('line_number').eq('order_id', s.orderId).eq('user_id', user.id)
      .order('line_number', { ascending: false }).limit(1).maybeSingle()
    const lineNumber = (Number(last?.line_number) || 0) + 1

    const { data: cost } = await supabase.from('order_costs')
      .insert({
        order_id: s.orderId, user_id: user.id,
        line_number: lineNumber,
        // Named with the split written in, so nobody opens one order and
        // wonders why the freight looks a third of what the bill said.
        name: `${name} (1/${shares.length} shared)`,
        sign, basis: 'flat',
        planned: Math.abs(s.share),
        actual: Math.abs(s.share),
      })
      .select('id').single()

    lines.push({
      user_id: user.id,
      shared_cost_id: shared.id,
      order_id: s.orderId,
      order_cost_id: cost?.id ?? null,
      share: s.share,
    })
  }

  if (lines.length > 0) await supabase.from('shared_cost_lines').insert(lines)

  return NextResponse.json({
    sharedCost: { id: shared.id, transactionId },
    note: sharedCostWords(draft),
    orders: shares.length,
  })
}

/** DELETE ?id= — take the lines off the orders and the entry off the bank. */
export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id')
  if (!id) return NextResponse.json({ error: 'Which cost?' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: shared } = await supabase.from('shared_costs')
    .select('id, transaction_id').eq('id', id).eq('user_id', user.id).maybeSingle()
  if (!shared) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const { data: lines } = await supabase.from('shared_cost_lines')
    .select('order_cost_id').eq('shared_cost_id', id).eq('user_id', user.id)

  const costIds = ((lines ?? []) as { order_cost_id: string | null }[])
    .map(l => l.order_cost_id).filter((v): v is string => !!v)
  if (costIds.length > 0) {
    await supabase.from('order_costs').delete().in('id', costIds).eq('user_id', user.id)
  }
  if (shared.transaction_id) {
    await supabase.from('transactions').delete().eq('id', shared.transaction_id).eq('user_id', user.id)
  }
  await supabase.from('shared_costs').delete().eq('id', id).eq('user_id', user.id)

  return NextResponse.json({ ok: true, removed: costIds.length })
}
