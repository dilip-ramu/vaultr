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
  const [{ data }, { data: collections }, { data: auctions }] = await Promise.all([
    supabase.from('chit_members').select('*').eq('user_id', uid).order('name'),
    supabase.from('chit_collections')
      .select('member_id, group_id, month_number, paid_date').eq('user_id', uid),
    supabase.from('chit_auctions')
      .select('group_id, month_number, auction_date').eq('user_id', uid),
  ])

  const speeds = paymentSpeeds({
    collections: (collections ?? []) as { member_id: string; group_id: string; month_number: number; paid_date: string | null }[],
    auctions: (auctions ?? []) as { group_id: string; month_number: number; auction_date: string | null }[],
  })

  return (
    <ChitMembersClient
      initialMembers={(data ?? []) as ChitMember[]}
      speeds={Object.fromEntries(speeds) as Record<string, Speed>}
    />
  )
}
