-- =========================================================================
-- Part 58: run the team from WhatsApp.
--
-- A team member connects their own WhatsApp number once, by sending a
-- code to the business number. After that they can type "report",
-- "task Call Sharma ji tomorrow 5pm @Priya", "tasks" or "done 12" to the
-- business number, and the assistant answers.
--
--   team_whatsapp  which WhatsApp number belongs to which team member
--   team_tasks     the tasks, numbered 1, 2, 3 … in each workspace
--   reply_report   the Reports page numbers, now also readable by the
--                  server so a report can be sent on WhatsApp
--
-- Safe to run more than once.
-- =========================================================================

create table if not exists public.team_whatsapp (
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  wa_id text check (wa_id is null or wa_id ~ '^[0-9]{6,15}$'),
  connection_id uuid references public.waba_connections(id) on delete set null,
  link_code text check (link_code is null or link_code ~ '^[0-9]{6}$'),
  link_code_expires_at timestamptz,
  linked_at timestamptz,
  last_inbound_at timestamptz,
  paused_until timestamptz,
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

-- One person per number, and one live code per workspace.
create unique index if not exists team_whatsapp_number_idx
  on public.team_whatsapp(org_id, wa_id) where wa_id is not null;
create unique index if not exists team_whatsapp_code_idx
  on public.team_whatsapp(org_id, link_code) where link_code is not null;

alter table public.team_whatsapp enable row level security;

-- Read by the team; written only by the server, because a number is
-- connected by proving it (sending the code from it), never by typing it.
drop policy if exists team_whatsapp_select on public.team_whatsapp;
create policy team_whatsapp_select on public.team_whatsapp
  for select to authenticated using (public.is_org_member(org_id));
drop policy if exists team_whatsapp_delete on public.team_whatsapp;
create policy team_whatsapp_delete on public.team_whatsapp
  for delete to authenticated
  using (user_id = auth.uid() or public.is_org_admin(org_id));

create table if not exists public.team_tasks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  number integer not null,
  title text not null check (char_length(btrim(title)) between 1 and 300),
  assigned_to uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  due_at timestamptz,
  status text not null default 'open' check (status in ('open', 'done')),
  done_at timestamptz,
  done_by uuid references auth.users(id) on delete set null,
  reminded_at timestamptz,
  source text not null default 'web' check (source in ('web', 'whatsapp')),
  created_at timestamptz not null default now(),
  unique (org_id, number)
);

create index if not exists team_tasks_open_idx
  on public.team_tasks(org_id, status, assigned_to);
create index if not exists team_tasks_due_idx
  on public.team_tasks(due_at) where status = 'open' and reminded_at is null;

-- The short number people type ("done 12"), counted per workspace.
create or replace function public.team_tasks_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.number is null then
    perform pg_advisory_xact_lock(hashtext('team_tasks:' || new.org_id::text));
    select coalesce(max(t.number), 0) + 1 into new.number
      from public.team_tasks t where t.org_id = new.org_id;
  end if;
  return new;
end;
$$;

drop trigger if exists team_tasks_number on public.team_tasks;
create trigger team_tasks_number
  before insert on public.team_tasks
  for each row execute function public.team_tasks_number();

alter table public.team_tasks enable row level security;

drop policy if exists team_tasks_select on public.team_tasks;
create policy team_tasks_select on public.team_tasks
  for select to authenticated using (public.is_org_member(org_id));
drop policy if exists team_tasks_insert on public.team_tasks;
create policy team_tasks_insert on public.team_tasks
  for insert to authenticated with check (public.is_org_member(org_id));
drop policy if exists team_tasks_update on public.team_tasks;
create policy team_tasks_update on public.team_tasks
  for update to authenticated
  using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));
drop policy if exists team_tasks_delete on public.team_tasks;
create policy team_tasks_delete on public.team_tasks
  for delete to authenticated
  using (created_by = auth.uid() or public.is_org_admin(org_id));

-- What was said to the assistant, so a message Meta delivers twice is
-- only acted on once.
create table if not exists public.team_assistant_log (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  wa_message_id text unique,
  direction text not null check (direction in ('in', 'out')),
  body text,
  created_at timestamptz not null default now()
);

