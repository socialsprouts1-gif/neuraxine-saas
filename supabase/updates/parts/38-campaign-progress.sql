-- =====================================================================
-- The campaign summary, with delivery and reads in it
-- =====================================================================
--
-- The view behind the progress bar counted three things: sent, failed,
-- still queued. A business asking "how many have seen it" was asking
-- about numbers this view did not have, even though WhatsApp had been
-- reporting them all along.
--
-- Read and replied are counted from their timestamps rather than from
-- the status column. A recipient can be read and replied at once, and
-- one status column cannot hold both — which is why the receipts get
-- their own columns and these counts are not mutually exclusive.

create or replace view public.campaign_progress
with (security_invoker = on) as
select
  campaign_id,
  org_id,
  count(*)::bigint as total,
  count(*) filter (where status in ('sent', 'delivered', 'read'))::bigint as sent,
  count(*) filter (where status = 'failed')::bigint as failed,
  count(*) filter (where status = 'pending')::bigint as pending,

  -- Two ticks.
  count(*) filter (where delivered_at is not null)::bigint as delivered,
  -- Blue ticks. Always smaller than delivered, and not a measure of how
  -- many people saw it: anybody with read receipts switched off is read
  -- but never reported as read.
  count(*) filter (where read_at is not null)::bigint as read_count,
  count(*) filter (where replied_at is not null)::bigint as replied
from public.campaign_recipients
group by campaign_id, org_id;

grant select on public.campaign_progress to authenticated;

notify pgrst, 'reload schema';
