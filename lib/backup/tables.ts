// Every table a full backup has to carry.
//
// WHY A LIST AND NOT "EVERYTHING"
//
// The Postgres client cannot ask the database what tables exist without a
// function written for the purpose, so this is written down. The danger of
// a written list is the table somebody adds next year and nobody adds here
// — so the backup REPORTS what it could not read and what it skipped, and
// the count of tables it saved. A silent gap in a backup is the worst kind
// of gap: you find it on the day you need it.
//
// Taken from every .from('…') in the app, which is the real authority on
// what this application stores.

/** Tables owned by a user, filtered on user_id. */
export const USER_TABLES: readonly string[] = [
  // Money
  'accounts', 'account_holders', 'transactions', 'transaction_drafts',
  'categories', 'payees', 'budgets', 'bills', 'attachments',
  'card_statements', 'debit_cards', 'merchant_rules', 'owner_loans',
  'custom_account_types', 'builtin_account_type_overrides', 'activity_notes',

  // Books
  'journal_entries', 'journal_lines',

  // Customers, invoices, recoverables
  'customers', 'recoverable_invoices', 'recoverable_invoice_lines',
  'recoverable_allocations', 'recoverable_shipments', 'recoverable_tds_entries',
  'recoverable_import_batches', 'recoverable_invoice_settings',
  'customer_receipts', 'customer_receipt_lines',
  'commission_orders', 'commission_styles',
  'contrast_invoices', 'contrast_billing_categories',

  // Suppliers
  'suppliers', 'supplier_invoices', 'invoice_supplier_links',
  'bulk_payment_batches',

  // Orders
  'orders', 'order_lines', 'order_line_sizes', 'order_costs', 'order_files',
  'order_packs', 'order_payments', 'shared_costs', 'shared_cost_lines',

  // Documents and templates
  'documents', 'document_lines', 'document_links', 'document_counters',
  'document_layouts', 'document_terms', 'template_assets',
  'contract_templates', 'contract_template_versions', 'generated_contracts',

  // Organisation
  'companies', 'company_signatories', 'employees', 'job_descriptions',
  'payroll_months', 'payroll_entries', 'salary_slips',

  // Chit fund
  'chit_groups', 'chit_members', 'chit_group_members', 'chit_auctions',
  'chit_collections', 'chit_receivables', 'chit_credit_moves',
  'chit_bid_windows', 'chit_bids', 'chit_admins', 'chit_settings',
  'chit_message_templates', 'chit_message_log', 'chit_message_inbox',
  'chit_scheduled_sends', 'chit_member_changes', 'chit_member_pins',
  'chit_portal_sessions',

  // Assets and investments
  'assets', 'asset_folds', 'asset_rate_defaults', 'currency_rates',
  'inv_securities', 'inv_holdings', 'inv_recommendations', 'inv_alerts',
  'inv_opportunities', 'inv_market_regime',
  'lab_accounts', 'lab_positions', 'lab_trades', 'lab_decisions',
  'lab_dividends', 'lab_nav_history', 'lab_cycles', 'lab_cycle_steps',
  'lab_research', 'lab_benchmarks', 'lab_corporate_actions',

  // Email and inbox
  'email_integrations', 'monitored_senders', 'email_documents',
]

/** Tables that belong to nobody in particular — reference data. */
export const SHARED_TABLES: readonly string[] = [
  'banks', 'market_rates',
]

export interface TableResult {
  table: string
  rows: number
  error?: string
}

/** What the person is told when it finishes. */
export function backupWords(results: readonly TableResult[]): string {
  const ok = results.filter(r => !r.error)
  const failed = results.filter(r => r.error)
  const rows = ok.reduce((t, r) => t + r.rows, 0)
  const head = `${ok.length} tables, ${rows.toLocaleString('en-IN')} rows`
  // A backup that silently missed something is worse than no backup, so a
  // failure is in the sentence, not in a log nobody reads.
  return failed.length === 0
    ? `${head}.`
    : `${head}. COULD NOT READ ${failed.length}: ${failed.map(f => f.table).join(', ')}`
}

/** The file name, dated, so a folder of them sorts in order. */
export function backupName(now: Date = new Date()): string {
  const d = now.toISOString().slice(0, 10)
  const t = now.toISOString().slice(11, 16).replace(':', '')
  return `inex-backup-${d}-${t}.zip`
}
