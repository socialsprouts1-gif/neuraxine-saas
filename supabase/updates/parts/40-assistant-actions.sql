-- Letting an AI assistant do things, not only say them.
--
-- Two capabilities, each off by default. Off by default matters: an
-- assistant that silently started booking appointments after a deploy
-- would be putting strangers in a real diary.
--
--   can_book       — offers the free times from Appointments and books
--                    one when the customer picks it. The booking lands
--                    in meetings like any other, so it shows on the
--                    Appointments screen, sends the usual confirmation
--                    and reminder, and pushes to Google Calendar when
--                    that integration is connected.
--
--   can_save_notes — writes what the customer told it onto their contact
--                    record, and to the Google Sheets integration when
--                    one is set up. One row per customer, found by phone
--                    number, which is what that integration already does
--                    for contacts and messages.
--
--   note_fields    — the column names the business wants. Empty means
--                    the assistant picks its own, which over a hundred
--                    conversations produces "budget", "Budget" and
--                    "budget_range" as three different columns.
--
-- Safe to run more than once.

alter table public.ai_assistants
  add column if not exists can_book boolean not null default false;

alter table public.ai_assistants
  add column if not exists can_save_notes boolean not null default false;

alter table public.ai_assistants
  add column if not exists note_fields text[] not null default '{}';

-- What an assistant recorded, and when. The contact row holds the
-- current value; this holds how it got there, which is the difference
-- between "Priya is in Pune" and "Priya said she was in Pune on the 5th
-- of December, in this conversation".
create table if not exists public.assistant_notes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  assistant_id uuid references public.ai_assistants(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete cascade,
  wa_id text not null,
  fields jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists assistant_notes_org_created_idx
  on public.assistant_notes (org_id, created_at desc);

create index if not exists assistant_notes_contact_idx
  on public.assistant_notes (contact_id);

alter table public.assistant_notes enable row level security;

drop policy if exists assistant_notes_select on public.assistant_notes;
create policy assistant_notes_select on public.assistant_notes
  for select using (is_org_member(org_id));

-- Written by the runner through the service role, never by a browser.
-- No insert or update policy, deliberately: nothing in the app should be
-- editing what a customer was recorded as having said.
drop policy if exists assistant_notes_delete on public.assistant_notes;
create policy assistant_notes_delete on public.assistant_notes
  for delete using (is_org_member(org_id));

notify pgrst, 'reload schema';
