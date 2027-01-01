-- The WhatsApp sales funnel: NeuraChat selling itself to local businesses.
--
-- A lead is a contact in the platform workspace (the one that owns the
-- sales number), so the chat, the opt-out and the team's replies all live
-- in the ordinary inbox. These tables hold only what the inbox has no
-- column for: the business we looked up, where the lead is in the funnel,
-- the report image, and the follow-ups waiting to go out.
--
-- Money is not here either. The ₹100 trial is a guest_checkouts row, paid
-- through the platform gateway and claimed with the same /auth/register
-- link a pricing-page purchase uses.
--
-- Server-only: RLS is on and only platform admins can read. The engine
-- uses the service role.

create table if not exists public.funnel_leads (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  wa_phone text not null,

  place_id text,
  business_name text,
  category text,
  segment text,
  city text,
  address text,
  rating numeric(2,1),
  review_count integer,
  hours jsonb,
  website text,

  opt_in_source text,
  opt_in_text text,
  opt_in_at timestamptz,
  opt_in_ip text,
  entry_point text check (entry_point in ('ctwa','form','qr','instagram','sales','referral','direct')),
  ref_code text,
  ctwa_referral jsonb,

  stage text not null default 'new' check (stage in (
    'new','report_sent','report_seen','pitched','demo_tried','priced',
    'link_sent','paid','payment_failed','onboarding','human','stopped'
  )),
  awaiting text,
  lookup_attempts integer not null default 0,
  locale text not null default 'en',
  free_window_until timestamptz,
  followups_paused boolean not null default false,
  assigned_rep text,

  checkout_id uuid references public.guest_checkouts(id) on delete set null,
  checkout_url text,
  checkout_expires_at timestamptz,
  link_opened_at timestamptz,
  failure_notified_at timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (org_id, contact_id)
);

create index if not exists funnel_leads_stage_idx on public.funnel_leads (stage);
create index if not exists funnel_leads_checkout_idx on public.funnel_leads (checkout_id);

create table if not exists public.funnel_assets (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.funnel_leads(id) on delete cascade,
  kind text not null check (kind in ('report','mockup','video')),
  url text,
  storage_path text,
  status text not null default 'pending' check (status in ('pending','ready','failed')),
  error text,
  created_at timestamptz not null default now(),
  unique (lead_id, kind)
);

create table if not exists public.funnel_followups (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.funnel_leads(id) on delete cascade,
  step text not null check (step in ('F1','F2','F3','LINK_NUDGE','TRIAL_RENEWAL')),
  due_at timestamptz not null,
  template_name text,
  sent_at timestamptz,
  cancelled boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists funnel_followups_due_idx
  on public.funnel_followups (due_at)
  where sent_at is null and not cancelled;

-- A trial checkout is a fixed number of days, not the plan's month or
-- year. Null for every ordinary pricing-page purchase.
alter table public.guest_checkouts
  add column if not exists period_days integer check (period_days is null or period_days > 0);

comment on column public.guest_checkouts.period_days is
  'Set by the WhatsApp funnel for its ₹100 trial: the subscription runs this many days, with no sign-up bonus. Null = the plan''s own interval.';

create or replace function public.funnel_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists funnel_leads_updated_at on public.funnel_leads;
create trigger funnel_leads_updated_at
  before update on public.funnel_leads
  for each row execute function public.funnel_touch_updated_at();

alter table public.funnel_leads enable row level security;
alter table public.funnel_assets enable row level security;
alter table public.funnel_followups enable row level security;

drop policy if exists funnel_leads_admin_read on public.funnel_leads;
create policy funnel_leads_admin_read on public.funnel_leads
  for select to authenticated using (public.is_platform_admin());

drop policy if exists funnel_assets_admin_read on public.funnel_assets;
create policy funnel_assets_admin_read on public.funnel_assets
  for select to authenticated using (public.is_platform_admin());

drop policy if exists funnel_followups_admin_read on public.funnel_followups;
create policy funnel_followups_admin_read on public.funnel_followups
  for select to authenticated using (public.is_platform_admin());

-- Report images. Public so Meta can fetch them by URL; the paths are
-- random, and no select policy is added, so the bucket cannot be listed.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('funnel-assets', 'funnel-assets', true, 5242880, array['image/png','image/jpeg','video/mp4'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

notify pgrst, 'reload schema';
