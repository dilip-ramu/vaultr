import { createClient } from '@/lib/supabase/server'
import { resolveChitAccess } from '@/lib/chit/access'
import { redirect } from 'next/navigation'
import ChitMembersClient from '@/components/chit/ChitMembersClient'
import type { ChitMember } from '@/lib/chit/types'
import { paymentSpeeds, type Speed } from '@/lib/chit/paymentSpeed'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Chit members — Vaultr' }

export default async function ChitMembersPage() {
  const supabase = await createClient()
  const access = await resolveChitAccess()
  if (!access) redirect('/login')
  const uid = access.ownerId

  // How long each member takes to pay, from the auction of a month to the
  // day it was cleared, across every seat in every group. The books already
  // know; nobody was being told.
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

  const [{ data }, { data: collections }, { data: auctions }, { data: openDues }, { data: seats }] = await Promise.all([
    supabase.from('chit_members').select('*').eq('user_id', uid).order('name'),
    // stats_days comes too: a month marked as paid on the day has to read
    // that way HERE as well, or the list and the member's own page disagree
    // about the same member.
    supabase.from('chit_collections')
      .select('member_id, group_id, month_number, paid_date, stats_days').eq('user_id', uid),
    supabase.from('chit_auctions')
      .select('group_id, month_number, auction_date').eq('user_id', uid),
    // Months still owed. The clock on them is still running, so they count
    // as the days they have run so far — not as nothing until the day the
    // member finally pays.
    supabase.from('chit_receivables')
      .select('member_id, group_id, month_number').eq('user_id', uid).neq('status', 'PAID'),
    // Seats, which is the surer source of what is owed: every month a group
    // has auctioned is owed by whoever sits in it, whether or not anybody
    // wrote a receivables row.
    supabase.from('chit_group_members')
      .select('member_id, group_id').eq('user_id', uid),
  ])

  const speeds = paymentSpeeds({
    collections: (collections ?? []) as { member_id: string; group_id: string; month_number: number; paid_date: string | null; stats_days: number | null }[],
    auctions: (auctions ?? []) as { group_id: string; month_number: number; auction_date: string | null }[],
    openDues: (openDues ?? []) as { member_id: string; group_id: string; month_number: number }[],
    seats: (seats ?? []) as { member_id: string; group_id: string }[],
    today,
  })

  return (
    <ChitMembersClient
      initialMembers={(data ?? []) as ChitMember[]}
      speeds={Object.fromEntries(speeds) as Record<string, Speed>}
    />
  )
}
