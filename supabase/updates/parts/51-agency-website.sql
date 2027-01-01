-- =====================================================================
-- Agency website editor
-- =====================================================================
--
-- Each agency can now change every word on its own public website —
-- the top banner, the headline, features, steps, industries, reviews,
-- pricing words, questions and the footer — and pick a second colour.
--
-- One row per part of the page, per agency. Anyone may read it, because
-- it is the agency's public website. Only the server writes it, after
-- checking the person saving owns that agency.
--
-- Safe to run more than once.

create table if not exists public.brand_site_content (
  brand_id uuid not null references public.brands (id) on delete cascade,
  key text not null,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  primary key (brand_id, key)
);

alter table public.brand_site_content enable row level security;

drop policy if exists brand_site_content_select on public.brand_site_content;
create policy brand_site_content_select on public.brand_site_content
  for select to anon, authenticated
  using (true);

-- A second colour for the gradients on the agency's public site.
-- Blank means it is worked out from the first.
alter table public.brands
  add column if not exists accent2_hex text not null default '';

notify pgrst, 'reload schema';
