-- v151 — one payment against several invoices
--
-- WHY
--
-- A customer pays once for four invoices. Until now that had to be entered
-- four times, each with its own bank entry, which is not what the statement
-- says and not what happened.
--
-- An export receipt is worse: the money arrives in rupees for invoices
-- written in dollars, less whatever the bank took. The realised rate can
-- only be worked out across the WHOLE remittance — split it four ways by
-- hand and every one of the four is wrong.
--
-- So a receipt is its own thing: one arrival of money, the rate it achieved,
-- and the invoices it was spread across.
--
--   customer_receipts       the money that arrived, once
--   customer_receipt_lines  what it was put against, and what each invoice
--                           looked like before, so deleting the receipt
--                           puts them back exactly
--
-- Re-runnable.

CREATE TABLE IF NOT EXISTS customer_receipts (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  payment_date         DATE NOT NULL,
  account_id           UUID REFERENCES accounts(id) ON DELETE SET NULL,
  -- The single bank entry this receipt posted. One arrival, one entry.
  transaction_id       UUID REFERENCES transactions(id) ON DELETE SET NULL,
  -- The currency the INVOICES are written in. 'INR' means no rate to find.
  currency             TEXT NOT NULL DEFAULT 'INR',
  -- What the bank credited, before charges.
  received_inr         DECIMAL(14,2) NOT NULL DEFAULT 0,
  bank_charges         DECIMAL(14,2) NOT NULL DEFAULT 0,
  -- What actually landed, and what it settled in the invoice currency.
  net_inr              DECIMAL(14,2) NOT NULL DEFAULT 0,
  settled_fx           DECIMAL(14,2) NOT NULL DEFAULT 0,
  -- Worked out, never typed: net rupees over what was settled.
  realised_rate        DECIMAL(14,4),
  adjustment_amount    DECIMAL(14,2) NOT NULL DEFAULT 0,
  adjustment_currency  TEXT,
  adjustment_sign      TEXT,
  adjustment_reason    TEXT,
  reference            TEXT,
  notes                TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS customer_receipt_lines (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  receipt_id     UUID NOT NULL REFERENCES customer_receipts(id) ON DELETE CASCADE,
  invoice_id     UUID NOT NULL REFERENCES recoverable_invoices(id) ON DELETE CASCADE,
  invoice_number TEXT,
  -- How much of the receipt went against this invoice, in ITS currency.
  apply          DECIMAL(14,2) NOT NULL DEFAULT 0,
  -- What it was before, so the undo is exact even for a part-paid invoice.
  prev_status    TEXT,
  prev_balance   DECIMAL(14,2),
  prev_paid      DECIMAL(14,2),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cust_receipt_lines_receipt ON customer_receipt_lines(receipt_id);
CREATE INDEX IF NOT EXISTS idx_cust_receipt_lines_invoice ON customer_receipt_lines(invoice_id);
CREATE INDEX IF NOT EXISTS idx_cust_receipts_date         ON customer_receipts(user_id, payment_date DESC);

ALTER TABLE customer_receipts      ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_receipt_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "cr_all"  ON customer_receipts;
DROP POLICY IF EXISTS "crl_all" ON customer_receipt_lines;
CREATE POLICY "cr_all"  ON customer_receipts      FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "crl_all" ON customer_receipt_lines FOR ALL USING (auth.uid() = user_id);

GRANT ALL ON customer_receipts      TO authenticated;
GRANT ALL ON customer_receipt_lines TO authenticated;

NOTIFY pgrst, 'reload schema';
