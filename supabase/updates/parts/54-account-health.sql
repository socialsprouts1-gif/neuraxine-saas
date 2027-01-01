-- Part 54: the account health checklist on each WhatsApp number.
--
-- Every morning Neura Chat asks Meta about each number (verification,
-- account review, display name, payment method, daily limit, quality,
-- customer messages, templates) and saves the answers here, so the
-- Numbers page and Admin -> Account health show them without asking Meta
-- again. "Check now" on a number refreshes it straight away.
--
-- Adds two columns. Changes no existing data. Safe to run more than once.

alter table public.waba_connections
  add column if not exists health jsonb,
  add column if not exists health_checked_at timestamptz;

notify pgrst, 'reload schema';
