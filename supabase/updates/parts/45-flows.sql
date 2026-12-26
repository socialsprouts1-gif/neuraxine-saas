-- =====================================================================
-- Flows: automations that start from an event
-- =====================================================================
--
-- The chatbot answers messages. A flow starts from something that
-- happened: somebody tapped a click-to-WhatsApp ad, commented on a post,
-- replied to a story, submitted a form, paid, placed an order, or another
-- system called the flow's own web address. From there it runs a chain
-- of steps — send a template, tag the contact, wait a day, call an API,
-- split the audience — and writes down every step it took.
--
-- Three tables:
--   workflows          the flow itself: its trigger and its steps
--   workflow_runs      one row per time a flow started, with its log, and
--                      where it is waiting when a step says "wait a day"
--   workflow_counters  numbers a flow keeps, for "every 10th buyer gets a
--                      coupon" without counting runs by hand

create table if not exists public.workflows (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null default 'Untitled flow',
  description text not null default '',
  -- What starts it, copied out of the graph so the webhook can find the
  -- flows listening for an event with one indexed query.
  trigger_type text not null default 'inbound_webhook',
  trigger_config jsonb not null default '{}'::jsonb,
  -- The steps and the lines between them, as the builder draws them.
  graph jsonb not null default '{"nodes": [], "edges": []}'::jsonb,
  is_active boolean not null default false,
  -- The secret part of the flow's own web address, for the inbound
  -- webhook trigger. Unguessable, and replaceable if it leaks.
  hook_token text unique,
  last_run_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists workflows_org_idx on public.workflows (org_id, created_at desc);
create index if not exists workflows_listening_idx
  on public.workflows (org_id, trigger_type)
  where is_active;

create table if not exists public.workflow_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  trigger_type text not null,
  -- The event's own id (a message, a comment, an order). Webhooks are
  -- redelivered, and the unique index below turns a second delivery into
  -- a conflict instead of a second run that messages the customer twice.
  dedupe_key text,
  contact_id uuid references public.contacts(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  status text not null default 'running'
    check (status in ('running', 'waiting', 'completed', 'failed', 'stopped')),
  -- Where a waiting run picks up, and when.
  current_node text,
  resume_at timestamptz,
  -- What the steps can read: the event, the contact, saved values.
  variables jsonb not null default '{}'::jsonb,
  -- Who to answer and on which account: the WhatsApp number, the
  -- Instagram account, the comment a reply goes under.
  context jsonb not null default '{}'::jsonb,
  -- One entry per step taken, in order, in words.
  steps jsonb not null default '[]'::jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);

create unique index if not exists workflow_runs_dedupe_idx
  on public.workflow_runs (workflow_id, dedupe_key)
  where dedupe_key is not null;
create index if not exists workflow_runs_flow_idx
  on public.workflow_runs (workflow_id, created_at desc);
create index if not exists workflow_runs_due_idx
  on public.workflow_runs (resume_at)
  where status = 'waiting';

create table if not exists public.workflow_counters (
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  value bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (workflow_id, name)
);

-- Adding one to a counter and reading the new value, in one step, so two
-- runs at the same moment cannot both be "the 10th".
create or replace function public.bump_workflow_counter(
  p_workflow_id uuid,
  p_org_id uuid,
  p_name text
)
returns bigint
language sql
as $$
  insert into public.workflow_counters as c (workflow_id, org_id, name, value)
  values (p_workflow_id, p_org_id, p_name, 1)
  on conflict (workflow_id, name)
  do update set value = c.value + 1, updated_at = now()
  returning c.value;
$$;

-- Only the service role runs flows, so only it may count.
revoke all on function public.bump_workflow_counter(uuid, uuid, text) from public, anon, authenticated;

alter table public.workflows enable row level security;
alter table public.workflow_runs enable row level security;
alter table public.workflow_counters enable row level security;

drop policy if exists "members manage their flows" on public.workflows;
create policy "members manage their flows" on public.workflows
  for all to authenticated
  using (public.is_org_member(org_id) or public.is_platform_admin())
  with check (public.is_org_member(org_id) or public.is_platform_admin());

-- Runs are written by the flow engine with the service role. Members read
-- them, and may stop one; nobody edits a run's history from the app.
drop policy if exists "members read their flow runs" on public.workflow_runs;
create policy "members read their flow runs" on public.workflow_runs
  for select to authenticated
  using (public.is_org_member(org_id) or public.is_platform_admin());

drop policy if exists "members stop their flow runs" on public.workflow_runs;
create policy "members stop their flow runs" on public.workflow_runs
  for update to authenticated
  using (public.is_org_member(org_id) or public.is_platform_admin())
  with check (public.is_org_member(org_id) or public.is_platform_admin());

drop policy if exists "members read their flow counters" on public.workflow_counters;
create policy "members read their flow counters" on public.workflow_counters
  for select to authenticated
  using (public.is_org_member(org_id) or public.is_platform_admin());

drop policy if exists "members reset their flow counters" on public.workflow_counters;
create policy "members reset their flow counters" on public.workflow_counters
  for delete to authenticated
  using (public.is_org_member(org_id) or public.is_platform_admin());

notify pgrst, 'reload schema';
