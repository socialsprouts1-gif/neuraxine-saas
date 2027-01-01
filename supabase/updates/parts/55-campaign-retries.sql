-- Part 55: campaign messages are tried again when WhatsApp refuses them
-- for a reason that can change.
--
-- When WhatsApp is busy, or holds an offer back for the day, the message
-- is queued again and sent a little later (minutes for busy, a day for
-- the daily limit), up to three tries per person. This column counts the
-- tries, so a refusal can never turn into an endless loop of re-sending.
-- Until it exists nothing is retried on its own; "Send again" on the
-- campaign report still works.
--
-- Adds one column. Changes no existing data. Safe to run more than once.

alter table public.campaign_recipients
  add column if not exists attempts integer not null default 0;

notify pgrst, 'reload schema';
