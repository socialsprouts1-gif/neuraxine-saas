-- =====================================================================
-- Flows that ask a question
-- =====================================================================
--
-- A flow can now ask a customer something and wait for the answer. When
-- their next WhatsApp message arrives, the webhook has to find out — fast,
-- before the chatbot answers — whether a flow is waiting on this person.
-- This index makes that one lookup quick however many runs pile up.
--
-- Safe to run more than once. Flows work without it; it only makes the
-- check cheaper.

create index if not exists workflow_runs_waiting_contact_idx
  on public.workflow_runs (contact_id, created_at desc)
  where status = 'waiting';

notify pgrst, 'reload schema';
