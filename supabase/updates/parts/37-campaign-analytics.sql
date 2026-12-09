-- =====================================================================
-- Campaign analytics: what actually happened to each message
-- =====================================================================
--
-- A campaign to two thousand students recorded "sent" and stopped
-- there. WhatsApp reports far more than that — one tick when it leaves,
-- two when it reaches the phone, blue when it is read — and those
-- receipts were arriving and being written to the messages table only.
-- The campaign screen could not see them, so "how many have seen it"
-- had no answer anywhere in the product.
--
-- Four columns, each a time rather than a flag: a report wants to say
-- "read at 9:14pm", and a boolean cannot.

alter table public.campaign_recipients
  -- Two ticks: WhatsApp has it on the handset.
  add column if not exists delivered_at timestamptz,
  -- Blue ticks. Absent for anybody who has read receipts switched off,
  -- which is why "not read" is never reported as "not seen".
  add column if not exists read_at timestamptz,
  -- They wrote back. Stamped by the inbound webhook, not inferred from
  -- the inbox later, because a reply only counts as a reply to this
  -- campaign if it arrived after it went out.
  add column if not exists replied_at timestamptz,

  -- Which kind of failure, for the breakdown. The error column keeps
  -- Meta's own sentence for whoever runs the platform; this is the
  -- category the business sees counted.
  add column if not exists failure_kind text;

-- The report reads every recipient of one campaign, and the status
-- webhook finds one recipient by the id Meta sends back.
create index if not exists campaign_recipients_campaign_idx
  on public.campaign_recipients (campaign_id, status);

create index if not exists campaign_recipients_wa_message_idx
  on public.campaign_recipients (wa_message_id)
  where wa_message_id is not null;

-- Finding the campaign a reply belongs to: most recent send to this
-- number, newest first.
create index if not exists campaign_recipients_reply_idx
  on public.campaign_recipients (org_id, wa_id, sent_at desc);

notify pgrst, 'reload schema';
