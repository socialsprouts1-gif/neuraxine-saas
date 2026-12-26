-- 49: Who each chatbot and AI assistant replies to.
--
-- Everyone (the default), everyone except a list, or only a list — by
-- phone number or contact tag. Lets a business stop its bots answering
-- friends, family and staff who message the same number, and the AI and
-- Meta charges that come with every one of those replies.
--
-- An empty value means everyone, so every bot keeps working as before.
--
-- Safe to run more than once.

alter table public.ai_assistants
  add column if not exists reply_audience jsonb not null default '{}'::jsonb;

alter table public.chatbot_flows
  add column if not exists reply_audience jsonb not null default '{}'::jsonb;

notify pgrst, 'reload schema';
