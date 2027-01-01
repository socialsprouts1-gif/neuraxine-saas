-- Team & Tasks, second round.
--
-- Tasks go in boxes (Sales, Marketing, Content, Meetings…), can be marked
-- urgent, and can repeat every day, week or month. The assistant can go
-- through a person's tasks one at a time with Done / Later / Need help
-- buttons, which needs a small queue per person. Team members can punch
-- in and out from WhatsApp, and owners get an evening wrap-up.
--
-- Safe to run more than once.

alter table public.team_tasks
  add column if not exists category text not null default 'other',
  add column if not exists priority text not null default 'normal',
  add column if not exists repeat text,
  add column if not exists help_requested_at timestamptz;

alter table public.team_tasks drop constraint if exists team_tasks_category_check;
alter table public.team_tasks add constraint team_tasks_category_check
  check (category in ('sales', 'marketing', 'content', 'meeting', 'support', 'accounts', 'operations', 'other'));
alter table public.team_tasks drop constraint if exists team_tasks_priority_check;
alter table public.team_tasks add constraint team_tasks_priority_check
  check (priority in ('urgent', 'normal'));
alter table public.team_tasks drop constraint if exists team_tasks_repeat_check;
alter table public.team_tasks add constraint team_tasks_repeat_check
  check (repeat is null or repeat in ('daily', 'weekly', 'monthly'));

create index if not exists team_tasks_category_idx
  on public.team_tasks(org_id, category) where status = 'open';

-- The one-by-one round: the tasks still to ask about, in order, and how
-- many the round started with, for "Task 3 of 12".
alter table public.team_whatsapp
  add column if not exists checkin_queue uuid[] not null default '{}',
  add column if not exists checkin_total integer not null default 0,
  add column if not exists checkin_done integer not null default 0,
  add column if not exists digest boolean not null default true,
  add column if not exists digest_sent_on date;

-- Attendance: one row per person per local day.
create table if not exists public.team_attendance (
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  in_at timestamptz not null default now(),
  out_at timestamptz,
  source text not null default 'whatsapp' check (source in ('web', 'whatsapp')),
  primary key (org_id, user_id, day),
  check (out_at is null or out_at >= in_at)
);

create index if not exists team_attendance_day_idx on public.team_attendance(org_id, day);

alter table public.team_attendance enable row level security;

-- Everyone sees their own; owners and admins see the whole team. Writes
-- come from the server only, so nobody can back-date their own hours.
drop policy if exists team_attendance_select on public.team_attendance;
create policy team_attendance_select on public.team_attendance
  for select to authenticated
  using (user_id = auth.uid() or public.is_org_admin(org_id));

grant select on public.team_attendance to authenticated;
grant all on public.team_attendance to service_role;

notify pgrst, 'reload schema';
