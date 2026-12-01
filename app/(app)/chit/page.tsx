import { createClient } from '@/lib/supabase/server'
import { resolveChitAccess } from '@/lib/chit/access'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { Coins, Users, Layers, ChevronRight, AlertTriangle } from 'lucide-react'
import { inr } from '@/lib/assets/valuation'
import { monthlyInstallment, numberOfMonths } from '@/lib/chit/auction'
import type { ChitGroup } from '@/lib/chit/types'
import { groupLedger, type CreditMoveRow, type AuctionRow as AuctionLike, type CollectionRow as CollectionLike } from '@/lib/chit/groupLedger'
import { standings, bookTotals, type MemberRow } from '@/lib/chit/leaderboards'
import ChitGroupList from '@/components/chit/ChitGroupList'
import ChitBoards from '@/components/chit/ChitBoards'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Chit funds — Vaultr' }

export default async function ChitDashboard() {
  const supabase = await createClient()
  const access = await resolveChitAccess()
  if (!access) redirect('/login')
  // Whose books: the owner, or the owner who granted this staff member access.
  const uid = access.ownerId

  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0]
  const today = now.toISOString().split('T')[0]

  const [
    { data: groups },
    { count: memberCount },
    { data: gm },
    { data: monthCollections },
    { data: allCollections },
    { data: todayCollections },
    { data: allAuctions },
    { data: creditMoves },
    { data: memberRows },
  ] = await Promise.all([
    supabase.from('chit_groups').select('*').eq('user_id', uid),
    supabase.from('chit_members').select('id', { count: 'exact', head: true }).eq('user_id', uid),
    supabase.from('chit_group_members').select('group_id, member_id').eq('user_id', uid),
    supabase.from('chit_collections').select('amount').eq('user_id', uid).gte('paid_date', monthStart),
    supabase.from('chit_collections').select('group_id, member_id, month_number, amount').eq('user_id', uid),
    supabase.from('chit_collections').select('amount').eq('user_id', uid).eq('paid_date', today),
    // Which months have actually RUN. A month only becomes owed once its auction
    // is conducted — so outstanding is measured against these, not the full plan.
    supabase.from('chit_auctions').select('group_id, month_number, dividend_per_member, auction_date, winner_member_id').eq('user_id', uid),
    supabase.from('chit_credit_moves')
      .select('member_id, from_group_id, to_group_id, to_month, amount').eq('user_id', uid),
    // The roster, for the rankings: who holds what, who brought whom in,
    // and since when.
    supabase.from('chit_members')
      .select('id, name, member_code, referred_by_member_id, created_at').eq('user_id', uid),
  ])

  const groupList = (groups ?? []) as ChitGroup[]
  const active = groupList.filter(g => g.status === 'active').length
  const completed = groupList.filter(g => g.status === 'completed').length

  const sum = (rows: { amount: number }[] | null) => (rows ?? []).reduce((s, r) => s + Number(r.amount), 0)
  const monthTotal = sum(monthCollections)
  const todayTotal = sum(todayCollections)

  // Outstanding, from the same ledger the collection screens and the statement
  // use. It used to ask "is there a row for this member and month" and charge
  // the full amount when there was not — which counts a member who overpaid
  // last month as owing the full figure this month. Three screens, one
  // calculation, so they cannot disagree about what the chit is owed.
  const membersByGroup: Record<string, string[]> = {}
  for (const row of (gm ?? []) as { group_id: string; member_id: string }[]) {
    (membersByGroup[row.group_id] ??= []).push(row.member_id)
  }

  let outstanding = 0
  for (const g of groupList) {
    if (g.status !== 'active') continue
    const gl = groupLedger({
      groupId: g.id,
      installment: monthlyInstallment({ chitValue: g.chit_value, members: g.members }),
      memberIds: membersByGroup[g.id] ?? [],
      auctions: ((allAuctions ?? []) as AuctionLike[]).filter(a => a.group_id === g.id),
      collections: ((allCollections ?? []) as CollectionLike[]).filter(c => c.group_id === g.id),
      creditMoves: (creditMoves ?? []) as CreditMoveRow[],
      asOf: today,
    })
    outstanding += gl.outstanding
  }
  outstanding = Math.round(outstanding * 100) / 100

  // Kept for the group list rows below (members tagged per group).
  const memberCountByGroup: Record<string, number> = {}
  for (const [gid, ids] of Object.entries(membersByGroup)) memberCountByGroup[gid] = ids.length

  // ── Who matters ───────────────────────────────────────────────────────────
  //
  // Counted over the groups that are RUNNING: a member whose only chit was
  // cancelled has nothing riding on you, and ranking them above somebody
  // with two live seats would be the wrong call to make.
  const people = standings({
    members: (memberRows ?? []) as MemberRow[],
    seats: (gm ?? []) as { group_id: string; member_id: string }[],
    groups: groupList.map(g => ({ id: g.id, chit_value: g.chit_value, members: g.members, status: g.status })),
    payments: (allCollections ?? []) as { member_id: string; amount: number }[],
    wins: (allAuctions ?? []) as { group_id: string; winner_member_id?: string | null }[],
    activeOnly: true,
  })
  const totals = bookTotals(people)

  const groupRows = groupList.map(g => ({
    id: g.id,
    name: g.name,
    chit_value: g.chit_value,
    members: g.members,
    seated: memberCountByGroup[g.id] ?? 0,
    status: g.status,
  }))

  const card = { border: '1px solid var(--border)', background: 'var(--surface)' }

  return (
    <div className="w-full px-4 md:px-8 py-6 space-y-5">
      <div className="flex items-center gap-2">
        <Coins className="w-6 h-6" style={{ color: 'var(--brand)' }} />
        <h1 className="text-xl md:text-2xl font-extrabold tracking-tight" style={{ color: 'var(--text)' }}>Chit funds</h1>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Tile label="Collected today" value={inr(todayTotal)} />
        <Tile label="This month" value={inr(monthTotal)} />
        <Tile label="Outstanding" value={inr(outstanding)} tone="expense" />
        <Tile label="Active groups" value={`${active}${completed ? ` · ${completed} done` : ''}`} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <Link href="/chit/groups" className="rounded-2xl p-5 flex items-center justify-between" style={card}>
          <div className="flex items-center gap-3">
            <Layers className="w-5 h-5" style={{ color: 'var(--brand)' }} />
            <div>
              <p className="text-sm font-extrabold" style={{ color: 'var(--text)' }}>Groups</p>
              <p className="text-xs" style={{ color: 'var(--text-faint)' }}>
                {active} running{completed ? ` · ${completed} finished` : ''}
              </p>
            </div>
          </div>
          <ChevronRight className="w-4 h-4" style={{ color: 'var(--text-faint)' }} />
        </Link>
        <Link href="/chit/members" className="rounded-2xl p-5 flex items-center justify-between" style={card}>
          <div className="flex items-center gap-3">
            <Users className="w-5 h-5" style={{ color: 'var(--brand)' }} />
            <div>
              <p className="text-sm font-extrabold" style={{ color: 'var(--text)' }}>Members</p>
              <p className="text-xs" style={{ color: 'var(--text-faint)' }}>{memberCount ?? 0} on the roster</p>
            </div>
          </div>
          <ChevronRight className="w-4 h-4" style={{ color: 'var(--text-faint)' }} />
        </Link>
      </div>

      {groupList.length > 0 && <ChitGroupList rows={groupRows} />}

      {/* Who matters. Collections today say how the month is going; these
          say who to ring before the next group opens. */}
      {people.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-3 flex-wrap">
            <p className="text-[11px] font-extrabold tracking-wide" style={{ color: 'var(--text-muted)' }}>WHO MATTERS</p>
            <p className="text-[11.5px]" style={{ color: 'var(--text-faint)' }}>
              {totals.members} members holding {totals.seats} seat{totals.seats === 1 ? '' : 's'} ·{' '}
              {inr(totals.committed)} committed · {inr(totals.paid)} paid in ·{' '}
              {totals.referredIn} {totals.referredIn === 1 ? 'member has' : 'members have'} brought somebody in
            </p>
          </div>
          <ChitBoards rows={people} today={today} />
        </div>
      )}

      {groupList.length === 0 && (
        <div className="rounded-2xl p-6 text-center" style={card}>
          <AlertTriangle className="w-5 h-5 mx-auto mb-2" style={{ color: 'var(--text-faint)' }} />
          <p className="text-sm font-semibold" style={{ color: 'var(--text)' }}>No chit groups yet</p>
          <p className="text-xs mt-1" style={{ color: 'var(--text-faint)' }}>Add members, then create a group to get started.</p>
          <Link href="/chit/groups" className="inline-block mt-3 text-white text-sm font-bold px-4 py-2 rounded-xl" style={{ background: 'var(--brand)' }}>Create a group</Link>
        </div>
      )}
    </div>
  )
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: 'expense' }) {
  return (
    <div className="rounded-2xl px-4 py-3" style={{ border: '1px solid var(--border)', background: 'var(--surface)' }}>
      <p className="text-[10px] font-bold uppercase tracking-wide" style={{ color: 'var(--text-faint)' }}>{label}</p>
      <p className="text-lg font-extrabold mt-0.5" style={{ color: tone === 'expense' ? 'var(--expense)' : 'var(--text)' }}>{value}</p>
    </div>
  )
}
