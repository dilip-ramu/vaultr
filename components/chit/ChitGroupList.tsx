'use client'

/**
 * The groups on the chit overview, with a filter.
 *
 * A cancelled group is not a group — it is a decision not to run one, and it
 * sat in the list for ever next to the ones that are actually collecting
 * money. It is out of the default view entirely; the filter can still bring
 * it back, because "where did that group go" is a worse question than one
 * extra chip.
 */

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { inr } from '@/lib/assets/valuation'

export interface GroupListRow {
  id: string
  name: string
  chit_value: number
  members: number
  seated: number
  status: string
}

type Filter = 'active' | 'completed' | 'cancelled' | 'all'

const LABELS: { key: Filter; label: string }[] = [
  { key: 'active', label: 'Running' },
  { key: 'completed', label: 'Finished' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'all', label: 'All' },
]

export default function ChitGroupList({ rows }: { rows: GroupListRow[] }) {
  const [filter, setFilter] = useState<Filter>('active')

  const counts = useMemo(() => ({
    active: rows.filter(r => r.status === 'active').length,
    completed: rows.filter(r => r.status === 'completed').length,
    cancelled: rows.filter(r => r.status === 'cancelled').length,
    all: rows.length,
  }), [rows])

  const shown = useMemo(() => {
    if (filter === 'all') return rows
    return rows.filter(r => r.status === filter)
  }, [rows, filter])

  const card = { border: '1px solid var(--border)', background: 'var(--surface)' }

  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-2 flex-wrap">
        <p className="text-[11px] font-extrabold tracking-wide" style={{ color: 'var(--text-muted)' }}>YOUR GROUPS</p>
        <div className="flex items-center gap-1.5 flex-wrap">
          {LABELS.map(f => {
            // A chip for a state nothing is in is just something else to read.
            if (counts[f.key] === 0 && f.key !== 'active') return null
            const on = filter === f.key
            return (
              <button key={f.key} onClick={() => setFilter(f.key)}
                className="text-[11.5px] px-2.5 py-1 rounded-full font-bold"
                style={{
                  background: on ? 'var(--brand)' : 'var(--surface-2)',
                  color: on ? '#fff' : 'var(--text-muted)',
                  border: '1px solid var(--border)',
                }}>
                {f.label} {counts[f.key]}
              </button>
            )
          })}
        </div>
      </div>

      <div className="rounded-2xl overflow-hidden" style={card}>
        {shown.length === 0 ? (
          <p className="px-4 py-5 text-[13px]" style={{ color: 'var(--text-faint)' }}>
            {filter === 'active' ? 'No group is running just now.' : 'Nothing here.'}
          </p>
        ) : shown.map((g, i) => (
          <Link key={g.id} href={`/chit/groups/${g.id}`} className="flex items-center justify-between px-4 py-3"
            style={{ borderTop: i > 0 ? '1px solid var(--border)' : undefined }}>
            <div className="min-w-0">
              <p className="text-sm font-bold truncate" style={{ color: 'var(--text)' }}>
                {g.name}
                {g.status !== 'active' && (
                  <span className="ml-2 text-[10px] font-bold uppercase tracking-wide"
                    style={{ color: g.status === 'cancelled' ? 'var(--expense)' : 'var(--text-faint)' }}>
                    {g.status === 'cancelled' ? 'cancelled' : 'finished'}
                  </span>
                )}
              </p>
              <p className="text-xs" style={{ color: 'var(--text-faint)' }}>
                {inr(g.chit_value)} · {g.seated}/{g.members} members
              </p>
            </div>
            <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--text-faint)' }} />
          </Link>
        ))}
      </div>
    </div>
  )
}