create index if not exists team_assistant_log_org_idx
  on public.team_assistant_log(org_id, created_at desc);

alter table public.team_assistant_log enable row level security;

drop policy if exists team_assistant_log_select on public.team_assistant_log;
create policy team_assistant_log_select on public.team_assistant_log
  for select to authenticated using (public.is_org_admin(org_id));

-- The Reports page numbers, readable by the server as well.
create or replace function public.reply_report(
  p_org uuid,
  p_days int default 7,
  p_tz text default 'Asia/Kolkata'
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  v_tz text := coalesce(nullif(trim(p_tz), ''), 'Asia/Kolkata');
  v_days int := greatest(1, least(coalesce(p_days, 7), 180));
  v_since timestamptz;
  v_tracking timestamptz;
  v_result jsonb;
begin
  -- The server asks too, for reports typed on WhatsApp: it reaches the
  -- database as service_role, which has no signed-in person to check.
  if not (public.is_org_member(p_org) or current_user = 'service_role') then
    raise exception 'Not allowed.';
  end if;

  -- An unknown timezone name would stop the whole report.
  if not exists (select 1 from pg_timezone_names where name = v_tz) then
    v_tz := 'Asia/Kolkata';
  end if;

  -- Midnight, in the business's own time, the given number of days back.
  v_since := (date_trunc('day', now() at time zone v_tz) - make_interval(days => v_days - 1))
    at time zone v_tz;

  -- Replies sent from the inbox carry who sent them, from the day that
  -- started. Before it, a reply cannot be told apart from a bot's.
  select min(created_at) into v_tracking
  from public.messages
  where org_id = p_org and direction = 'outbound' and content ? 'sent_by';

  with msgs as (
    select m.id, m.conversation_id, m.direction, m.created_at,
           case when jsonb_typeof(m.content) = 'object' then m.content->>'sent_by' end as sent_by,
           (m.type = 'template' and jsonb_typeof(m.content) = 'object' and m.content ? 'source')
             as broadcast
    from public.messages m
    where m.org_id = p_org
      and m.created_at >= v_since - interval '2 days'
      -- A reaction, an edit or a deleted message is not a question.
      and m.type not in ('reaction', 'revoke', 'edit', 'errors', 'unsupported')
  ),
  ordered as (
    select msgs.*,
           lag(direction) over (partition by conversation_id order by created_at, id) as prev_dir
    from msgs
  ),
  -- A customer turn starts with their first message after ours.
  turns as (
    select conversation_id, created_at as asked_at
    from ordered
    where direction = 'inbound'
      and prev_dir is distinct from 'inbound'
      and created_at >= v_since
  ),
  answered as (
    select t.asked_at, r.created_at as replied_at, r.sent_by,
           extract(epoch from (r.created_at - t.asked_at)) as wait
    from turns t
    left join lateral (
      select o.created_at,
             case when jsonb_typeof(o.content) = 'object' then o.content->>'sent_by' end as sent_by
      from public.messages o
      where o.conversation_id = t.conversation_id
        and o.direction = 'outbound'
        and o.created_at > t.asked_at
        and o.type <> 'reaction'
        -- A broadcast that happens to go out next is not an answer.
        and not (o.type = 'template' and jsonb_typeof(o.content) = 'object' and o.content ? 'source')
      order by o.created_at
      limit 1
    ) r on true
  ),
  stats as (
    select count(*) as turns,
           count(replied_at) as answered,
           percentile_cont(0.5) within group (order by wait) as median_seconds,
           count(*) filter (where wait < 300) as within_5m,
           count(*) filter (where wait < 60) as m1,
           count(*) filter (where wait >= 60 and wait < 300) as m5,
           count(*) filter (where wait >= 300 and wait < 1800) as m30,
           count(*) filter (where wait >= 1800 and wait < 7200) as h2,
           count(*) filter (where wait >= 7200 and wait < 86400) as d1,
           count(*) filter (where wait >= 86400) as over,
           count(*) filter (where wait is null) as none
    from answered
  ),
  sent as (
    select sent_by as user_id, count(*) as replies
    from msgs
    where direction = 'outbound' and sent_by is not null and created_at >= v_since
    group by sent_by
  ),
  firsts as (
    select sent_by as user_id, count(*) as answered,
           percentile_cont(0.5) within group (order by wait) as median_seconds
    from answered
    where sent_by is not null
    group by sent_by
  ),
  team as (
    select coalesce(s.user_id, f.user_id) as user_id,
           coalesce(s.replies, 0) as replies,
           coalesce(f.answered, 0) as answered,
           f.median_seconds
    from sent s
    full join firsts f on f.user_id = s.user_id
  ),
  sources as (
    select count(*) filter (where sent_by is not null) as team,
           count(*) filter (
             where sent_by is null and not broadcast
               and v_tracking is not null and created_at >= v_tracking
           ) as automatic,
           count(*) filter (where broadcast) as broadcast
    from msgs
    where direction = 'outbound' and created_at >= v_since
  ),
  per_day as (
    select (created_at at time zone v_tz)::date as day,
           count(*) filter (where direction = 'inbound') as inbound,
           count(*) filter (where direction = 'outbound') as outbound
    from msgs
    where created_at >= v_since
    group by 1
  ),
  series as (
    select generate_series(
             (v_since at time zone v_tz)::date,
             (now() at time zone v_tz)::date,
             interval '1 day'
           )::date as day
  ),
  -- Open chats whose last real message is the customer's.
  waiting as (
    select c.id as conversation_id, c.channel, c.assigned_to,
           ct.name, ct.wa_id, ct.ig_username,
           last.created_at as last_inbound_at
    from public.conversations c
    left join public.contacts ct on ct.id = c.contact_id
    cross join lateral (
      select m.direction, m.created_at
      from public.messages m
      where m.conversation_id = c.id
        and m.type not in ('reaction', 'revoke', 'edit', 'errors', 'unsupported')
        -- A broadcast sent since does not answer their question.
        and not (m.type = 'template' and jsonb_typeof(m.content) = 'object' and m.content ? 'source')
      order by m.created_at desc
      limit 1
    ) last
    where c.org_id = p_org
      and c.closed_at is null
      and c.last_message_at >= now() - interval '7 days'
      and last.direction = 'inbound'
  )
  select jsonb_build_object(
    'generated_at', now(),
    'since', v_since,
    'tz', v_tz,
    'turns', st.turns,
    'answered', st.answered,
    'median_seconds', st.median_seconds,
    'within_5m', st.within_5m,
    'buckets', jsonb_build_object(
      'm1', st.m1, 'm5', st.m5, 'm30', st.m30, 'h2', st.h2,
      'd1', st.d1, 'over', st.over, 'none', st.none
    ),
    'team', coalesce((select jsonb_agg(to_jsonb(t)) from team t), '[]'::jsonb),
    'sources', jsonb_build_object(
      'team', so.team,
      'automatic', so.automatic,
      'broadcast', so.broadcast,
      'tracking_since', v_tracking
    ),
    'days', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'day', se.day,
                 'inbound', coalesce(p.inbound, 0),
                 'outbound', coalesce(p.outbound, 0)
               ) order by se.day)
      from series se
      left join per_day p on p.day = se.day
    ), '[]'::jsonb),
    -- Still inside WhatsApp's free 24-hour reply window first, the one
    -- closest to closing at the top.
    'waiting', coalesce((
      select jsonb_agg(to_jsonb(w) order by w.closed_window, w.last_inbound_at)
      from (
        select waiting.*, (last_inbound_at < now() - interval '24 hours') as closed_window
        from waiting
        order by (last_inbound_at < now() - interval '24 hours'), last_inbound_at
        limit 15
      ) w
    ), '[]'::jsonb),
    'waiting_total', (select count(*) from waiting)
  )
  into v_result
  from stats st
  cross join sources so;

  return v_result;
end;
$$;

revoke all on function public.reply_report(uuid, int, text) from public, anon;
grant execute on function public.reply_report(uuid, int, text) to authenticated, service_role;

notify pgrst, 'reload schema';
