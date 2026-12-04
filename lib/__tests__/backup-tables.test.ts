import { describe, it, expect } from 'vitest'
import { USER_TABLES, SHARED_TABLES, backupWords, backupName } from '@/lib/backup/tables'

describe('the backup table list', () => {
  it('names no table twice', () => {
    expect(new Set(USER_TABLES).size).toBe(USER_TABLES.length)
    expect(new Set(SHARED_TABLES).size).toBe(SHARED_TABLES.length)
  })

  it('does not mix the two lists up', () => {
    const shared = new Set(SHARED_TABLES)
    expect(USER_TABLES.filter(t => shared.has(t))).toEqual([])
  })

  it('carries the things a business cannot lose', () => {
    for (const t of ['transactions', 'orders', 'recoverable_invoices',
                     'chit_members', 'chit_collections', 'chit_auctions',
                     'supplier_invoices', 'payroll_entries', 'assets']) {
      expect(USER_TABLES).toContain(t)
    }
  })
})

describe('backupWords', () => {
  it('counts what was saved', () => {
    expect(backupWords([
      { table: 'transactions', rows: 995 },
      { table: 'orders', rows: 12 },
    ])).toBe('2 tables, 1,007 rows.')
  })

  it('shouts about a table it could not read', () => {
    // A backup that silently missed something is worse than no backup.
    const w = backupWords([
      { table: 'transactions', rows: 995 },
      { table: 'orders', rows: 0, error: 'permission denied' },
    ])
    expect(w).toContain('COULD NOT READ 1')
    expect(w).toContain('orders')
  })

  it('says nothing cheerful when everything failed', () => {
    expect(backupWords([{ table: 'orders', rows: 0, error: 'boom' }]))
      .toBe('0 tables, 0 rows. COULD NOT READ 1: orders')
  })
})

describe('backupName', () => {
  it('sorts in order in a folder', () => {
    const a = backupName(new Date('2026-12-04T09:05:00Z'))
    const b = backupName(new Date('2026-12-11T09:05:00Z'))
    expect(a < b).toBe(true)
    expect(a).toBe('inex-backup-2026-12-04-0905.zip')
  })
})
