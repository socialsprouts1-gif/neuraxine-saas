-- =====================================================================
-- AI agent that texts like a person
-- =====================================================================
--
-- Three new switches on each AI agent, all off until somebody turns them
-- on, and room for more than one photo on a product.
--
--   human_style       — short lines, up to three messages in a row, the
--                       typing dots, and a pause before each message
--   react_with_emoji  — now and then reacts to a customer's message with
--                       an emoji (👍 🙏 ❤️ …) the way people do
--   can_send_photos   — when a customer asks about an item, sends its
--                       photos with the details under them, from Products
--   products.photo_urls — the photos after the main one, in order
--
-- Safe to run more than once.

alter table public.ai_assistants
  add column if not exists human_style boolean not null default false;

alter table public.ai_assistants
  add column if not exists react_with_emoji boolean not null default false;

alter table public.ai_assistants
  add column if not exists can_send_photos boolean not null default false;

alter table public.products
  add column if not exists photo_urls text[] not null default '{}';

notify pgrst, 'reload schema';
