// The morning run.
//
// Four things that are all stale by breakfast and all fetched from somewhere
// else:
//
//   supplier invoices sitting in the mailbox
//   the rupee against every currency you hold
//   the price of every share you hold
//   gold, silver and platinum
//
// Each was a button somebody had to remember to press. A price nobody
// refreshed is worse than no price: it looks current.
//
// ── WHAT IT WILL NOT DO ────────────────────────────────────────────────────
//
// It does not stop at the first failure. The mailbox being down must not cost
// you the day's gold rate, and a share that cannot be priced must not stop
// the rest of the portfolio. Every source reports on its own, and the
// response says exactly what worked.
//
// It does not touch bank alerts: /api/cron/fetch-bank-alerts already does
// those, on its own schedule.

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { refreshEveryRate, refreshWords } from '@/lib/rates/refreshSources'
import { checkMailbox } from '@/lib/email/imap'

export const dynamic = 'force-dynamic'
// Mailboxes are slow and share prices are fetched one at a time. The default
// ten seconds is nowhere near enough.
export const maxDuration = 60

function adminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  )
}

/** Supplier documents waiting in the mailbox, for one account. */
async function fetchSupplierMail(
  sb: ReturnType<typeof adminClient>, userId: string,
): Promise<string> {
  const { data: integration } = await sb.from('email_integrations')
    .select('*').eq('user_id', userId).eq('is_active', true).maybeSingle()
  if (!integration) return 'no mailbox connected'

  const { data: senders } = await sb.from('monitored_senders')
    .select('email').eq('user_id', userId).eq('is_active', true).eq('is_document', true)

  const monitoredEmails = (senders ?? []).map(s => String(s.email))
  if (monitoredEmails.length === 0) return 'no supplier senders set up'

  try {
    const result = await checkMailbox({
      userId,
      integrationId: integration.id,
      emailAddress: integration.email_address,
      encryptedPassword: integration.encrypted_password,
      encryptionIv: integration.encryption_iv,
      monitoredEmails,
      supabase: sb,
    })
    return `${result.added} new, ${result.duplicates} already had, ${result.checked} looked at${
      result.errors.length ? ` · ${result.errors.length} error(s)` : ''}`
  } catch (e) {
    return `failed: ${e instanceof Error ? e.message : 'unknown error'}`
  } finally {
    // Stamped whatever happened, so the Email screen never claims a check
    // that did not happen.
    await sb.from('email_integrations')
      .update({ last_checked_at: new Date().toISOString() })
      .eq('id', integration.id).eq('user_id', userId)
  }
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET

  // Two ways in: the header Vercel's own cron sends, and a key in the address
  // for an outside scheduler, where the header is the part people get wrong.
  const auth = req.headers.get('authorization')
  const key = req.nextUrl.searchParams.get('key')
  if (!secret || (auth !== `Bearer ${secret}` && key !== secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const sb = adminClient()

  // Whose prices and whose mailbox? Everyone who has something to refresh.
  // Three small reads beat one assumption about there being a single owner.
  const [{ data: mail }, { data: currencies }, { data: stocks }] = await Promise.all([
    sb.from('email_integrations').select('user_id').eq('is_active', true),
    sb.from('currency_rates').select('user_id'),
    sb.from('assets').select('user_id').eq('valuation_type', 'stock').eq('status', 'held'),
  ])

  const users = [...new Set([
    ...((mail ?? []) as { user_id: string }[]).map(r => r.user_id),
    ...((currencies ?? []) as { user_id: string }[]).map(r => r.user_id),
    ...((stocks ?? []) as { user_id: string }[]).map(r => r.user_id),
  ].filter(Boolean))]

  const report: Record<string, { rates: string; mail: string; allOk: boolean }> = {}

  for (const userId of users) {
    // Mail and prices in parallel: one is an IMAP conversation and the other
    // is three web calls, and neither should wait for the other.
    const [rates, mailNote] = await Promise.all([
      refreshEveryRate(sb, userId).catch(e => ({
        metals: { ok: false, updated: 0, reason: String(e) },
        currencies: { ok: false, updated: 0 },
        stocks: { ok: false, updated: 0 },
        allOk: false,
      })),
      fetchSupplierMail(sb, userId).catch(e =>
        `failed: ${e instanceof Error ? e.message : 'unknown error'}`),
    ])

    report[userId] = {
      rates: refreshWords(rates),
      mail: mailNote,
      allOk: rates.allOk,
    }
  }

  return NextResponse.json({ ok: true, users: users.length, report })
}
