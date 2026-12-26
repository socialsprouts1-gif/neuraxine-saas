-- 48: The AI assistant's own photos and videos.
--
-- Named sets (a showroom video, a price list) the assistant sends when a
-- customer asks, uploaded from the gallery or a Google Drive link — no
-- product needed. Stored on the assistant, so it is covered by the same
-- row security as everything else about it.
--
-- Safe to run more than once.

alter table public.ai_assistants
  add column if not exists media_library jsonb not null default '[]'::jsonb;

notify pgrst, 'reload schema';
