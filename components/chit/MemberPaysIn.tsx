'use client'

/**
 * How long this member takes to pay, with the workings shown.
 *
 * The members list gives one number. The first thing anybody does on seeing
 * "32 days" is ask which months — so here they are: the auction, the day it
 * was cleared, and the gap, slowest first.
 *
 * And the row that should not count against them can be told so. An
 * operator who takes a seat himself to fill a group has not paid late; he
 * has moved his own money whenever it suited him. One press marks that
 * month as paid on the day, and the dates it really had stay on screen
 * beside it so nothing is hidden.
 */

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { CalendarClock, Check, Undo2 } from 'lucide-react'
import { notify } from '@/components/shared/Toast'
import { speedWords, speedDetail, speedTone, lineWords, type Speed, type SpeedLine } from '@/lib/chit/paymentSpeed'

export default function MemberPaysIn({
  speed, lines, groupNames,
}: {
  speed: Speed | undefined
  lines: SpeedLine[]
  groupNames: Record<string, string>
}) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)

  async function mark(line: SpeedLine, to: number | null) {
    if (!line.collectionId) { notify('No payment to mark on that month', 'info'); return }
    setBusy(line.collectionId)
    try {
      const res = await fetch('/api/chit/collections', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: line.collectionId, statsDays: to }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { notify(data.error ?? 'Could not change that', 'error'); return }
      notify(to === null ? 'Back to what the dates say' : 'Counted as paid on the day', 'success')
      router.refresh()
    } finally { setBusy(null) }
  }

  const tone = speedTone(speed)
  const colour = tone === 'slow' ? 'var(--expense)'
    : tone === 'good' ? 'var(--income)'
    : tone === 'fine' ? 'var(--text)' : 'var(--text-faint)'

  const card = { border: '1px solid var(--border)', background: 'var(--surface)' }

  return (
    <div className="rounded-2xl overflow-hidden" style={card}>
      <div className="px-4 py-3 flex items-center justify-between gap-3"
        style={{ borderBottom: '1px solid var(--border)' }}>
        <div>
          <p className="text-sm font-extrabold flex items-center gap-2" style={{ color: 'var(--text)' }}>
            <CalendarClock className="w-4 h-4" style={{ color: 'var(--brand)' }} /> How long they take to pay
          </p>
          <p className="text-[11.5px] mt-0.5" style={{ color: 'var(--text-faint)' }}>
            {speedDetail(speed) ?? 'From each auction to the day that month was cleared.'}
          </p>
        </div>
        <p className="text-lg font-extrabold tabular-nums shrink-0" style={{ color: colour }}>
          {speedWords(speed)}
        </p>
      </div>

      {lines.length === 0 ? (
        <p className="px-4 py-4 text-[12.5px]" style={{ color: 'var(--text-faint)' }}>
          Nothing paid yet, or the months paid have no auction recorded.
        </p>
      ) : lines.map((l, i) => (
        <div key={`${l.groupId}:${l.monthNumber}`}
          className="px-4 py-2.5 flex items-center gap-3"
          style={{ borderTop: i > 0 ? '1px solid var(--border)' : undefined }}>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-bold truncate" style={{ color: 'var(--text)' }}>
              {groupNames[l.groupId] ?? 'A chit'} · month {l.monthNumber}
            </p>
            <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
              {l.auctionDate ? `auctioned ${l.auctionDate}` : 'no auction recorded'}
              {l.open ? ' · not paid yet' : ` · cleared ${l.clearedOn}`}
              {l.marked && l.byDates != null && ` · dates say ${l.byDates}`}
            </p>
          </div>

          <p className="text-[13px] font-bold tabular-nums shrink-0 w-20 text-right"
            style={{ color: l.open ? 'var(--expense)' : l.marked ? 'var(--text-faint)' : 'var(--text)' }}>
            {lineWords(l)}
          </p>

          {/* Counting a month as paid on the day, and taking it back. Both
              are one press: a decision you cannot undo is one nobody makes. */}
          {l.open ? (
            <span className="shrink-0 w-7" />
          ) : l.marked ? (
            <button onClick={() => mark(l, null)} disabled={busy === l.collectionId}
              title="Go back to what the dates say"
              className="shrink-0 p-1.5 disabled:opacity-40" style={{ color: 'var(--text-faint)' }}>
              <Undo2 className="w-4 h-4" />
            </button>
          ) : (
            <button onClick={() => mark(l, 0)} disabled={busy === l.collectionId}
              title="Count this month as paid on the day — a seat you took yourself, or one settled another way"
              className="shrink-0 p-1.5 disabled:opacity-40" style={{ color: 'var(--text-faint)' }}>
              <Check className="w-4 h-4" />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
