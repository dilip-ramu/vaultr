'use client'

/**
 * A copy of everything, on your own computer.
 *
 * Supabase's free tier keeps no backups. Everything this business knows —
 * what each customer owes, what every chit member has paid, who won which
 * auction — is in one database with no second copy. One press makes the
 * second copy.
 *
 * It is a RECORD, not a restore: one JSON file per table, rows exactly as
 * the database holds them. Putting them back is a deliberate act by a
 * person, which is right. An automatic restore is how a bad day becomes a
 * worse one.
 */

import { useState } from 'react'
import { Download, Loader2, ShieldAlert } from 'lucide-react'
import { notify } from '@/components/shared/Toast'

export default function BackupCard() {
  const [busy, setBusy] = useState(false)
  const [last, setLast] = useState<string | null>(null)

  async function download() {
    setBusy(true)
    try {
      const res = await fetch('/api/backup')
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        notify(j.error ?? 'Could not build the backup', 'error')
        return
      }
      // The summary rides in a header, so a failed table is visible without
      // opening the zip.
      const summary = res.headers.get('X-Backup-Summary')
      const blob = await res.blob()
      const name = (res.headers.get('Content-Disposition') ?? '')
        .match(/filename="([^"]+)"/)?.[1] ?? 'inex-backup.zip'

      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.click()
      URL.revokeObjectURL(url)

      setLast(summary)
      notify(summary ?? 'Backup downloaded', summary?.includes('COULD NOT') ? 'error' : 'success')
    } finally { setBusy(false) }
  }

  const card = { border: '1px solid var(--border)', background: 'var(--surface)' }

  return (
    <div className="rounded-2xl p-5" style={card}>
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[15px] font-extrabold flex items-center gap-2" style={{ color: 'var(--text)' }}>
            <ShieldAlert className="w-4 h-4" style={{ color: 'var(--brand)' }} /> Full backup
          </p>
          <p className="text-[12.5px] mt-1" style={{ color: 'var(--text-muted)' }}>
            Every table, as a zip of JSON files, onto this computer. On the free
            database plan nothing else is keeping a copy — do this weekly, and
            keep the last few somewhere that is not this laptop.
          </p>
        </div>
        <button onClick={download} disabled={busy}
          className="shrink-0 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-white text-sm font-bold disabled:opacity-60"
          style={{ background: 'var(--brand)' }}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          {busy ? 'Building…' : 'Download a backup'}
        </button>
      </div>

      {last && (
        <p className="text-[12px] mt-3 pt-3" style={{ borderTop: '1px solid var(--border)', color: last.includes('COULD NOT') ? 'var(--expense)' : 'var(--text-muted)' }}>
          {last}
        </p>
      )}
    </div>
  )
}
