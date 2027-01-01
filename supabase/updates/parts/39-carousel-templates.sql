-- Catalog templates: the swipeable cards under a WhatsApp message.
--
-- Meta stores the whole thing in the components array it returns, and
-- that is already kept in components_json. These two columns hold the
-- builder's own version of it instead — the picture as a link rather
-- than as an upload handle, and the fields in the shape the form edits.
--
-- Why both: a handle is write-only. Once a carousel is approved, Meta's
-- copy of card one says `header_handle: "4::aW1hZ2Uv..."`, which cannot
-- be shown in a preview, cannot be sent as a picture, and cannot be put
-- back in the form. Without these columns a catalog could be created and
-- then never edited or re-sent — only deleted and retyped.
--
-- Safe to run more than once.

alter table public.message_templates
  add column if not exists cards jsonb not null default '[]'::jsonb;

alter table public.message_templates
  add column if not exists card_buttons jsonb not null default '[]'::jsonb;

-- The one query that needs an index: "which of this workspace's
-- templates are catalogs", for the filter on the Templates screen.
-- Partial, because carousels are a small minority of rows.
create index if not exists message_templates_carousel_idx
  on public.message_templates (org_id)
  where jsonb_array_length(cards) > 0;

-- PostgREST caches the table shape. Without this the new columns are
-- invisible to the app until the API restarts on its own, and every
-- write naming them fails with "column not found in schema cache".
notify pgrst, 'reload schema';
