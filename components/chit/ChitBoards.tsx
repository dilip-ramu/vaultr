/**
 * Who matters, on the chit overview.
 *
 * Collections today and groups running say how the month is going. They say
 * nothing about who to ring before the next group opens. These four do:
 *
 *   the biggest book      who has the most riding on you
 *   paid in the most      who has actually handed over the money
 *   brought the most in   who sells the chit for you, and what it was worth
 *   longest standing      who has been here since the start
 *
 * Rendered on the server; the arithmetic is lib/chit/leaderboards.ts.
 */

import Link from 'next/link'
import { Trophy, Users, HandCoins, CalendarClock } from 'lucide-react'
import { inr } from '@/lib/assets/valuation'
import { board, sinceWords, type MemberStanding, type BoardKey } from '@/lib/chit/leaderboards'

const BOARDS: {
  key: BoardKey
  title: string
  blurb: string
  icon: typeof Trophy
  line: (r: MemberStanding, today: string) => string
}[] = [
  {
    key: 'committed', title: 'Biggest book', icon: Trophy,
    blurb: 'Every seat they hold, added up.',
    line: r => `${inr(r.committed)} · ${r.seats} seat${r.seats === 1 ? '' : 's'}`,
  },
  {
    key: 'paid', title: 'Paid in the most', icon: HandCoins,
    blurb: 'What has actually come in from them.',
    line: r => inr(r.paid),
  },
  {
    key: 'referred', title: 'Brought the most in', icon: Users,
    blurb: 'People they introduced, and what those people signed up for.',
    line: r => `${r.referred} member${r.referred === 1 ? '' : 's'}${
      r.broughtValue > 0 ? ` · ${inr(r.broughtValue)}` : ''}${
      r.downline > r.referred ? ` · ${r.downline} in all` : ''}`,
  },
  {
    key: 'loyal', title: 'Longest standing', icon: CalendarClock,
    blurb: 'With you the longest.',
    line: (r, today) => sinceWords(r.since, today),
  },
]

export default function ChitBoards({ rows, today }: { rows: MemberStanding[]; today: string }) {
  const card = { border: '1px solid var(--border)', background: 'var(--surface)' }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      {BOARDS.map(b => {
        const top = board(rows, b.key, 5)
        const Icon = b.icon
        return (
          <div key={b.key} className="rounded-2xl overflow-hidden" style={card}>
            <div className="px-4 py-3" style={{ borderBottom: '1px solid var(--border)' }}>
              <p className="text-sm font-extrabold flex items-center gap-2" style={{ color: 'var(--text)' }}>
                <Icon className="w-4 h-4" style={{ color: 'var(--brand)' }} /> {b.title}
              </p>
              <p className="text-[11.5px] mt-0.5" style={{ color: 'var(--text-faint)' }}>{b.blurb}</p>
            </div>

            {top.length === 0 ? (
              <p className="px-4 py-4 text-[12.5px]" style={{ color: 'var(--text-faint)' }}>
                Nothing to rank yet.
              </p>
            ) : top.map((r, i) => (
              <Link key={r.id} href={`/chit/members?member=${r.id}`}
                className="flex items-center gap-3 px-4 py-2.5"
                style={{ borderTop: i > 0 ? '1px solid var(--border)' : undefined }}>
                <span className="w-5 h-5 shrink-0 rounded-full flex items-center justify-center text-[10px] font-extrabold"
                  style={r.rank === 1
                    ? { background: 'var(--brand)', color: '#fff' }
                    : { background: 'var(--surface-2)', color: 'var(--text-muted)' }}>
                  {r.rank}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[13px] font-bold truncate" style={{ color: 'var(--text)' }}>{r.name}</span>
                  <span className="block text-[11px]" style={{ color: 'var(--text-faint)' }}>
                    {r.code ? `${r.code} · ` : ''}{b.line(r, today)}
                  </span>
                </span>
              </Link>
            ))}
          </div>
        )
      })}
    </div>
  )
}
