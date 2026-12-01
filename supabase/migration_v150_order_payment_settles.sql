-- v150 — a payment on an order remembers the paper it settled
--
-- WHY
--
-- Recording a receipt on an order posted the bank entry and stopped there.
-- The customer invoice behind it still read "sent", so the same money was
-- chased twice: once on the order, once on the invoices page. Paying a
-- payroll month has never behaved like that — it marks every slip in it.
--
-- For an order payment to settle its invoices, deleting that payment has to
-- UNSETTLE them again, exactly, including an invoice that was already
-- part-paid before. So each payment carries what it did:
--
--   [{ "side": "customer", "id": "...", "number": "INV-204",
--      "apply": 250000, "prevStatus": "sent",
--      "prevBalance": 250000, "prevPaid": 0 }]
--
-- Kept on the payment and not in a table of its own: it is never queried
-- across payments, only read back by the one row that wrote it.
--
-- Re-runnable.

ALTER TABLE order_payments
  ADD COLUMN IF NOT EXISTS settled JSONB NOT NULL DEFAULT '[]'::jsonb;

NOTIFY pgrst, 'reload schema';
