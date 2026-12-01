import { createClient } from '@/lib/supabase/server'
import { invoicedForOrder, type InvoiceLike } from '@/lib/orders/invoiceAllocation'
import { notFound } from 'next/navigation'
import OrderSheet, {
  type OrderRow, type CostRow, type DocRow, type CustInvRow, type BillRow,
} from '@/components/orders/OrderSheet'
import type { OrderFileRow } from '@/components/orders/OrderFilesPanel'
import type { OrderPaymentRow } from '@/components/orders/OrderPayments'
import type { SummaryInput } from '@/lib/orders/summaryDoc'
import { normalizeAccent } from '@/lib/companies/templates'
import {
  packingRows, totalCartons, reconcilePacking,
  type Pack, type OrderedPiece,
} from '@/lib/orders/packing'

export const dynamic = 'force-dynamic'

/** How far back the attach picker looks. Far enough to find the paperwork for
 *  a live order, short enough not to hand you a thousand rows to scroll. */
const FREE_LIMIT = 60
/** Matches nothing. Used when an order has no customer id, so the picker comes
 *  back empty instead of offering every unattached invoice you own. */
const NO_ID = '00000000-0000-0000-0000-000000000000'

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const uid = user!.id

  const { data: order } = await supabase.from('orders').select('*').eq('id', id).eq('user_id', uid).maybeSingle()
  if (!order) notFound()

  const [
    { data: lines }, { data: costs },
    { data: docs }, { data: custInvoices }, { data: bills },
    { data: freeSellDocs }, { data: freeBuyDocs }, { data: freeCustInvoices }, { data: freeBills },
    { data: files }, { data: sizes }, { data: packRows },
    { data: paymentRows }, { data: accounts }, { data: suppliers }, { data: customers },
  ] = await Promise.all([
    supabase.from('order_lines').select('*').eq('order_id', id).order('line_number'),
    supabase.from('order_costs').select('*').eq('order_id', id).order('line_number'),
    supabase.from('documents').select('id, doc_type, number, date, total').eq('user_id', uid).eq('order_id', id).order('date', { ascending: false }),
    supabase.from('recoverable_invoices').select('id, invoice_number, invoice_date, total, subtotal, balance_due, currency, status').eq('user_id', uid).eq('order_id', id).order('invoice_date', { ascending: false }),
    supabase.from('supplier_invoices').select('id, invoice_number, invoice_date, amount, currency, is_paid').eq('user_id', uid).eq('order_id', id).order('invoice_date', { ascending: false }),
    // The attach picker: anything not already on an order. The sell side is
    // narrowed to THIS customer — offering you another customer's sales order
    // is an invitation to attach the wrong one.
    supabase.from('documents').select('id, doc_type, number, date, total').eq('user_id', uid).is('order_id', null)
      .eq('party_kind', 'customer').eq('party_id', order.customer_id ?? NO_ID)
      .order('date', { ascending: false }).limit(FREE_LIMIT),
    supabase.from('documents').select('id, doc_type, number, date, total').eq('user_id', uid).is('order_id', null)
      .eq('party_kind', 'supplier').order('date', { ascending: false }).limit(FREE_LIMIT),
    supabase.from('recoverable_invoices').select('id, invoice_number, invoice_date, total, currency, status').eq('user_id', uid).is('order_id', null)
      .eq('customer_id', order.customer_id ?? NO_ID)
      .order('invoice_date', { ascending: false }).limit(FREE_LIMIT),
    supabase.from('supplier_invoices').select('id, invoice_number, invoice_date, amount, currency, is_paid').eq('user_id', uid).is('order_id', null).order('invoice_date', { ascending: false }).limit(FREE_LIMIT),
    supabase.from('order_files').select('id, side, name, path, size').eq('order_id', id).order('created_at'),
    supabase.from('order_line_sizes').select('*').eq('order_id', id).order('sort'),
    supabase.from('order_packs').select('*').eq('order_id', id).order('sort'),
    supabase.from('order_payments').select('*').eq('order_id', id).order('paid_date', { ascending: false }),
    supabase.from('accounts').select('id, name').eq('user_id', uid).eq('is_active', true).order('name'),
    supabase.from('suppliers').select('id, name').eq('user_id', uid).eq('is_active', true).order('name'),
    supabase.from('customers').select('id, name').eq('user_id', uid).order('name'),
  ])

  // Sizes belong to their line; the quantity on screen comes from them.
  const sizesByLine = new Map<string, { label: string; qty: number; shippedQty: number }[]>()
  for (const s of sizes ?? []) {
    const k = String(s.line_id)
    const list = sizesByLine.get(k) ?? []
    list.push({ label: String(s.label ?? ''), qty: Number(s.qty) || 0, shippedQty: Number(s.shipped_qty) || 0 })
    sizesByLine.set(k, list)
  }
  const lineRows = (lines ?? []).map(l => ({
    id: String(l.id),
    item: String(l.item ?? ''),
    description: (l.description as string | null) ?? null,
    qty: Number(l.qty) || 0,
    sell_rate: Number(l.sell_rate) || 0,
    cost_rate: Number(l.cost_rate) || 0,
    shipped_qty: Number(l.shipped_qty) || 0,
    hsn: (l.hsn_sac as string | null) ?? null,
    sizes: sizesByLine.get(String(l.id)) ?? [],
  }))

  // Packing, written the way a packer reads it. The style name comes from
  // the line, so a carton mixing two styles names both.
  const packs: Pack[] = (packRows ?? []).map(p => ({
    kind: p.kind === 'solid' ? 'solid' : 'assort',
    setsPerCarton: Number(p.sets_per_carton) || 1,
    cartons: Number(p.cartons) || 0,
    contents: (Array.isArray(p.contents) ? p.contents : []).map((c: Record<string, unknown>) => ({
      lineId: String(c?.line_id ?? ''), size: String(c?.size ?? ''), qty: Number(c?.qty) || 0,
    })),
  }))
  const styleName = (lineId: string) => lineRows.find(l => l.id === lineId)?.item ?? 'Style'
  const rows = packingRows(packs, styleName)
  const cartons = totalCartons(packs)
  const tolerancePct = Number(order.overship_tolerance_pct) || 0

  // Does the packing add up? Worked out here so the order page says it
  // without anybody opening the edit form.
  const orderedPieces: OrderedPiece[] = []
  for (const l of lineRows) {
    if (l.sizes.length) for (const s of l.sizes) orderedPieces.push({ lineId: l.id, size: s.label, qty: s.qty })
    else orderedPieces.push({ lineId: l.id, size: '', qty: l.qty })
  }
  const packCheck = reconcilePacking(orderedPieces, packs, tolerancePct)
  const label = (d: { lineId: string; size: string; difference: number }) =>
    `${styleName(d.lineId)}${d.size ? ` ${d.size}` : ''} ${d.difference > 0 ? d.difference : `+${-d.difference}`}`
  const packing = {
    rows,
    cartons,
    tolerancePct,
    packed: packCheck.packedTotal,
    ordered: packCheck.orderedTotal,
    balanced: packCheck.balanced,
    short: packCheck.short.map(label),
    overWithin: packCheck.overWithinTolerance.map(label),
    overBeyond: packCheck.overBeyondTolerance.map(label),
  }

  // The purchase order already raised, if any — the supplier pack puts it in
  // the zip and names the zip after it.
  const poDoc = (docs ?? []).find(d => d.doc_type === 'purchase_order') ?? null
  let po: { id: string; number: string; supplierName: string | null; supplierId: string | null } | null = null
  if (poDoc) {
    const { data: full } = await supabase.from('documents')
      .select('party_name, party_id').eq('id', poDoc.id).maybeSingle()
    po = {
      id: String(poDoc.id), number: String(poDoc.number),
      supplierName: (full?.party_name as string | null) ?? null,
      // Carried so a bill raised from the order opens with the right supplier
      // already chosen.
      supplierId: (full?.party_id as string | null) ?? null,
    }
  }

  // Branding for the one-page summary in the supplier pack — the same
  // letterhead as every other document.
  let company: Record<string, unknown> | null = null
  if (order.company_id) {
    const { data } = await supabase.from('companies')
      .select('name, address, gstin, phone, email, invoice_accent, logo_path, document_logo_path')
      .eq('id', order.company_id).eq('user_id', uid).maybeSingle()
    company = (data as Record<string, unknown> | null) ?? null
  }
  const logoPath = (company?.document_logo_path as string | null) ?? (company?.logo_path as string | null)
  const companyLines: string[] = []
  if (company?.address) companyLines.push(String(company.address))
  const l2: string[] = []
  if (company?.gstin) l2.push('GSTIN ' + company.gstin)
  if (company?.phone) l2.push(String(company.phone))
  if (l2.length) companyLines.push(l2.join(' · '))
  if (company?.email) companyLines.push(String(company.email))

  const summary: SummaryInput = {
    orderNumber: String(order.number),
    orderDate: String(order.order_date ?? '').slice(0, 10),
    customerPoNo: (order.customer_po_no as string | null) ?? null,
    poNumber: po?.number ?? null,
    // The order holds the dates now; the purchase order is a copy of them.
    cutoffDate: (order.cutoff_date as string | null) ?? null,
    etd: (order.etd as string | null) ?? null,
    supplierName: po?.supplierName ?? null,
    companyName: (company?.name as string | null) ?? 'Company',
    companyLines,
    accent: normalizeAccent(company?.invoice_accent),
    logoUrl: logoPath ? supabase.storage.from('vaultr-avatars').getPublicUrl(logoPath).data?.publicUrl ?? null : null,
    lines: lineRows.map(l => ({
      item: l.item, description: l.description, qty: l.qty, costRate: l.cost_rate, sizes: l.sizes,
    })),
    packing: rows,
    cartons,
    tolerancePct,
    notes: (order.notes as string | null) ?? null,
  }

  // What the supplier has actually billed. The money card measures against
  // this and not against the agreed cost: until they invoice, nothing is
  // owed however much the order says it will come to.
  const billedTotal = (bills ?? []).reduce((t, b) => t + (Number(b.amount) || 0), 0)
  // In rupees, so it sits beside the supplier side. An export invoice is in
  // the customer's currency, converted at whatever rate the order holds.
  const invoiceRate = Number(order.realised_rate) || Number(order.booked_rate) || 1

  // ── What this order has been invoiced ─────────────────────────────────────
  //
  // One invoice can cover two customer POs and one PO can be invoiced in two
  // goes, so the figure comes off the invoice LINES rather than the header.
  // An invoice whose lines carry no tag still counts in full against the
  // order it was raised from — see lib/orders/invoiceAllocation.ts.
  const { data: myInvLines } = await supabase
    .from('recoverable_invoice_lines')
    .select('invoice_id')
    .eq('user_id', uid)
    .eq('order_id', id)

  // An invoice raised from ANOTHER order that bills some of this one still
  // belongs on this order's paperwork, so it is fetched too.
  const headerIds = new Set(((custInvoices ?? []) as { id: string }[]).map(i => String(i.id)))
  const extraIds = [...new Set(((myInvLines ?? []) as { invoice_id: string }[]).map(l => String(l.invoice_id)))]
    .filter(x => !headerIds.has(x))
  const { data: sharedInv } = extraIds.length
    ? await supabase.from('recoverable_invoices')
        .select('id, invoice_number, invoice_date, total, subtotal, currency, status')
        .eq('user_id', uid).in('id', extraIds)
    : { data: [] as Record<string, unknown>[] }

  const allCustInvoices = [...((custInvoices ?? []) as Record<string, unknown>[]), ...((sharedInv ?? []) as Record<string, unknown>[])]
  const allInvoiceIds = allCustInvoices.map(i => String(i.id))

  // Every line of those invoices, including the ones belonging to other
  // orders: without them there is no telling a tagged invoice from an
  // untagged one.
  const { data: theirLines } = allInvoiceIds.length
    ? await supabase.from('recoverable_invoice_lines')
        .select('invoice_id, order_id, amount')
        .eq('user_id', uid).in('invoice_id', allInvoiceIds)
    : { data: [] as Record<string, unknown>[] }

  const linesByInvoice = new Map<string, { orderId: string | null; amount: number }[]>()
  for (const l of (theirLines ?? []) as { invoice_id: string; order_id: string | null; amount: number }[]) {
    const list = linesByInvoice.get(String(l.invoice_id)) ?? []
    list.push({ orderId: l.order_id ?? null, amount: Number(l.amount) || 0 })
    linesByInvoice.set(String(l.invoice_id), list)
  }
  const invoiceModels: InvoiceLike[] = allCustInvoices.map(i => ({
    id: String(i.id),
    orderId: (i.order_id as string | null) ?? null,
    total: Number(i.total) || 0,
    lines: linesByInvoice.get(String(i.id)) ?? [],
  }))

  const invoicedFx = invoicedForOrder(invoiceModels, id)
  const invoicedTotal = invoicedFx * invoiceRate

  // Each invoice with the share that belongs to THIS order, so a shared one
  // can say '₹4,00,000 of ₹6,50,000 on this order' rather than looking as if
  // the whole invoice were against it.
  const custInvoiceRows = invoiceModels.map(m => {
    const row = allCustInvoices.find(i => String(i.id) === m.id)!
    return {
      id: m.id,
      invoice_number: String(row.invoice_number ?? ''),
      invoice_date: String(row.invoice_date ?? ''),
      total: Number(row.total) || 0,
      // Before tax. The profit is made on the goods, not on the GST, which
      // is collected and handed over.
      subtotal: row.subtotal == null ? null : Number(row.subtotal),
      balance_due: row.balance_due == null ? null : Number(row.balance_due),
      currency: String(row.currency ?? 'INR'),
      status: String(row.status ?? ''),
      share: invoicedForOrder([m], id),
    }
  })

  // Every other invoice this customer still owes on, so one payment can
  // close several orders at once. A remittance rarely respects the boundary
  // between one order and the next.
  const { data: theirOpen } = await supabase.from('recoverable_invoices')
    .select('id, invoice_number, invoice_date, total, balance_due, currency, status, order_id')
    .eq('user_id', uid).eq('customer_id', order.customer_id ?? NO_ID)
    .not('status', 'in', '("paid","cancelled","draft")')
    .order('invoice_date', { ascending: true })

  // Which order each of those belongs to, by number, so the list reads
  // 'ORD-26-0007' rather than a uuid.
  const otherOrderIds = [...new Set(((theirOpen ?? []) as Record<string, unknown>[])
    .map(i => (i.order_id as string | null) ?? null)
    .filter((v): v is string => !!v && v !== id))]
  const { data: otherOrders } = otherOrderIds.length
    ? await supabase.from('orders').select('id, number').eq('user_id', uid).in('id', otherOrderIds)
    : { data: [] as { id: string; number: string }[] }
  const orderNumberById = new Map(((otherOrders ?? []) as { id: string; number: string }[])
    .map(o => [o.id, o.number]))

  const settleableInvoices = ((theirOpen ?? []) as Record<string, unknown>[]).map(i => ({
    id: String(i.id),
    invoice_number: String(i.invoice_number ?? ''),
    invoice_date: String(i.invoice_date ?? '').slice(0, 10),
    currency: String(i.currency ?? 'INR'),
    outstanding: Number(i.balance_due ?? i.total) || 0,
    onThisOrder: String(i.order_id ?? '') === id,
    orderNumber: (i.order_id as string | null) && String(i.order_id) !== id
      ? orderNumberById.get(String(i.order_id)) ?? null
      : null,
  }))

  // Other open orders, for a bill that covers more than this one — a
  // freight invoice for three shipments, a month of clearing. Not limited to
  // this customer: a forwarder does not bill by customer.
  const { data: openOrders } = await supabase.from('orders')
    .select('id, number, customer_name, stage')
    .eq('user_id', uid).neq('id', id)
    .not('stage', 'in', '("closed","cancelled")')
    .order('order_date', { ascending: false })
    .limit(40)
  const otherOpenOrders = ((openOrders ?? []) as Record<string, unknown>[]).map(o => ({
    id: String(o.id),
    number: String(o.number ?? ''),
    customerName: (o.customer_name as string | null) ?? null,
  }))

  // Today from the server, so the sheet and the list agree on what is late.
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

  return (
    <OrderSheet
      today={today}
      order={order as OrderRow}
      lines={lineRows}
      costs={(costs ?? []) as CostRow[]}
      docs={(docs ?? []) as DocRow[]}
      custInvoices={custInvoiceRows as CustInvRow[]}
      bills={(bills ?? []) as BillRow[]}
      freeSellDocs={(freeSellDocs ?? []) as DocRow[]}
      freeBuyDocs={(freeBuyDocs ?? []) as DocRow[]}
      freeCustInvoices={(freeCustInvoices ?? []) as CustInvRow[]}
      freeBills={(freeBills ?? []) as BillRow[]}
      files={(files ?? []) as OrderFileRow[]}
      packing={packing}
      payments={(paymentRows ?? []) as OrderPaymentRow[]}
      accounts={(accounts ?? []) as { id: string; name: string }[]}
      suppliers={(suppliers ?? []) as { id: string; name: string }[]}
      customers={(customers ?? []) as { id: string; name: string }[]}
      billedTotal={billedTotal}
      invoicedTotal={invoicedTotal}
      settleableInvoices={settleableInvoices}
      otherOpenOrders={otherOpenOrders}
      pieces={packCheck.orderedTotal}
      brand={{
        partyLines: [],
        companyName: summary.companyName,
        companyLines: summary.companyLines,
        accent: summary.accent,
        logoUrl: summary.logoUrl,
        signatureLabel: `For ${summary.companyName}`,
      }}
      summary={summary}
      po={po}
    />
  )
}
