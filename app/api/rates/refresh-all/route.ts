import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { refreshEveryRate } from '@/lib/rates/refreshSources'

/**
 * ONE refresh for every price in the app. Whichever "fetch" button you press,
 * this is what runs — because three buttons that each refresh a third of your
 * portfolio is three chances to look at a stale number and think it's current.
 *
 * The work itself is lib/rates/refreshSources.ts, shared with the morning cron:
 * a price feed should not need a signed-in browser to run, and the button and
 * the nightly job must not be able to drift apart.
 */

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  return NextResponse.json(await refreshEveryRate(supabase, user.id))
}
