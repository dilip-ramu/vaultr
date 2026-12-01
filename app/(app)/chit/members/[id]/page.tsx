import { createClient } from '@/lib/supabase/server'
import { resolveChitAccess } from '@/lib/chit/access'
import { redirect, notFound } from 'next/navigation'
import ChitMemberDetail from '@/components/chit/ChitMemberDetail'
import { summariseMember } from '@/lib/chit/memberSummary'
import type { ChitMember } from '@/lib/chit/types'
import { paymentSpeeds, speedLines } from '@/lib/chit/paymentSpeed'

export const dynamic = 'force-dynamic'

type Props = { params: Promise<{ id: string }> }

export async function generateMetadata({ params }: Props) {
  const { id } = await params
  const supabase = await createClient()
  const { data } = await supabase.from('chit_members').select('name').eq('id', id).maybeSingle()
  return { title: `${(data as { name?: string } | null)?.name ?? 'Member'} — Chit` }
}

export default async function ChitMemberPage({ params }: Props) {
  const { id } = await params
  const supabase = await createClient()
  const access = await resolveChitAccess()
  if (!access) redirect('/login')
  // Whose books: the owner, or the owner who granted this staff member access.
  const uid = access.ownerId

  const { data: member } = await supabase.from('chit_members')
    .select('*').eq('id', id).eq('user_id', uid).maybeSingle()
  if (!member) notFound()

  // Everything the member's position is computed from. Fetched in one round so
  // the page cannot show a half-updated picture.
  const [
    { data: memberships }, { data: groups }, { data: dues },
    { data: payments }, { data: auctions }, { data: referrer }, { data: referred },
  ] = await Promise.all([
    supabase.from('chit_group_members').select('group_id, member_id, slot_number')
      .eq('user_id', uid).eq('member_id', id),
    supabase.from('chit_groups').select('id, name, chit_value, members, status, start_date')
      .eq('user_id', uid),
    supabase.from('chit_receivables').select('group_id, member_id, month_number, amount, due_date, status')
      .eq('user_id', uid).eq('member_id', id),
    supabase.from('chit_collections').select('id, group_id, member_id, month_number, amount, paid_date, stats_days')
      .eq('user_id', uid).eq('member_id', id),
    supabase.from('chit_auctions')
      .select('group_id, month_number, winner_member_id, bid_amount, net_payout, dividend_per_member, paid_at, auction_date')
      .eq('user_id', uid),
    (member as ChitMember).referred_by_member_id
      ? supabase.from('chit_members').select('id, name, member_code')
          .eq('id', (member as ChitMember).referred_by_member_id as string).eq('user_id', uid).maybeSingle()
      : Promise.resolve({ data: null }),
    // Who this member introduced. The reverse of the link, which is the
    // direction people actually ask about.
    supabase.from('chit_members').select('id, name, member_code')
      .eq('user_id', uid).eq('referred_by_member_id', id).order('name'),
  ])

  // Auctions are fetched for every group, then narrowed to this member's, so a
  // member in three chits does not trigger three round trips.
  const myGroupIds = new Set((memberships ?? []).map((m: { group_id: string }) => m.group_id))
  const summary = summariseMember({
    memberId: id,
    memberships: (memberships ?? []) as never,
    groups: (groups ?? []).filter((g: { id: string }) => myGroupIds.has(g.id)) as never,
    dues: (dues ?? []) as never,
    payments: (payments ?? []) as never,
    auctions: (auctions ?? []).filter((a: { group_id: string }) => myGroupIds.has(a.group_id)) as never,
  })

  // How long they take to pay, and the months behind the figure. The first
  // thing anybody does on seeing one number is ask which months.
  const speedCollections = (payments ?? []) as {
    id: string; member_id: string; group_id: string; month_number: number
    paid_date: string | null; stats_days: number | null
  }[]
  const speedAuctions = (auctions ?? []) as { group_id: string; month_number: number; auction_date: string | null }[]
  // Months still owed keep counting: today they stand at so many days, and
  // tomorrow at one more.
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  const openDues = ((dues ?? []) as { member_id: string; group_id: string; month_number: number; status: string }[])
    .filter(d => d.status !== 'PAID')
    .map(d => ({ member_id: d.member_id, group_id: d.group_id, month_number: d.month_number }))

  // Their seats: every auctioned month of a group they sit in is owed until
  // it is paid, whether or not a receivables row was ever written.
  const mySeats = ((memberships ?? []) as { group_id: string; member_id: string }[])
    .map(m => ({ member_id: m.member_id, group_id: m.group_id }))

  const speed = paymentSpeeds({
    collections: speedCollections, auctions: speedAuctions, openDues, seats: mySeats, today,
  }).get(id)
  const lines = speedLines({
    memberId: id, collections: speedCollections, auctions: speedAuctions, openDues, seats: mySeats, today,
  })
  const groupNames = Object.fromEntries(
    ((groups ?? []) as { id: string; name: string }[]).map(g => [g.id, g.name]))

  return (
    <ChitMemberDetail
      speed={speed}
      speedLines={lines}
      groupNames={groupNames}
      member={member as ChitMember}
      summary={summary}
      referrer={(referrer as { id: string; name: string; member_code: string | null } | null) ?? null}
      referred={(referred ?? []) as { id: string; name: string; member_code: string | null }[]}
    />
  )
}
