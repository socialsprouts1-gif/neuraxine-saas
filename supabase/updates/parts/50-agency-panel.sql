-- 50: The agency panel — each white-label agency runs its own clients.
--
-- An agency gets its own plans and coupons (its prices, for its clients),
-- takes its clients' payments on its own gateway, and is billed by the
-- platform: a yearly fee plus a fee per client.
--
-- Platform plans and coupons keep brand_id null, so nothing the platform
-- already sells changes.
--
-- Safe to run more than once.

-- An agency's own plans and coupons. Null = the platform's.
alter table public.plans
  add column if not exists brand_id uuid references public.brands (id) on delete cascade;
create index if not exists plans_brand_idx on public.plans (brand_id);

alter table public.coupons
  add column if not exists brand_id uuid references public.brands (id) on delete cascade;
create index if not exists coupons_brand_idx on public.coupons (brand_id);

-- Where the agency's clients pay: one of the agency's own workspaces, and
-- the gateway connected on it under Integrations.
alter table public.brands
  add column if not exists payment_org_id uuid references public.organizations (id) on delete set null;
alter table public.brands
  add column if not exists payment_provider text not null default '';

-- What the platform charges the agency. In paise.
alter table public.brands
  add column if not exists per_client_fee_cents integer not null default 20000
    check (per_client_fee_cents >= 0);
alter table public.brands
  add column if not exists yearly_fee_cents integer not null default 1500000
    check (yearly_fee_cents >= 0);
-- The yearly fee is paid up to this day. Null = not paid yet.
alter table public.brands
  add column if not exists paid_until date;
-- Per-client fees settled up to this day.
alter table public.brands
  add column if not exists clients_paid_until date;
alter table public.brands
  add column if not exists billing_note text not null default '';

notify pgrst, 'reload schema';
