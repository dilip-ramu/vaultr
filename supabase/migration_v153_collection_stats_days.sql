-- v153 — a month that should not count against the member
--
-- WHY
--
-- The members list says how long somebody takes to pay: auction date to the
-- day the month was cleared, averaged over every seat. Honest, until a seat
-- is not really a customer's.
--
-- An operator who takes a seat himself to fill a group has not paid late;
-- he has moved his own money between his own pockets, whenever it suited
-- him. The same goes for a month settled out of a prize payout, or one
-- agreed in advance with a member.
--
-- So a collection can carry the number of days that month should count as.
-- Normally zero — "treat it as paid on the day" — but any number is allowed,
-- because the honest figure is sometimes neither zero nor what the dates
-- say.
--
--   NULL  the dates speak for themselves. The default, and almost always
--         what you want.
--   0     count this month as paid on the day of the auction.
--   n     count it as n days.
--
-- Re-runnable.

ALTER TABLE chit_collections
  ADD COLUMN IF NOT EXISTS stats_days INTEGER;

COMMENT ON COLUMN chit_collections.stats_days IS
  'Days this month should count as in the pays-in figure. NULL = use the dates.';

NOTIFY pgrst, 'reload schema';
