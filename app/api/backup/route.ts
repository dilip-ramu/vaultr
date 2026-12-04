// A copy of everything, in one file.
//
// WHY THIS EXISTS
//
// The free Supabase tier keeps no backups. Everything this business knows -
// what each customer owes, what every chit member has paid, who won which
// auction, every transaction - lives in one database with no second copy.
// This makes the second copy, on demand, into a file on your own computer.
//
// WHAT IT IS NOT
//
// It is not a restore. It is a readable record: one JSON file per table,
// exactly as the rows are. Putting them back needs a person and a decision
// about what to overwrite, which is right - an automatic restore is how you
// turn a bad day into a worse one.
//
// It streams nothing clever and holds the whole zip in memory. At this size
// (a few thousand rows) that is fine, and simple beats clever in the code
// you only run when something has gone wrong.

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { USER_TABLES, SHARED_TABLES, backupWords, backupName, type TableResult } from '@/lib/backup/tables'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Everything in a table, in pages, because a select has a row ceiling. */
async function readAll(
  sb: ReturnType<typeof createAdminClient>, table: string, userId: string | null,
): Promise<{ rows: Record<string, unknown>[]; error?: string }> {
  const rows: Record<string, unknown>[] = []
  const PAGE = 1000
  for (let from = 0; ; from += PAGE) {
    let q = sb.from(table).select('*').range(from, from + PAGE - 1)
    if (userId) q = q.eq('user_id', userId)
    const { data, error } = await q
    if (error) return { rows, error: error.message }
    rows.push(...((data ?? []) as Record<string, unknown>[]))
    if (!data || data.length < PAGE) break
  }
  return { rows }
}

export async function GET() {
  // Signed in as yourself; the service-role client then reads past RLS so a
  // table with an awkward policy cannot leave a silent hole in the backup.
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const sb = createAdminClient()
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const results: TableResult[] = []

  for (const table of USER_TABLES) {
    const { rows, error } = await readAll(sb, table, user.id)
    results.push({ table, rows: rows.length, error })
    // A table that failed still gets a file, saying so. An absent file
    // reads as "nothing to save", which is a different thing entirely.
    zip.file(`${table}.json`, JSON.stringify(error ? { error } : rows, null, 1))
  }
  for (const table of SHARED_TABLES) {
    const { rows, error } = await readAll(sb, table, null)
    results.push({ table, rows: rows.length, error })
    zip.file(`${table}.json`, JSON.stringify(error ? { error } : rows, null, 1))
  }

  const taken = new Date()
  zip.file('README.txt', [
    `Inex backup — ${taken.toISOString()}`,
    '',
    backupWords(results),
    '',
    'One JSON file per table, rows exactly as the database holds them.',
    'This is a RECORD, not a restore. Putting it back is a deliberate act.',
    '',
    ...results.map(r => `${r.rows.toString().padStart(7)}  ${r.table}${r.error ? `  !! ${r.error}` : ''}`),
  ].join('\n'))

  const blob = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })

  return new NextResponse(blob as unknown as BodyInit, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${backupName(taken)}"`,
      // Said in a header so a script that fetches this can check without
      // opening the zip.
      'X-Backup-Summary': backupWords(results),
    },
  })
}
