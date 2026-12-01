-- v152 — one cost, several orders
--
-- WHY
--
-- A freight bill covers three shipments. Entered three times it means
-- inventing three numbers that add up to the bill, and by hand they never
-- quite do: a rupee goes missing and one order's P/L is quietly wrong.
--
-- So the bill is entered once, divided equally, and written as a normal cost
-- line on each order — the P/L on every order already knows how to read
-- those. What this table adds is the memory of the division, so the bill can
-- be deleted again without hunting three orders for the lines it left.
--
--   shared_costs       the bill: what it was, how much, and the one bank
--                      entry it posted, if it posted one
--   shared_cost_lines  which order got which share, and which cost row that
--                      became
--
-- Re-runnable.

CREATE TABLE IF NOT EXISTS shared_costs (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  amount         DECIMAL(14,2) NOT NULL DEFAULT 0,
  cost_date      DATE NOT NULL,
  -- Set only when the money was posted at the same time. A bill that is
  -- recorded now and paid later has no entry yet, and that is normal.
  account_id     UUID REFERENCES accounts(id) ON DELETE SET NULL,
  transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
  reference      TEXT,
  notes          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shared_cost_lines (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  shared_cost_id UUID NOT NULL REFERENCES shared_costs(id) ON DELETE CASCADE,
  order_id       UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  -- The cost row this became on that order. Cleared if the row is deleted
  -- by hand from the order's own P/L.
  order_cost_id  UUID REFERENCES order_costs(id) ON DELETE SET NULL,
  share          DECIMAL(14,2) NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shared_cost_lines_cost  ON shared_cost_lines(shared_cost_id);
CREATE INDEX IF NOT EXISTS idx_shared_cost_lines_order ON shared_cost_lines(order_id);
CREATE INDEX IF NOT EXISTS idx_shared_costs_date       ON shared_costs(user_id, cost_date DESC);

ALTER TABLE shared_costs      ENABLE ROW LEVEL SECURITY;
ALTER TABLE shared_cost_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sc_all"  ON shared_costs;
DROP POLICY IF EXISTS "scl_all" ON shared_cost_lines;
CREATE POLICY "sc_all"  ON shared_costs      FOR ALL USING (auth.uid() = user_id);
CREATE POLICY "scl_all" ON shared_cost_lines FOR ALL USING (auth.uid() = user_id);

GRANT ALL ON shared_costs      TO authenticated;
GRANT ALL ON shared_cost_lines TO authenticated;

NOTIFY pgrst, 'reload schema';
