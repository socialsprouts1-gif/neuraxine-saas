-- Why switching conversation was slow.
--
-- The inbox drew its preview lines — the one grey line under each name —
-- by fetching the six hundred most recent messages in the whole
-- workspace and keeping the first one it saw per conversation. That is
-- one query, which is why it looked reasonable, but:
--
--   * it reads six hundred rows including their content JSON to produce
--     at most two hundred short strings;
--   * `messages` is indexed on (org_id) alone, so ordering by created_at
--     means sorting every message the workspace has ever sent;
--   * and it is wrong. A workspace whose busiest chat holds four hundred
--     messages never reaches the quieter conversations at all, so their
--     preview line is simply blank.
--
-- And it ran again on every single click, because choosing a
-- conversation is a change of URL and the whole page is rebuilt.
--
-- This view answers the same question directly: the latest message per
-- conversation, one row each, using the index that already exists on
-- (conversation_id, created_at).
--
-- security_invoker so row-level security still applies as the caller:
-- without it the view would read as its owner and show one workspace's
-- previews to another.
--
-- Safe to run more than once.

create or replace view public.conversation_previews
with (security_invoker = on) as
select distinct on (m.conversation_id)
  m.conversation_id,
  m.org_id,
  m.type,
  m.content,
  m.created_at
from public.messages m
order by m.conversation_id, m.created_at desc;

grant select on public.conversation_previews to authenticated;

-- For everything else that reads a workspace's messages newest-first:
-- the campaign backfill, the exports, the admin screens. The index on
-- (org_id) alone cannot answer those without a sort.
create index if not exists messages_org_created_idx
  on public.messages (org_id, created_at desc);

notify pgrst, 'reload schema';
