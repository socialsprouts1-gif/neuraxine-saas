-- Neura Chat — the latest database updates
--
-- Paste the whole file into the Supabase SQL editor and press Run.
--
-- Safe to run more than once. Every statement either creates something
-- only if it is missing, replaces a function outright, or drops a policy
-- before recreating it — so running this twice changes nothing the second
-- time, and running it when you are already up to date is a no-op.
--
-- Run it top to bottom in one go. The sections are in dependency order.
--
-- What is in here, newest last:
--
--   1. Seven-day trial                  — the trial length every new
--                                         workspace gets
--   2. Platform admin sees every org    — admin screens could only see
--                                         workspaces you belong to
--   3. Email transport columns          — records how each message was
--                                         sent and as whom
--   4. Email opt-outs                   — the unsubscribe list, needed
--                                         before unsubscribe links work
--   5. Meetings + scheduled messages    — meeting platform and link, and
--                                         the queue for messages written
--                                         now and sent later
--   6. Group sending                    — a default number per group and
--                                         a record of what was sent
--   7. Group icons and key contacts     — a picture on each group, and
--                                         a role marking who speaks for it
--   8. Invoice delivery                — records whether an invoice
--                                         reached the customer, and the
--                                         number it is sent from
--   9. Form number                      — which number a WhatsApp form
--                                         is created on
--  10. Shiprocket orders               — structured shipping address and
--                                         what Shiprocket sends back
--  11. Shipment documents              — label, invoice and pickup
--  12. FAQ number                      — which number each FAQ answers on
--  13. Cart checkout                   — ask for the money when a cart
--                                         arrives, instead of waiting for
--                                         somebody to press a button
--  14. Guest checkout                  — paying from the pricing page
--                                         before there is an account to
--                                         pay for
--  15. Plan limits                     — unlimited messages and contacts;
--                                         the WhatsApp number count is
--                                         what the tiers differ on
--  16. Sign-up codes                   — a WhatsApp code that proves the
--                                         number somebody signs up with
--                                         is really theirs
--  17. Drip campaigns                  — follow-up sequences people join
--                                         one at a time and walk through
--                                         on their own clock
--  18. Agent persona                   — the language an AI agent answers
--                                         in, and how it speaks
--  19. Message wallet                  — money in, and what each template
--                                         send takes off the balance
--  20. Email templates and audiences   — what the automatic messages say,
--                                         which of them send at all, and
--                                         named groups to write to
--  21. Site analytics                  — what visitors do before they
--                                         become customers, with no IP
--                                         address and nothing typed
--  22. Instagram                       — direct messages and comment
--                                         replies, through the same
--                                         automation as WhatsApp
--  23. Instagram automations           — buttons on a message, a gate
--                                         that asks for a follow first,
--                                         email capture, and counters
--                                         that say what each one did
--  24. Instagram's second id           — the id messaging webhooks use,
--                                         without which a direct message
--                                         never finds its workspace
--  25. Instagram accounts per plan     — one, two or three, so the tiers
--                                         differ by something again
--  26. Instagram follow-up message     — a second message a few minutes
--                                         later, which is where most
--                                         replies actually come from
--  27. Appointment journeys            — a sequence that starts when a
--                                         booking is made, finished,
--                                         cancelled or missed
--  28. White label                     — agency front doors: a domain,
--                                         a name and a logo in front of
--                                         the same backend
--  29. Events                          — another system (a till, a
--                                         booking panel, a CRM) drives
--                                         the automations over HTTP
--  30. Staff links                     — a no-login page where staff tap
--                                         what happened, for a business
--                                         with no software of its own
--  31. Instagram sending limits        — a cap per hour and per day, and
--                                         one switch that stops every
--                                         automation on an account
--  32. A lock for scheduled runs       — so the new every-minute
--                                         heartbeat cannot send the same
--                                         reminder or broadcast twice
--  33. New-booking alerts              — an email when a customer books
--                                         itself in on WhatsApp
--  34. Templates on scheduled messages — so a message scheduled for next
--                                         week can actually be delivered
--  35. Campaign analytics              — delivered, read and replied per
--                                         recipient, and why each failure
--                                         failed, in plain words
--  36. Campaign progress view          — the counts the broadcast screen
--                                         reads, in one query instead of
--                                         one per campaign
--  37. Catalog templates               — the swipeable product cards
--                                         under a WhatsApp message, and
--                                         the pictures they show
--  38. What an AI assistant may do     — booking appointments, and
--                                         keeping notes of what the
--                                         customer told it
--  39. A faster inbox                  — one row per conversation for
--                                         the preview lines, instead of
--                                         six hundred messages a click
--  40. Wallet repair                   — converts a wallet created
--                                         before the unit changed, so
--                                         top-ups and charges work again
--  41. WhatsApp sales funnel           — leads, report images and
--                                         follow-ups for NeuraChat selling
--                                         itself, and a fixed-length ₹100
--                                         trial on guest checkouts
--  42. AI credits                      — an allowance of AI replies each
--                                         workspace may spend on the
--                                         platform's own AI key, and the
--                                         meter that counts it
--  43. Flows                           — automations that start from an
--                                         ad click, a comment, a form, a
--                                         payment or a web address, with
--                                         a log of every step they took
--  44. Flow questions                  — keeps "is a flow waiting for this
--                                         customer's answer?" quick
--
-- Every one of them is included whether or not you have run it before.
-- They are harmless to re-run, so it does not matter which you got to.



-- =====================================================================
-- 20260922090000_trial_seven_days.sql
-- =====================================================================

-- The free trial is seven days.
--
-- It was seeded at fourteen and the number was also written into five
-- files as a fallback. Those now read a single constant, and this brings
-- the stored setting in line with it — a default that disagrees with
-- itself is worse than a wrong one, because the banner counts down from a
-- different number than the welcome email promised and neither matches
-- what the database actually gave.
--
-- Only the setting changes. Workspaces already trialling keep the end date
-- they were given: shortening somebody's trial underneath them, for a
-- change they never asked for, is not a default change — it is taking
-- something back.

update public.platform_settings
set value = jsonb_set(coalesce(value, '{}'::jsonb), '{trial_days}', '7'::jsonb),
    updated_at = now()
where key = 'billing';

insert into public.platform_settings (key, value, description)
values ('billing', '{"trial_days":7}'::jsonb, 'Length of the free trial given to a new workspace, in days')
on conflict (key) do nothing;

notify pgrst, 'reload schema';


-- =====================================================================
-- 20260923090000_platform_admin_workspaces.sql
-- =====================================================================

-- A platform admin can see and administer every workspace.
--
-- organizations and org_members were the only two tables left whose
-- policies read `is_org_member` / `is_org_admin` with no platform-admin
-- exception. Every other tenant table already has one. The effect was that
-- the admin panel showed staff their own workspaces and nobody else's:
-- /admin/organizations listed the handful the admin happened to belong to,
-- so three fresh signups appeared to have created nothing at all.
--
-- The writes failed worse than the reads. Postgres does not error on an
-- UPDATE whose rows are filtered out by RLS — it reports zero rows changed,
-- which PostgREST returns as success. So changing somebody's role, editing
-- feature overrides and suspending a workspace all came back with a green
-- confirmation and changed nothing. "It is not changing" with no error on
-- screen is exactly what that looks like from the outside.

drop policy if exists organizations_select on public.organizations;
create policy organizations_select on public.organizations
  for select to authenticated
  using (public.is_org_member(id) or public.is_platform_admin());

drop policy if exists organizations_update on public.organizations;
create policy organizations_update on public.organizations
  for update to authenticated
  using (public.is_org_admin(id) or public.is_platform_admin())
  with check (public.is_org_admin(id) or public.is_platform_admin());

drop policy if exists org_members_select on public.org_members;
create policy org_members_select on public.org_members
  for select to authenticated
  using (public.is_org_member(org_id) or public.is_platform_admin());

drop policy if exists org_members_insert on public.org_members;
create policy org_members_insert on public.org_members
  for insert to authenticated
  with check (public.is_org_admin(org_id) or public.is_platform_admin());

drop policy if exists org_members_update on public.org_members;
create policy org_members_update on public.org_members
  for update to authenticated
  using (public.is_org_admin(org_id) or public.is_platform_admin())
  with check (public.is_org_admin(org_id) or public.is_platform_admin());

drop policy if exists org_members_delete_admin on public.org_members;
create policy org_members_delete_admin on public.org_members
  for delete to authenticated
  using (public.is_org_admin(org_id) or public.is_platform_admin());

-- ---------------------------------------------------------------------

-- What role the person who creates a workspace is given.
--
-- Settable, because it is a policy decision rather than a fact about the
-- software. It defaults to owner, and that default is deliberate: owner and
-- admin are the roles that may connect a WhatsApp number, open billing,
-- manage integrations and invite anybody. A workspace whose only member is
-- a plain member cannot be set up by the person who just signed up for it —
-- they would have to ask support before they could send a single message,
-- which is a strange way to start a seven-day trial.
--
-- Change it from Admin → Settings → New signups when that is what you want.
create or replace function public.signup_role()
returns text
language sql
security definer
stable
set search_path = public
as $$
  select coalesce(
    (select value ->> 'default_role'
       from public.platform_settings
      where key = 'signups'
        and value ->> 'default_role' in ('owner', 'admin', 'member')),
    'owner'
  );
$$;

grant execute on function public.signup_role() to authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  new_org_id uuid;
  org_name text;
begin
  org_name := coalesce(
    new.raw_user_meta_data ->> 'org_name',
    new.raw_user_meta_data ->> 'full_name',
    split_part(new.email, '@', 1),
    'My Organization'
  );

  insert into public.organizations (name)
  values (org_name)
  returning id into new_org_id;

  insert into public.org_members (org_id, user_id, role)
  values (new_org_id, new.id, public.signup_role());

  insert into public.profiles (user_id, email, full_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (user_id) do nothing;

  insert into public.subscriptions (org_id, status, current_period_start, current_period_end)
  values (
    new_org_id,
    'trialing',
    now(),
    now() + make_interval(days => public.trial_days())
  )
  on conflict (org_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- The repair path gives the same role as the signup trigger, so which of
-- the two happened to create a workspace is not something anybody can tell
-- from the outside.
create or replace function public.provision_org_for_user(
  target_user uuid,
  org_name text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  existing uuid;
  created uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(target_user::text, 0));

  select org_id into existing
  from public.org_members
  where user_id = target_user
  order by created_at
  limit 1;

  if existing is not null then
    return existing;
  end if;

  insert into public.organizations (name)
  values (coalesce(nullif(btrim(org_name), ''), 'My Organization'))
  returning id into created;

  insert into public.org_members (org_id, user_id, role)
  values (created, target_user, public.signup_role());

  insert into public.subscriptions (org_id, status, current_period_start, current_period_end)
  values (
    created,
    'trialing',
    now(),
    now() + make_interval(days => public.trial_days())
  )
  on conflict (org_id) do nothing;

  return created;
end;
$$;

revoke all on function public.provision_org_for_user(uuid, text) from public;
revoke all on function public.provision_org_for_user(uuid, text) from anon, authenticated;

notify pgrst, 'reload schema';


-- =====================================================================
-- 20260924090000_email_transport.sql
-- =====================================================================

-- Record how each message was sent, and as whom.
--
-- The log could say a message was accepted and nothing else. When one was
-- accepted and never arrived, the two facts that decide why — which
-- transport carried it, and what from address it claimed — were exactly
-- the two the log did not keep. A message sent through one provider while
-- claiming to come from another provider's domain fails DMARC at the
-- receiving server: accepted, then filed as spam or dropped. From the
-- sending end that is indistinguishable from a message that arrived.

alter table email_log
  add column if not exists transport text,
  add column if not exists from_email text;

comment on column email_log.transport is
  'resend or smtp: which way this message left';
comment on column email_log.from_email is
  'The from address claimed, which is what DMARC is checked against';

notify pgrst, 'reload schema';


-- =====================================================================
-- 20260925090000_email_optouts.sql
-- =====================================================================

-- People who have asked not to receive the nudges.
--
-- Needed before a List-Unsubscribe header can honestly be put on a
-- message: claiming one-click unsubscribe and then carrying on sending is
-- worse than not offering it, and Gmail checks by sending the request.
--
-- Account mail is deliberately not covered. A receipt, a welcome and a
-- "your subscription ended" are things that happened to somebody's
-- account, and suppressing those would hide money moving.

create table if not exists email_optouts (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  -- Kept for support ("who unsubscribed and when"), and null when somebody
  -- unsubscribes from a link without us knowing which workspace they are.
  org_id uuid references organizations(id) on delete set null,
  source text not null default 'link',
  created_at timestamptz not null default now()
);

-- Lowercased, so Foo@x.com and foo@x.com cannot both be on the list with
-- only one of them ever matching.
create unique index if not exists email_optouts_email_idx
  on email_optouts (lower(email));

alter table email_optouts enable row level security;

-- Written by the unsubscribe route and read by the sender, both of which
-- use the service role. No tenant has a reason to read this through the
-- API, and it holds addresses belonging to other workspaces.
drop policy if exists "email_optouts service only" on email_optouts;
create policy "email_optouts service only" on email_optouts
  for all using (false) with check (false);

notify pgrst, 'reload schema';


-- =====================================================================
-- 20260926090000_meetings_and_scheduled_messages.sql
-- =====================================================================

-- Meetings that say where they are, and messages that go out later.
--
-- Two changes that belong together because they are the same idea: a
-- commitment made now that has to reach the customer at the right moment.

-- ---------------------------------------------------------------------
-- Meetings: where it happens, on which number, and whether the customer
-- has been told.
-- ---------------------------------------------------------------------

alter table public.meetings
  -- google_meet, zoom, calendly, phone, in_person, other. Text rather than
  -- an enum so adding one is a deploy, not a migration and a deploy.
  add column if not exists platform text,
  -- The joining link. Separate from `location`, which is free text and is
  -- what somebody types for an office address.
  add column if not exists meeting_url text,
  -- Which WhatsApp number the confirmation goes out on. A workspace with
  -- two numbers has two, and a confirmation arriving from the one the
  -- customer has never messaged reads as a scam.
  add column if not exists connection_id uuid references public.waba_connections(id) on delete set null,
  add column if not exists confirmation_sent_at timestamptz,
  add column if not exists confirmation_error text;

comment on column public.meetings.platform is
  'Where the meeting happens: google_meet, zoom, calendly, phone, in_person, other';
comment on column public.meetings.meeting_url is
  'The joining link, when the platform has one';

-- ---------------------------------------------------------------------
-- Scheduled messages
-- ---------------------------------------------------------------------

-- Writing a message now and having it delivered later.
--
-- The case this exists for: a follow-up that should land tomorrow morning,
-- written today because tomorrow morning is not a time anybody is
-- reliably at a keyboard.
--
-- Deliberately its own table rather than a campaign of one. A campaign
-- carries an audience, a template and a dispatch policy; this carries one
-- message to one person at one time, and modelling it as a campaign would
-- mean every screen about campaigns had to explain the degenerate case.
create table if not exists public.scheduled_messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  -- Kept alongside contact_id: a contact deleted between scheduling and
  -- sending should not silently turn into a message with no recipient.
  wa_id text not null,
  connection_id uuid references public.waba_connections(id) on delete set null,
  body text not null,
  send_at timestamptz not null,
  -- pending, sent, failed, cancelled
  status text not null default 'pending',
  sent_at timestamptz,
  error text,
  wa_message_id text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The sweep asks "what is due, across every workspace" on every run.
create index if not exists scheduled_messages_due_idx
  on public.scheduled_messages (status, send_at)
  where status = 'pending';

create index if not exists scheduled_messages_org_idx
  on public.scheduled_messages (org_id, send_at desc);

alter table public.scheduled_messages enable row level security;

drop policy if exists scheduled_messages_select on public.scheduled_messages;
create policy scheduled_messages_select on public.scheduled_messages
  for select to authenticated using (public.is_org_member(org_id));

drop policy if exists scheduled_messages_insert on public.scheduled_messages;
create policy scheduled_messages_insert on public.scheduled_messages
  for insert to authenticated with check (public.is_org_member(org_id));

drop policy if exists scheduled_messages_update on public.scheduled_messages;
create policy scheduled_messages_update on public.scheduled_messages
  for update to authenticated
  using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));

drop policy if exists scheduled_messages_delete on public.scheduled_messages;
create policy scheduled_messages_delete on public.scheduled_messages
  for delete to authenticated using (public.is_org_member(org_id));

notify pgrst, 'reload schema';


-- =====================================================================
-- 20260927090000_group_sending.sql
-- =====================================================================

-- A default number for a group, and a record of what was sent to it.
--
-- A group here is a named segment of contacts, not a WhatsApp group.
-- Meta's Cloud API has no group endpoints at all — groups exist only in
-- the consumer and Business apps, and every tool that claims otherwise is
-- driving an unofficial library that gets numbers banned. So a "broadcast"
-- is one message to each member, sent individually, which is also what
-- reaches people who have muted a group.

alter table public.contact_groups
  -- Which number this segment is usually messaged from. A default rather
  -- than a constraint: the same people can be written to from either
  -- number, and the picker on the send still decides.
  add column if not exists connection_id uuid references public.waba_connections(id) on delete set null;

comment on column public.contact_groups.connection_id is
  'Default WhatsApp number for broadcasts to this group. Not a WhatsApp group — no such API exists.';

-- What went out to a group, so a second look answers "did I already send
-- this" without counting rows in the message log.
create table if not exists public.group_broadcasts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  group_id uuid not null references public.contact_groups(id) on delete cascade,
  connection_id uuid references public.waba_connections(id) on delete set null,
  body text not null,
  sent_count integer not null default 0,
  skipped_count integer not null default 0,
  failed_count integer not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists group_broadcasts_group_idx
  on public.group_broadcasts (group_id, created_at desc);

alter table public.group_broadcasts enable row level security;

drop policy if exists group_broadcasts_select on public.group_broadcasts;
create policy group_broadcasts_select on public.group_broadcasts
  for select to authenticated using (public.is_org_member(org_id));

drop policy if exists group_broadcasts_insert on public.group_broadcasts;
create policy group_broadcasts_insert on public.group_broadcasts
  for insert to authenticated with check (public.is_org_member(org_id));

notify pgrst, 'reload schema';


-- =====================================================================
-- Done. Reload the app and the new screens will be there.
-- =====================================================================


-- =====================================================================
-- 20260928090000_group_identity.sql
-- =====================================================================

-- A group you can recognise, and the people in it who speak for the rest.
--
-- Still not a WhatsApp group. Meta's Cloud API has no group endpoints,
-- so nothing here creates one and nothing posts into one. What these
-- columns do is make a list of customers usable: a picture so a wall of
-- grey rows can be scanned, and a role so the two people who matter in a
-- group of two hundred can be told first.

alter table public.contact_groups
  -- One emoji. Rendered on a tile tinted with the group's colour when
  -- there is no uploaded logo.
  add column if not exists icon text,
  -- An https URL, usually a file uploaded to the media bucket. Takes
  -- precedence over the icon when both are set.
  add column if not exists image_url text;

comment on column public.contact_groups.icon is
  'One emoji shown on the group tile. Falls back to the name initials.';
comment on column public.contact_groups.image_url is
  'https URL of a logo. Shown instead of the icon when present.';

-- An admin here is a key contact, not a WhatsApp administrator — there is
-- nothing to administer. It marks the people who speak for the group, so
-- they can be pinned to the top of the list and messaged on their own.
alter table public.contact_group_members
  add column if not exists role text not null default 'member';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'contact_group_members_role_check'
  ) then
    alter table public.contact_group_members
      add constraint contact_group_members_role_check
      check (role in ('admin', 'member'));
  end if;
end $$;

comment on column public.contact_group_members.role is
  'admin = key contact for this group. Not a WhatsApp group admin; no such API exists.';

create index if not exists contact_group_members_admin_idx
  on public.contact_group_members (group_id) where role = 'admin';

-- The table had select, insert and delete policies and no update policy.
-- Postgres does not raise on an update whose rows are filtered out by RLS
-- — it reports zero rows changed, which PostgREST returns as success — so
-- promoting somebody would have shown a green confirmation and changed
-- nothing at all.
drop policy if exists contact_group_members_update on public.contact_group_members;
create policy contact_group_members_update on public.contact_group_members
  for update to authenticated
  using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));

notify pgrst, 'reload schema';


-- =====================================================================
-- 20260929090000_invoice_delivery.sql
-- =====================================================================

-- Whether the invoice actually reached the customer, and from which number.
--
-- status goes draft → sent → paid, where "sent" is the accounting sense:
-- issued, a number claimed, the money owed. It is written before the
-- WhatsApp message is attempted, so an invoice whose message was refused
-- sits in the list showing "sent" and the only person who knows it never
-- arrived is the customer who did not get it.
--
-- sent_at already recorded the truth. What was missing is the reason, so
-- a refusal survives a page reload instead of living only in the toast
-- that showed it once.

alter table public.invoices
  add column if not exists delivery_error text;

comment on column public.invoices.delivery_error is
  'Why the last WhatsApp send failed. Cleared when one succeeds. sent_at null with an issued status means it never reached the customer.';

-- Which number it goes out from. Until now the sender was inferred from
-- the conversation, which is right when a conversation exists and is an
-- invisible guess when several numbers could serve.
alter table public.invoices
  add column if not exists connection_id uuid references public.waba_connections(id) on delete set null;

comment on column public.invoices.connection_id is
  'The WhatsApp number this invoice is sent from. Null means use the conversation''s number, then the workspace default.';

-- The same choice on a recurring invoice, so every generated one goes out
-- from the number the operator picked rather than whichever thread the
-- generator happened to find.
alter table public.recurring_invoices
  add column if not exists connection_id uuid references public.waba_connections(id) on delete set null;

create index if not exists invoices_undelivered_idx
  on public.invoices (org_id)
  where sent_at is null and status <> 'draft';

notify pgrst, 'reload schema';



-- =====================================================================
-- 20260930090000_flow_number.sql
-- =====================================================================

-- Which number a form is built on.
--
-- A Flow lives on a WhatsApp Business Account, not on a workspace, and
-- once Meta has created it there it cannot move. routeFlow already
-- honours that for a form it has seen before — it routes by the stamped
-- waba_id and refuses to fall back to a number on some other account.
--
-- The gap was the first moment: a brand-new form silently went to
-- whichever number happened to be the default. With four numbers on
-- three accounts that is a decision the operator could not see, and the
-- consequence — a form that only opens for customers of one account —
-- surfaces days later as "the form does not work".

alter table public.whatsapp_flows
  add column if not exists connection_id uuid references public.waba_connections(id) on delete set null;

comment on column public.whatsapp_flows.connection_id is
  'The number this form is created on. Only consulted before Meta has created the flow; after that waba_id decides and cannot change.';

notify pgrst, 'reload schema';



-- =====================================================================
-- 20261001090000_shiprocket_orders.sql
-- =====================================================================

-- Two-way Shiprocket: pushing an order out, and what comes back.
--
-- Shiprocket refuses an order without a structured address — city, state
-- and a six-digit pincode as separate fields — and the app only ever had
-- one free-text "address" box. No amount of parsing makes that reliable,
-- so the fields it needs are fields now.

alter table public.store_orders
  -- Where it is going, in the shape a courier API takes.
  add column if not exists ship_name text,
  add column if not exists ship_phone text,
  add column if not exists ship_address text,
  add column if not exists ship_city text,
  add column if not exists ship_state text,
  add column if not exists ship_pincode text,
  add column if not exists ship_country text default 'India',
  add column if not exists ship_email text,

  -- The parcel itself. Shiprocket refuses a zero on any of these, so the
  -- code substitutes a stated default rather than failing the push.
  add column if not exists weight_grams integer,
  add column if not exists length_cm numeric,
  add column if not exists breadth_cm numeric,
  add column if not exists height_cm numeric,

  -- What Shiprocket gave back.
  add column if not exists shiprocket_order_id text,
  add column if not exists shiprocket_shipment_id text,
  add column if not exists courier_name text,
  add column if not exists tracking_url text,
  add column if not exists shipped_at timestamptz,
  -- Set when the customer has been told the parcel is on its way, so a
  -- second push does not send them the same news twice.
  add column if not exists shipped_notified_at timestamptz,

  -- Which WhatsApp number shipping updates go out from. Null falls back
  -- to the conversation's number, then the workspace default.
  add column if not exists connection_id uuid references public.waba_connections(id) on delete set null;

comment on column public.store_orders.shiprocket_order_id is
  'Shiprocket''s own id, so an order is pushed once and updated after.';
comment on column public.store_orders.shipped_notified_at is
  'When the customer was told it shipped. Stops a repeat push re-announcing it.';

create index if not exists store_orders_shiprocket_idx
  on public.store_orders (org_id, shiprocket_order_id)
  where shiprocket_order_id is not null;

notify pgrst, 'reload schema';



-- =====================================================================
-- 20261002090000_shipment_documents.sql
-- =====================================================================

-- The documents a parcel needs, and when it was collected.
--
-- Label and invoice URLs are stored rather than regenerated on every
-- view: Shiprocket bills nothing for the call but it is slow, and a
-- label reprinted on each page load is a different file each time, which
-- makes "the one I already stuck on the box" unanswerable.

alter table public.store_orders
  add column if not exists label_url text,
  add column if not exists invoice_url text,
  add column if not exists pickup_scheduled_at timestamptz;

comment on column public.store_orders.label_url is
  'Shiprocket-hosted shipping label PDF. Kept so the same label is reprinted rather than a new one generated.';

notify pgrst, 'reload schema';
-- Neura Chat database update 14
-- faq-number
--
-- Paste this whole file into the Supabase SQL editor and press Run.
-- Run the numbered files in order. Safe to run more than once.

-- Which number an FAQ answers on.
--
-- Every other kind of automation in this product is already scoped to a
-- number: a chatbot flow, an automation, an AI assistant all carry a
-- connection_id and the runner filters on it. The FAQ bot was the one
-- that did not, so a workspace with a clothing number and a clinic
-- number had every FAQ answering on both — "what are your opening
-- hours?" replying with the wrong shop's hours to the wrong customer,
-- with nothing on the screen to say it would.
--
-- Null keeps the old meaning: answers on every number. That is what
-- every existing row means and what a one-number workspace wants.

alter table public.faq_entries
  add column if not exists connection_id uuid references public.waba_connections(id) on delete set null;

comment on column public.faq_entries.connection_id is
  'The WhatsApp number this answer is used on. Null means every number, which is what a one-number workspace wants and what every row created before this column means.';

-- The runner reads faq_entries on every inbound message and now filters
-- on this column as well, so it is worth an index.
create index if not exists faq_entries_org_connection_idx
  on public.faq_entries (org_id, connection_id)
  where is_active;

notify pgrst, 'reload schema';
-- Neura Chat database update 15
-- cart-checkout
--
-- Paste this whole file into the Supabase SQL editor and press Run.
-- Run the numbered files in order. Safe to run more than once.

-- Asking for the money when the cart arrives.
--
-- A customer browsing the catalogue in WhatsApp, adding items and sending
-- the cart got a polite "thanks for your order" and nothing else. The
-- payment request was a button somebody had to press in the dashboard,
-- which means the shop is only open while a person is watching it — and
-- the customer, who was holding their phone with their card ready, had
-- to wait. That is the moment the sale is lost.
--
-- On by default, because a checkout that does not ask for payment is not
-- a checkout. Off for businesses that confirm stock before charging.

alter table public.payment_settings
  add column if not exists auto_request_payment boolean not null default true;

comment on column public.payment_settings.auto_request_payment is
  'Send the payment request automatically when a customer sends their cart. Off for businesses that check stock before charging.';

notify pgrst, 'reload schema';
-- =========================================================================
-- Guest checkout — paying before there is an account
-- =========================================================================
-- The pricing page opens the payment window straight away, and the
-- workspace is created afterwards from the details the payment collected.
-- orders.org_id is not null, correctly, so a payment with no workspace yet
-- cannot live there. It lives here until it has one.
--
-- The claim token is what makes this safe: money arrives before anybody
-- has proved who they are, so the payment has to be recoverable by them
-- and only by them. It is spent the moment it is used.
create table if not exists public.guest_checkouts (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.plans(id) on delete restrict,
  -- 32 hex characters from crypto-quality randomness.
  claim_token text not null unique,
  amount_cents integer not null default 0,
  currency text not null default 'INR',
  billing_interval text not null default 'monthly'
    check (billing_interval in ('monthly', 'yearly')),
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'claimed', 'expired')),
  provider text,
  -- The gateway's own order id, which is what a payment is matched on.
  provider_reference text,
  provider_payment_id text,
  -- Collected by the gateway before it takes the card, and used to
  -- prefill the sign-up form. Never trusted as identity.
  contact_name text,
  contact_email text,
  contact_phone text,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  claimed_at timestamptz,
  claimed_org_id uuid references public.organizations(id) on delete set null
);

create index if not exists guest_checkouts_reference_idx
  on public.guest_checkouts(provider_reference)
  where provider_reference is not null;

create index if not exists guest_checkouts_status_idx
  on public.guest_checkouts(status, created_at desc);

-- No tenant ever reads or writes this table. Everything that touches it
-- runs as the service role, because a row here is a payment that does not
-- belong to a workspace yet — there is no "your own" to scope it to, and
-- a readable claim token is a free workspace for whoever reads it.
alter table public.guest_checkouts enable row level security;

drop policy if exists guest_checkouts_no_access on public.guest_checkouts;
create policy guest_checkouts_no_access on public.guest_checkouts
  for all to authenticated
  using (false)
  with check (false);
-- =========================================================================
-- Unlimited messages and contacts; the number count is the real limit
-- =========================================================================
-- The tiers were priced on message and contact allowances. They are not
-- any more: every plan gets unlimited of both, and what separates them is
-- how many WhatsApp numbers and team seats you get.
--
-- That makes number_limit the one thing the plans actually differ on, so
-- it has to be enforced rather than printed on a card — three prices for
-- the same product is not a price list. connectWaba checks it now, so the
-- column has to exist before the plan rows claim it.
alter table public.plans
  add column if not exists number_limit integer;

comment on column public.plans.number_limit is
  'How many WhatsApp numbers this plan may connect. Null means unlimited.';

-- Null is unlimited everywhere else in this schema, so clearing these two
-- is the whole of "unlimited messages, unlimited contacts".
update public.plans
set message_limit = null,
    contact_limit = null
where is_active;

-- Starter: one number, one person.
update public.plans
set seat_limit = 1,
    number_limit = 1,
    features = '[
      "Unlimited messages",
      "Unlimited contacts",
      "1 WhatsApp number",
      "1 team seat",
      "AI chatbots & FAQ bot",
      "Shared inbox"
    ]'::jsonb
where slug in ('starter', 'starter-yearly');

update public.plans
set seat_limit = 5,
    number_limit = 2,
    features = '[
      "Unlimited messages",
      "Unlimited contacts",
      "2 WhatsApp numbers",
      "5 team seats",
      "Campaigns, drip & automations",
      "Commerce, catalogue & payments",
      "WhatsApp forms & appointments"
    ]'::jsonb
where slug in ('growth', 'growth-yearly');

update public.plans
set seat_limit = 15,
    number_limit = 5,
    features = '[
      "Unlimited messages",
      "Unlimited contacts",
      "5 WhatsApp numbers",
      "15 team seats",
      "Everything in Growth",
      "White label & custom domain",
      "Priority support"
    ]'::jsonb
where slug in ('scale', 'scale-yearly');


-- =====================================================================
-- 18-signup-otp.sql
-- =====================================================================

-- =========================================================================
-- Sign-up codes — proving a WhatsApp number belongs to the person
-- =========================================================================
-- Sign-up asks for a WhatsApp number so the platform can message its own
-- customers. Before this it simply believed the number: anybody could type
-- a stranger's into the form and the stranger got the messages. That is a
-- spam vector, and it is the kind of thing a business's own WhatsApp
-- number gets blocked for.
--
-- So a six-digit code goes to the number over WhatsApp first, and nothing
-- is written onto an account until it comes back.
--
-- One row per number, rewritten each time a code is asked for. The code
-- itself is never here — an HMAC of it is, keyed to the number and to the
-- app's TOKEN_ENCRYPTION_KEY, so a copy of this table without the server's
-- key is not a list of working codes.
create table if not exists public.signup_otps (
  id uuid primary key default gen_random_uuid(),
  -- The number in Meta's own form: digits only, country code included.
  wa_id text not null unique,
  code_hash text not null,
  expires_at timestamptz not null,
  -- Wrong guesses on the current code. Reset when a new code is sent.
  attempts integer not null default 0,
  -- Codes sent to this number inside the current window.
  sends integer not null default 1,
  last_sent_at timestamptz not null default now(),
  -- When the send tally started, so the daily limit is a rolling window
  -- rather than a midnight reset somebody can wait out.
  window_started_at timestamptz not null default now(),
  -- How the code was delivered. WhatsApp is the point of the exercise;
  -- email is the fallback for when Meta has not approved a code template
  -- yet, and it is recorded because the two prove different things — a
  -- code read in an inbox says nothing about who holds the phone.
  channel text not null default 'whatsapp',
  verified_at timestamptz,
  -- Handed to the browser once the code is right, and exchanged for an
  -- account. Long, random, single-use: it is the only proof the sign-up
  -- form has that the number in it was verified.
  verification_token text unique,
  consumed_at timestamptz,
  -- What was typed on the first step, kept only so the welcome message can
  -- greet them by name. Not identity, and not trusted as any.
  name text,
  email text,
  -- Kept for one purpose: capping how many different numbers one visitor
  -- can have codes sent to. Rows are short-lived and swept below.
  requested_ip text,
  created_at timestamptz not null default now()
);

-- Added separately as well, so a database that already has this table from
-- an earlier run of this file gets the column too.
alter table public.signup_otps
  add column if not exists channel text not null default 'whatsapp';

alter table public.signup_otps
  drop constraint if exists signup_otps_channel_check;
alter table public.signup_otps
  add constraint signup_otps_channel_check check (channel in ('whatsapp', 'email'));

create index if not exists signup_otps_last_sent_idx
  on public.signup_otps(last_sent_at desc);

create index if not exists signup_otps_ip_idx
  on public.signup_otps(requested_ip, last_sent_at desc)
  where requested_ip is not null;

-- No tenant reads or writes this table, ever. Everything that touches it
-- runs as the service role: the people using it have no account yet, so
-- there is no "your own row" to scope a policy to, and a readable
-- verification token is somebody else's half-made account.
alter table public.signup_otps enable row level security;

drop policy if exists signup_otps_no_access on public.signup_otps;
create policy signup_otps_no_access on public.signup_otps
  for all to authenticated
  using (false)
  with check (false);

-- Housekeeping. A verified row is kept a day so a second sign-up attempt
-- on the same number is recognised as already used; an unverified one is
-- rubbish an hour after its code expired. Safe to run at any time, and
-- safe never to run — nothing here is load-bearing, the limits are all
-- time-based.
create or replace function public.sweep_signup_otps()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  removed integer;
begin
  delete from public.signup_otps
  where (verified_at is null and expires_at < now() - interval '1 hour')
     or (verified_at is not null and verified_at < now() - interval '1 day');

  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function public.sweep_signup_otps() from public;
revoke all on function public.sweep_signup_otps() from anon, authenticated;


-- =====================================================================
-- 19-drip-campaigns.sql
-- =====================================================================

-- =========================================================================
-- Drip campaigns — follow-up sequences people walk through one at a time
-- =========================================================================
-- Not the same thing as a campaign, which is why it is not a column on
-- one. A campaign picks an audience now and sends to all of them
-- together. A drip has no audience: people join it one at a time, by
-- messaging a keyword, by an agent adding them, or by an API call from a
-- website form — and each of them is at a different point in the sequence
-- at any moment.
--
-- So the unit of state is the enrolment, not the campaign. One row per
-- person per sequence, carrying which step they are on and when the next
-- one is due, and the dispatcher is a loop over rows that have come due.

create table if not exists public.drip_campaigns (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  description text,
  status text not null default 'draft'
    check (status in ('draft', 'active', 'paused', 'archived')),
  -- How people get in.
  trigger_type text not null default 'manual'
    check (trigger_type in ('manual', 'keyword', 'api')),
  trigger_keywords text[] not null default '{}',
  -- How they get out. Two separate questions: a nurture sequence wants to
  -- stop the moment a human is talking, and a reminder sequence wants to
  -- keep going until the thing is actually done.
  exit_on_keyword boolean not null default false,
  exit_keywords text[] not null default '{}',
  exit_on_reply boolean not null default false,
  -- What to do when somebody joins after a timed step's hour has passed.
  skip_missed_steps boolean not null default false,
  time_zone text not null default 'Asia/Kolkata',
  -- Which number the whole sequence sends from. Null means the default.
  connection_id uuid references public.waba_connections(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists drip_campaigns_org_idx
  on public.drip_campaigns(org_id, created_at desc);

-- The keyword trigger is matched on every inbound message, so the lookup
-- has to be cheap and scoped to the sequences that are actually running.
create index if not exists drip_campaigns_live_idx
  on public.drip_campaigns(org_id, status)
  where status = 'active';

create table if not exists public.drip_steps (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  campaign_id uuid not null references public.drip_campaigns(id) on delete cascade,
  -- 1-based, and the first one goes out the moment somebody joins.
  step_index integer not null,
  template_id uuid references public.message_templates(id) on delete set null,
  variables text[] not null default '{}',
  -- The gap *after* this step, before the next. Never read on the last
  -- one, because nothing follows it.
  wait_kind text not null default 'duration'
    check (wait_kind in ('duration', 'time_of_day')),
  wait_minutes integer not null default 1440,
  -- For a timed step: minutes past midnight in the campaign's zone.
  send_at_minutes integer not null default 600
    check (send_at_minutes >= 0 and send_at_minutes < 1440),
  send_at_days integer not null default 1,
  created_at timestamptz not null default now(),
  unique (campaign_id, step_index)
);

create index if not exists drip_steps_campaign_idx
  on public.drip_steps(campaign_id, step_index);

create table if not exists public.drip_enrollments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  campaign_id uuid not null references public.drip_campaigns(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  -- Kept beside contact_id so a deleted contact cannot orphan a sequence
  -- half way through — the same reason scheduled_messages carries it.
  wa_id text not null,
  status text not null default 'active'
    check (status in ('active', 'completed', 'exited', 'failed')),
  -- The step that goes out next, and when. These two are the whole state
  -- machine: the dispatcher reads rows whose time has come and nothing else.
  next_step_index integer not null default 1,
  next_send_at timestamptz not null default now(),
  last_sent_at timestamptz,
  last_error text,
  exited_reason text,
  enrolled_via text not null default 'manual'
    check (enrolled_via in ('manual', 'keyword', 'api', 'import')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- One run through a sequence per person. Joining twice would mean two
  -- copies of every message, which is the complaint that gets a number
  -- blocked rather than a feature anybody asked for.
  unique (campaign_id, wa_id)
);

-- The dispatcher's only query: active enrolments whose time has come.
create index if not exists drip_enrollments_due_idx
  on public.drip_enrollments(next_send_at)
  where status = 'active';

create index if not exists drip_enrollments_campaign_idx
  on public.drip_enrollments(campaign_id, status);

-- An inbound message has to find every sequence this number is in, to
-- apply the exit rules.
create index if not exists drip_enrollments_wa_idx
  on public.drip_enrollments(org_id, wa_id)
  where status = 'active';

-- --- row level security ---------------------------------------------------
-- The same shape as every other tenant table: your own workspace's rows,
-- and nobody else's. The dispatcher runs as the service role and is not
-- subject to these.

alter table public.drip_campaigns enable row level security;
alter table public.drip_steps enable row level security;
alter table public.drip_enrollments enable row level security;

drop policy if exists drip_campaigns_own on public.drip_campaigns;
create policy drip_campaigns_own on public.drip_campaigns
  for all to authenticated
  using (public.is_org_member(org_id))
  with check (public.is_org_member(org_id));

drop policy if exists drip_steps_own on public.drip_steps;
create policy drip_steps_own on public.drip_steps
  for all to authenticated
  using (public.is_org_member(org_id))
  with check (public.is_org_member(org_id));

drop policy if exists drip_enrollments_own on public.drip_enrollments;
create policy drip_enrollments_own on public.drip_enrollments
  for all to authenticated
  using (public.is_org_member(org_id))
  with check (public.is_org_member(org_id));

-- Keeps updated_at honest without every caller remembering to set it.
create or replace function public.touch_drip_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists drip_campaigns_touch on public.drip_campaigns;
create trigger drip_campaigns_touch
  before update on public.drip_campaigns
  for each row execute function public.touch_drip_updated_at();

drop trigger if exists drip_enrollments_touch on public.drip_enrollments;
create trigger drip_enrollments_touch
  before update on public.drip_enrollments
  for each row execute function public.touch_drip_updated_at();


-- =====================================================================
-- 20-agent-persona.sql
-- =====================================================================

-- =========================================================================
-- Agent persona — the language it answers in, and how it speaks
-- =========================================================================
-- The assistant editor had a prompt box and nothing else about voice, so
-- "answer in Hindi" was something you had to remember to type into free
-- text, and nothing on screen said it was a choice at all. These three
-- columns make it one, and the prompt builder turns them into the
-- sentences the model is actually given — a language picker that only
-- coloured a label would be the worst kind of setting: visible, saved, and
-- doing nothing.

alter table public.ai_assistants
  add column if not exists primary_language text not null default 'en';

-- Whether to answer in the customer's language instead, when they write in
-- a different one. Off by default: a business that supports one language
-- would rather say so than answer in a language nobody there can read.
alter table public.ai_assistants
  add column if not exists multilingual_reply boolean not null default false;

alter table public.ai_assistants
  add column if not exists tone text not null default 'professional';


-- =====================================================================
-- 21-wallet.sql
-- =====================================================================

-- =========================================================================
-- The message wallet — money in, and what each send costs
-- =========================================================================
-- A workspace tops the wallet up, and every template that goes out takes
-- its price off the balance. The point of it is the statement: a customer
-- who can see "4,312 messages, ₹4,096" has an answer to where the money
-- went, and a customer who cannot see it assumes the worst.
--
-- Two decisions worth stating, because both are easy to get wrong in a way
-- that costs somebody real money.
--
-- The balance is a column, not a sum over the ledger. A running total
-- recomputed on every send is a table scan per message at exactly the
-- moment throughput matters, and two sends landing together both read the
-- same stale total. So the column is the truth, the ledger is the
-- explanation, and one function writes both together under a row lock.
--
-- Everything here is in micros — millionths of a currency unit. ₹1 is
-- 1,000,000.
--
-- Not paise, and the difference is not fussiness. Meta's India rates are
-- ₹0.8631 for a marketing message and ₹0.1150 for a utility one, and
-- neither is a whole number of paise. Rounding ₹0.115 up to 12 paise
-- overcharges by 4.3% on the highest-volume message type there is;
-- rounding it down undercharges by the same. Over a hundred thousand
-- messages that is hundreds of rupees wrong for no reason other than the
-- unit being too coarse to hold the price.
--
-- bigint, because ₹1 is already seven digits and a workspace that has
-- added a lakh of credit is at 10^11.

alter table public.organizations
  add column if not exists wallet_balance_micros bigint not null default 0;

alter table public.organizations
  add column if not exists wallet_currency text not null default 'INR';

create table if not exists public.wallet_ledger (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  -- topup: money in. debit: a message went out. refund and adjustment are
  -- us putting something right, and are deliberately distinguishable from
  -- the first two in a statement.
  kind text not null check (kind in ('topup', 'debit', 'refund', 'adjustment')),
  -- Always positive. The kind says which way it moves, so a stray minus
  -- sign cannot turn a charge into a credit.
  amount_micros bigint not null check (amount_micros >= 0),
  currency text not null default 'INR',
  -- The running balance after this row, so a statement reads top to bottom
  -- without replaying every row before it.
  balance_after_micros bigint not null,
  description text not null,
  -- What it was for: a WhatsApp message id, a payment id, an admin's note.
  reference text,
  created_at timestamptz not null default now()
);

create index if not exists wallet_ledger_org_idx
  on public.wallet_ledger(org_id, created_at desc);

-- A debit is written once per message. The index is what makes that true
-- even when a batch is retried after a timeout: the second attempt loses
-- the insert instead of charging again.
create unique index if not exists wallet_ledger_reference_idx
  on public.wallet_ledger(org_id, kind, reference)
  where reference is not null;

alter table public.wallet_ledger enable row level security;

-- Readable by the workspace, written by nobody but the server. A ledger
-- a tenant can insert into is a wallet that tops itself up.
drop policy if exists wallet_ledger_read on public.wallet_ledger;
create policy wallet_ledger_read on public.wallet_ledger
  for select to authenticated
  using (public.is_org_member(org_id));

/**
 * Moves the balance and writes the line that explains it, together.
 *
 * Under a row lock on the organization, so two sends landing in the same
 * millisecond cannot both read the same balance and both write it back.
 * Returns the new balance, or null when the move was refused.
 *
 * p_allow_negative is the switch between "count what was spent" and
 * "stop when the money runs out". It defaults to true, because a wallet
 * that silently stops a customer's campaign the moment a rate is set
 * wrong is worse than one that goes briefly negative and says so.
 */
-- Dropped first, because changing a parameter's type creates a second
-- function rather than replacing the first — and then every call is
-- ambiguous, which Postgres reports as a function that does not exist.
drop function if exists public.wallet_move(uuid, text, integer, text, text, boolean);

create or replace function public.wallet_move(
  p_org_id uuid,
  p_kind text,
  p_amount_micros bigint,
  p_description text,
  p_reference text default null,
  p_allow_negative boolean default true
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance bigint;
  v_next bigint;
  v_currency text;
begin
  if p_amount_micros is null or p_amount_micros < 0 then
    return null;
  end if;

  select wallet_balance_micros, wallet_currency
    into v_balance, v_currency
  from public.organizations
  where id = p_org_id
  for update;

  if not found then
    return null;
  end if;

  if p_kind in ('topup', 'refund') then
    v_next := v_balance + p_amount_micros;
  elsif p_kind in ('debit', 'adjustment') then
    v_next := v_balance - p_amount_micros;
  else
    return null;
  end if;

  if v_next < 0 and not p_allow_negative then
    return null;
  end if;

  -- The unique index on (org_id, kind, reference) is what makes a retried
  -- batch harmless. Losing that insert is the correct outcome, not an
  -- error: it means this message has already been charged for.
  begin
    insert into public.wallet_ledger
      (org_id, kind, amount_micros, currency, balance_after_micros, description, reference)
    values
      (p_org_id, p_kind, p_amount_micros, coalesce(v_currency, 'INR'), v_next, p_description, p_reference);
  exception when unique_violation then
    return v_balance;
  end;

  update public.organizations
  set wallet_balance_micros = v_next
  where id = p_org_id;

  return v_next;
end;
$$;

revoke all on function public.wallet_move(uuid, text, bigint, text, text, boolean) from public;
revoke all on function public.wallet_move(uuid, text, bigint, text, text, boolean) from anon, authenticated;

notify pgrst, 'reload schema';
-- =========================================================================
-- Email templates, audiences, and the switches for what sends by itself
-- =========================================================================
-- Three things that were hard-coded and are now the operator's to decide.
--
-- What the messages say. Every email this product sends was a function in
-- the source — which is correct for a payment receipt and wrong for a
-- trial follow-up, because the wording of a follow-up is a marketing
-- decision and the person making it cannot deploy. A row here replaces the
-- built-in wording for that kind of message, and deleting the row puts the
-- built-in back. Nothing is copied at save time, so an edit is always one
-- row and the default is never lost.
--
-- Who gets a one-off. A group is a list of workspaces with a name, and it
-- exists because "send to everyone" is the only audience the product had.
-- An operator who wants to write to the eleven customers whose trial ended
-- last month should not have to choose between eleven and four hundred.
--
-- The templates seeded at the bottom are starting points, not fixtures.
-- They are ordinary rows: edit them, rename them, delete them.

-- --- what the messages say -----------------------------------------------

create table if not exists public.email_templates (
  id uuid primary key default gen_random_uuid(),
  -- Stable across renames, which is what a link to a template holds.
  slug text not null unique,
  name text not null,
  subject text not null,
  -- Paragraphs separated by a blank line. Not HTML: the shell around it —
  -- the banner, the button, the footer, the table scaffolding Outlook
  -- needs — is built in code, and a template that could inject markup
  -- into that shell would be a template that can break every client it is
  -- rendered in.
  body text not null,
  action_label text,
  -- Relative to the app's own URL, so a template survives the deployment
  -- moving domain. '/billing', not 'https://…/billing'.
  action_path text,
  -- When set, this replaces the built-in wording of that automatic
  -- message. Null means it is a template for one-off sends.
  overrides_kind text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One override per kind. Two rows claiming to be the trial follow-up is a
-- coin toss over what a customer receives.
create unique index if not exists email_templates_override_idx
  on public.email_templates (overrides_kind)
  where overrides_kind is not null;

-- --- who gets a one-off --------------------------------------------------

create table if not exists public.email_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  created_at timestamptz not null default now()
);

create table if not exists public.email_group_members (
  group_id uuid not null references public.email_groups(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (group_id, org_id)
);

-- --- the record of a one-off send ----------------------------------------
--
-- email_log already holds every message. This holds the send that produced
-- a batch of them, which is the unit a person thinks in: "the October
-- offer went to 38 people on the 9th". The id is also what keys each
-- message's dedupe, which is what makes a second send of the same template
-- actually go out — the guard that stops a cron sending twice must not
-- stop a human sending deliberately.

create table if not exists public.email_campaigns (
  id uuid primary key default gen_random_uuid(),
  template_id uuid references public.email_templates(id) on delete set null,
  subject text not null,
  audience text not null,
  audience_label text not null,
  sent integer not null default 0,
  skipped integer not null default 0,
  failed integer not null default 0,
  sent_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists email_campaigns_created_idx
  on public.email_campaigns (created_at desc);

-- --- locked to the server ------------------------------------------------
--
-- Platform-wide, not a tenant's. Every read and write goes through the
-- service role behind a platform-admin check; enabling RLS with no policy
-- at all is what makes that true rather than merely intended.

alter table public.email_templates enable row level security;
alter table public.email_groups enable row level security;
alter table public.email_group_members enable row level security;
alter table public.email_campaigns enable row level security;

-- --- starting points -----------------------------------------------------
--
-- on conflict do nothing, so running this file again does not undo an edit.

insert into public.email_templates (slug, name, subject, body, action_label, action_path)
values
  (
    'announcement',
    'Something new',
    'New in {{brand}}: a feature worth two minutes',
    E'Hi {{workspace}},\n\nWe have just shipped something we think you will use.\n\nWrite what it does in one sentence here, then what it saves the reader. Keep it to three short paragraphs — an email that needs scrolling gets archived.\n\nAny questions, just reply to this message.',
    'See what is new',
    '/overview'
  ),
  (
    'offer',
    'A limited offer',
    'A month on us, if you come back this week',
    E'Hi {{workspace}},\n\nYour workspace is still exactly as you left it — the contacts, the chat history, the bots you built.\n\nIf price was the reason you stopped, say so by replying and we will sort something out. Otherwise this is the nudge: plans start at {{price}} and you can cancel any time.',
    'See plans',
    '/billing'
  ),
  (
    'check-in',
    'Checking in',
    'How is WhatsApp going for you?',
    E'Hi {{workspace}},\n\nYou set {{brand}} up a little while ago and I wanted to ask how it is going.\n\nIf something is in the way — a number that will not connect, a template Meta keeps rejecting, a bot that answers the wrong thing — reply to this and I will look at it myself.\n\nIf it is working, I would love to hear that too.',
    'Open the dashboard',
    '/overview'
  ),
  (
    'maintenance',
    'Planned maintenance',
    'Short maintenance window this weekend',
    E'Hi {{workspace}},\n\nWe are doing some planned work on Sunday between 2am and 4am IST.\n\nIncoming WhatsApp messages are queued and delivered afterwards, so nothing from a customer is lost. The dashboard may be briefly unavailable during the window.\n\nNothing is needed from you.',
    null,
    null
  ),
  (
    'payment-nudge',
    'Payment reminder',
    'Your {{brand}} invoice is waiting',
    E'Hi {{workspace}},\n\nThis is a reminder that there is an unpaid invoice on your account.\n\nOnce it is settled everything carries on as normal. If the payment has already gone out, ignore this — it can take a day to show up on our side.',
    'Pay now',
    '/billing'
  )
on conflict (slug) do nothing;

notify pgrst, 'reload schema';
-- =========================================================================
-- What visitors do before they become customers
-- =========================================================================
-- The product could tell you everything about a workspace and nothing at
-- all about the four hundred people who looked at the front page and left.
-- That is the half of the funnel where the money is lost, and it was
-- invisible.
--
-- What is deliberately not here: no IP address, no raw user-agent string,
-- no email, no name, nothing typed into a field. visitor_id is a random
-- value the browser generates for itself and keeps in local storage — it
-- says "the same browser came back", which is the only question these
-- numbers need to answer, and it identifies nobody. Clearing site data
-- makes a visitor a new one, which is the correct behaviour rather than a
-- limitation.
--
-- bigserial rather than uuid: this is the one table in the schema that
-- grows with traffic rather than with customers, the rows are never
-- referenced from anywhere else, and an 8-byte key with a clustered index
-- is a different kind of table from the rest.

create table if not exists public.site_events (
  id bigserial primary key,
  -- The same browser, over time. Random, generated client side.
  visitor_id text not null,
  -- One visit. Resets after half an hour of quiet, so "sessions" means
  -- what everybody expects it to mean.
  session_id text not null,
  -- 'view', 'click', 'signup_open', 'signup_submit', 'signup_done'.
  event text not null,
  path text,
  -- Which button, for a click.
  label text,
  -- Host only, never the full referring URL: a search query or a private
  -- document's path can live in a referrer, and neither is ours to keep.
  referrer_host text,
  source text,
  medium text,
  campaign text,
  -- 'phone' | 'tablet' | 'desktop', from the viewport. Not a fingerprint.
  device text,
  created_at timestamptz not null default now()
);

-- Every query on the admin screen is "the last N days", and several of
-- them narrow to one kind of event first.
create index if not exists site_events_created_idx on public.site_events (created_at desc);
create index if not exists site_events_event_idx on public.site_events (event, created_at desc);
create index if not exists site_events_visitor_idx on public.site_events (visitor_id, created_at desc);

-- Written by the server on behalf of an anonymous visitor, read only by a
-- platform admin. No policy at all, so the service role is the only way in
-- and the ingest route is the only thing holding it.
alter table public.site_events enable row level security;

notify pgrst, 'reload schema';
-- =========================================================================
-- Instagram: direct messages and comment replies
-- =========================================================================
-- A second channel into the same automation. Everything that decides what
-- to reply with — keyword bots, flows, the FAQ, the AI assistant, handoff
-- — already works on a conversation and a connection rather than on a
-- phone number, so Instagram is a new way in rather than a second product.
--
-- Two things it needs that WhatsApp did not.
--
-- The conversation has to remember which channel it came from. Without it
-- the reply goes out of whichever door was hardcoded, and an Instagram DM
-- is answered on WhatsApp — to a number that does not exist, because an
-- Instagram-scoped user id is not a phone number.
--
-- And comments are not messages. A comment is public, belongs to a post,
-- and is answered either in public or by a private reply that may only be
-- sent within seven days and is addressed to the comment rather than to
-- the person. That does not fit in `messages`, so it gets its own table.

-- --- the connection ------------------------------------------------------
--
-- Deliberately not a row in waba_connections. That table is shaped like a
-- WhatsApp number — waba_id, phone_number_id, quality_rating — and
-- stretching it to cover a channel with none of those produces a table
-- where half the columns are null and nobody can tell which half matters.

create table if not exists public.instagram_connections (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  -- The Instagram-scoped id of the professional account.
  ig_user_id text not null,
  username text,
  account_name text,
  profile_picture_url text,
  -- Encrypted with TOKEN_ENCRYPTION_KEY, exactly like the WhatsApp token.
  -- A long-lived Instagram token lasts 60 days and is refreshed, so the
  -- expiry is stored rather than guessed at.
  access_token_encrypted text not null,
  token_expires_at timestamptz,
  -- Proves an inbound webhook came from Meta, same as the WhatsApp side.
  webhook_verify_token text not null,
  status text not null default 'active',
  is_default boolean not null default false,
  last_error text,
  last_error_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One workspace cannot connect the same Instagram account twice, and two
-- workspaces cannot both claim one — whichever connected it owns it,
-- because otherwise an inbound DM has two possible destinations.
create unique index if not exists instagram_connections_account_idx
  on public.instagram_connections (ig_user_id);

create index if not exists instagram_connections_org_idx
  on public.instagram_connections (org_id);

-- --- which door a conversation came through ------------------------------
--
-- Defaulting to 'whatsapp' is what makes this safe to run on a live
-- database: every conversation that already exists came from there, and
-- saying so explicitly beats leaving a null for the sender to interpret.

alter table public.conversations
  add column if not exists channel text not null default 'whatsapp';

alter table public.conversations
  add column if not exists instagram_connection_id uuid
  references public.instagram_connections(id) on delete set null;

alter table public.messages
  add column if not exists channel text not null default 'whatsapp';

create index if not exists conversations_ig_connection_idx
  on public.conversations (instagram_connection_id);

-- --- the contact's Instagram identity ------------------------------------
--
-- An Instagram-scoped user id is per-app and is not a phone number, so it
-- cannot live in wa_id without making every phone-number lookup wrong.

alter table public.contacts
  add column if not exists ig_user_id text,
  add column if not exists ig_username text;

create index if not exists contacts_ig_user_idx on public.contacts (org_id, ig_user_id);

-- --- comment automation --------------------------------------------------
--
-- A rule is "when somebody comments X on a post, send them Y". The reply
-- is a private one by default: a public thread full of identical bot
-- replies is what makes an account look automated, and the DM is the
-- thing worth having anyway.

create table if not exists public.instagram_comment_rules (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  connection_id uuid references public.instagram_connections(id) on delete cascade,
  name text not null,
  -- Empty means every comment, which is a real setting and not a mistake:
  -- "DM everybody who comments on this post" is the common campaign.
  keywords text[] not null default '{}',
  -- Null means any post. A specific id scopes the rule to one post.
  media_id text,
  -- The DM. Null means do not DM.
  dm_message text,
  -- An optional public reply under the comment.
  public_reply text,
  is_active boolean not null default true,
  -- How many times it has fired, so a rule that is doing nothing is
  -- visible rather than assumed to be working.
  sent_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists instagram_comment_rules_org_idx
  on public.instagram_comment_rules (org_id, is_active);

-- --- what a comment rule did ---------------------------------------------
--
-- One row per comment handled, keyed on the comment id so a redelivered
-- webhook cannot DM the same person twice. Meta retries, and a customer
-- receiving the same automated DM four times is worse than missing one.

create table if not exists public.instagram_comment_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  connection_id uuid references public.instagram_connections(id) on delete cascade,
  rule_id uuid references public.instagram_comment_rules(id) on delete set null,
  comment_id text not null,
  media_id text,
  from_username text,
  comment_text text,
  outcome text not null,
  error text,
  created_at timestamptz not null default now()
);

create unique index if not exists instagram_comment_events_comment_idx
  on public.instagram_comment_events (comment_id);

create index if not exists instagram_comment_events_org_idx
  on public.instagram_comment_events (org_id, created_at desc);

-- --- who can see it ------------------------------------------------------
--
-- A workspace's own rows, readable by its members. The token column is
-- never selected by anything the browser can reach, and writes go through
-- the service role behind a server action.

alter table public.instagram_connections enable row level security;
alter table public.instagram_comment_rules enable row level security;
alter table public.instagram_comment_events enable row level security;

drop policy if exists instagram_connections_read on public.instagram_connections;
create policy instagram_connections_read on public.instagram_connections
  for select using (public.is_org_member(org_id));

drop policy if exists instagram_comment_rules_rw on public.instagram_comment_rules;
create policy instagram_comment_rules_rw on public.instagram_comment_rules
  for all using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));

drop policy if exists instagram_comment_events_read on public.instagram_comment_events;
create policy instagram_comment_events_read on public.instagram_comment_events
  for select using (public.is_org_member(org_id));

notify pgrst, 'reload schema';


-- =====================================================================
-- 25-instagram-automations.sql
-- =====================================================================
--
-- The table is still called instagram_comment_rules because that is what
-- it was when it only did comments. Renaming a live table to improve a
-- name is not worth the outage, so the name is historical and the screen
-- calls these automations.
--
-- What is new is everything that makes an automation worth measuring:
-- buttons on the message, a gate that asks for a follow first, a prompt
-- for an email address, and counters for each so a screen can say what
-- an automation actually did rather than that it exists.

alter table public.instagram_comment_rules
  -- 'comment' fires on a comment; 'dm' fires on a direct message whose
  -- text matches. The default is what every existing row already is.
  add column if not exists trigger_type text not null default 'comment',
  -- Up to three. Each is {label, url} for a link, or {label, payload}
  -- for one the webhook hears about. Instagram refuses a fourth.
  add column if not exists buttons jsonb not null default '[]'::jsonb,
  -- Ask the person to follow before sending the real message.
  add column if not exists follow_gate boolean not null default false,
  add column if not exists follow_gate_message text,
  -- Ask for an email address in the thread and keep what they type.
  add column if not exists ask_email boolean not null default false,
  add column if not exists ask_email_message text,
  -- Shown on the list so an automation is recognisable by its post
  -- rather than by a media id nobody can read.
  add column if not exists media_thumbnail_url text,
  add column if not exists media_caption text,
  -- Counted separately because they answer different questions. sent_count
  -- already exists and means "messages delivered"; a run is a trigger that
  -- matched, which can be larger when a send fails.
  add column if not exists run_count integer not null default 0,
  add column if not exists button_click_count integer not null default 0,
  add column if not exists follower_gain_count integer not null default 0,
  add column if not exists email_count integer not null default 0;

create index if not exists instagram_rules_trigger_idx
  on public.instagram_comment_rules (org_id, trigger_type, is_active);

-- --- where a button click is counted -------------------------------------
--
-- Instagram reports nothing about a web link button being tapped, so a
-- tracked link points here instead and this redirects. That is the only
-- way the number on the screen can be true rather than estimated.
--
-- The id is short and random rather than sequential: it appears in a URL
-- a stranger receives, and a sequential one invites walking the list.

create table if not exists public.instagram_links (
  id text primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  rule_id uuid references public.instagram_comment_rules(id) on delete cascade,
  label text,
  target_url text not null,
  click_count integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists instagram_links_rule_idx
  on public.instagram_links (rule_id);

-- --- the follow gate's memory --------------------------------------------
--
-- A gated automation sends the ask, then has to remember what it was
-- going to send once the person follows. Without this the second half of
-- the conversation has no idea which automation started it.

create table if not exists public.instagram_pending_sends (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  connection_id uuid references public.instagram_connections(id) on delete cascade,
  rule_id uuid references public.instagram_comment_rules(id) on delete cascade,
  ig_user_id text not null,
  stage text not null default 'awaiting_follow',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days'
);

create unique index if not exists instagram_pending_unique
  on public.instagram_pending_sends (org_id, ig_user_id, rule_id);

-- --- captured email addresses --------------------------------------------

alter table public.contacts
  add column if not exists email text;

-- --- what happened, per automation ---------------------------------------
--
-- The events table already logs comments. Direct-message triggers and
-- button clicks belong in the same log, so the screen has one timeline
-- rather than three.

alter table public.instagram_comment_events
  add column if not exists kind text not null default 'comment';

alter table public.instagram_comment_events
  alter column comment_id drop not null;

-- The unique index on comment_id was what stopped Meta's retries sending
-- a person the same DM four times. It has to keep doing that, while
-- letting many rows have no comment id at all.
drop index if exists instagram_comment_events_comment_idx;
create unique index if not exists instagram_events_comment_unique
  on public.instagram_comment_events (comment_id)
  where comment_id is not null;

-- Who the event was about.
--
-- Without it the log can say a message was sent but not to whom, which
-- makes "credit the automation this person was answering" impossible —
-- and crediting the most recent automation for anybody is a number that
-- looks right and is wrong.
alter table public.instagram_comment_events
  add column if not exists ig_user_id text;

create index if not exists instagram_events_person_idx
  on public.instagram_comment_events (org_id, ig_user_id, created_at desc);

-- --- row security ---------------------------------------------------------

alter table public.instagram_links enable row level security;
alter table public.instagram_pending_sends enable row level security;

drop policy if exists instagram_links_rw on public.instagram_links;
create policy instagram_links_rw on public.instagram_links
  for all using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));

drop policy if exists instagram_pending_read on public.instagram_pending_sends;
create policy instagram_pending_read on public.instagram_pending_sends
  for select using (public.is_org_member(org_id));

notify pgrst, 'reload schema';


-- =====================================================================
-- 26-instagram-scoped-id.sql
-- =====================================================================
--
-- Instagram identifies a business by two different numbers, and uses
-- them in different webhooks.
--
--   user_id — the professional account id. Comment webhooks use it.
--   id      — the app-scoped id. Messaging webhooks use it.
--
-- Only the first was stored, so a comment found its workspace and a
-- direct message or a tapped button did not. The lookup failed, the
-- delivery was dropped without a word, and a follow gate could ask a
-- question it was structurally incapable of hearing the answer to.

alter table public.instagram_connections
  add column if not exists ig_scoped_id text;

create index if not exists instagram_connections_scoped_idx
  on public.instagram_connections (ig_scoped_id);

notify pgrst, 'reload schema';


-- =====================================================================
-- 27-instagram-plan-limit.sql
-- =====================================================================
--
-- The same shape as number_limit, and for the same reason: a tier that
-- does not differ from the one below it is a price, not a plan.
--
-- Null means unlimited, which is what a workspace with no plan gets —
-- somebody waiting on billing should not be locked out of the thing
-- they are evaluating.

alter table public.plans
  add column if not exists instagram_limit integer;

comment on column public.plans.instagram_limit is
  'How many Instagram accounts this plan may connect. Null is unlimited.';

update public.plans set instagram_limit = 1 where slug in ('starter', 'starter-yearly');
update public.plans set instagram_limit = 2 where slug in ('growth', 'growth-yearly');
update public.plans set instagram_limit = 3 where slug in ('scale', 'scale-yearly');

-- The feature lists are what the pricing page shows, so a limit that is
-- enforced and not mentioned reads as the product losing a feature.
update public.plans
set features = features || '["1 Instagram account"]'::jsonb
where slug in ('starter', 'starter-yearly')
  and not features @> '["1 Instagram account"]'::jsonb;

update public.plans
set features = features || '["2 Instagram accounts"]'::jsonb
where slug in ('growth', 'growth-yearly')
  and not features @> '["2 Instagram accounts"]'::jsonb;

update public.plans
set features = features || '["3 Instagram accounts"]'::jsonb
where slug in ('scale', 'scale-yearly')
  and not features @> '["3 Instagram accounts"]'::jsonb;

notify pgrst, 'reload schema';


-- =====================================================================
-- 28-instagram-followup.sql
-- =====================================================================
--
-- One message is an answer. Two is a conversation — and the second one,
-- sent a few minutes after somebody has read the first, is where the
-- reply usually comes from.
--
-- Sent on a delay rather than immediately, because two messages landing
-- in the same second read as a malfunction. Null delay means "straight
-- after", which is what somebody who only wants a second paragraph
-- expects.

alter table public.instagram_comment_rules
  add column if not exists followup_message text,
  add column if not exists followup_delay_minutes integer not null default 10,
  add column if not exists followup_count integer not null default 0;

-- --- what is owed, and when ----------------------------------------------
--
-- A queue rather than a timer in the running process: a send due in ten
-- minutes must survive a deploy, and a serverless function that has
-- already returned cannot send anything.

create table if not exists public.instagram_followups (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  connection_id uuid references public.instagram_connections(id) on delete cascade,
  rule_id uuid references public.instagram_comment_rules(id) on delete cascade,
  ig_user_id text not null,
  body text not null,
  due_at timestamptz not null,
  sent_at timestamptz,
  error text,
  created_at timestamptz not null default now()
);

-- One pending follow-up per person per automation. Somebody who
-- comments three times on the same post gets one follow-up, not three.
create unique index if not exists instagram_followups_pending
  on public.instagram_followups (org_id, rule_id, ig_user_id)
  where sent_at is null;

create index if not exists instagram_followups_due
  on public.instagram_followups (due_at)
  where sent_at is null;

alter table public.instagram_followups enable row level security;

drop policy if exists instagram_followups_read on public.instagram_followups;
create policy instagram_followups_read on public.instagram_followups
  for select using (public.is_org_member(org_id));

notify pgrst, 'reload schema';


-- =====================================================================
-- 29-appointment-journeys.sql
-- =====================================================================
--
-- Everything after a visit is the same shape in every trade: care
-- instructions, a check-in a few days later, a request for a review,
-- and a reminder six months on. A dentist calls it a recall, a salon
-- calls it a touch-up, a gym calls it a reassessment, a tutor calls it
-- the next term. The sequence engine already does all of it — it just
-- had no way to be told "when somebody's appointment finishes".
--
-- So: a fourth trigger, and which appointment event starts it.

alter table public.drip_campaigns
  drop constraint if exists drip_campaigns_trigger_type_check;

alter table public.drip_campaigns
  add constraint drip_campaigns_trigger_type_check
  check (trigger_type in ('manual', 'keyword', 'api', 'appointment'));

-- Which event. Null for every other trigger, and ignored by them.
alter table public.drip_campaigns
  add column if not exists trigger_event text;

alter table public.drip_campaigns
  drop constraint if exists drip_campaigns_trigger_event_check;

alter table public.drip_campaigns
  add constraint drip_campaigns_trigger_event_check
  check (
    trigger_event is null
    or trigger_event in ('booked', 'completed', 'cancelled', 'no_show')
  );

create index if not exists drip_campaigns_appointment_idx
  on public.drip_campaigns (org_id, trigger_event)
  where trigger_type = 'appointment' and status = 'active';

notify pgrst, 'reload schema';

-- Scoped to one kind of visit, or to all of them.
--
-- A dentist's six-month cleaning recall should not go to somebody who
-- came in for a root canal, and a salon's "how is the colour holding?"
-- should not go to somebody who came for a trim. Null means every
-- appointment type, which is what most workspaces want on day one.
alter table public.drip_campaigns
  add column if not exists trigger_appointment_type_id uuid
    references public.appointment_types (id) on delete set null;

-- An enrolment that an appointment started, so it is possible to see
-- later why somebody is in a sequence nobody added them to.
alter table public.drip_enrollments
  drop constraint if exists drip_enrollments_enrolled_via_check;

alter table public.drip_enrollments
  add constraint drip_enrollments_enrolled_via_check
  check (enrolled_via in ('manual', 'keyword', 'api', 'import', 'appointment'));

notify pgrst, 'reload schema';


-- =====================================================================
-- 30-white-label.sql
-- =====================================================================
--
-- The product already had tenants: a workspace, its number, its contacts,
-- its team. What it did not have was a way for somebody else's name to be
-- on the outside of it.
--
-- A brand is the front door. It owns a domain, a name, a logo and the
-- support contacts, and every workspace that came in through that door
-- carries its id. Nothing about the data changes — a workspace is still a
-- workspace, isolated from every other one by the same policies as before.
-- What changes is only what the customer sees while they use it.
--
-- Deliberately a separate table rather than columns on organizations:
-- an agency has many client workspaces and one set of branding, and
-- copying the logo URL onto every workspace would mean an agency that
-- changes its logo changes it in forty places, thirty-nine of which go
-- stale.

create table if not exists public.brands (
  id uuid primary key default gen_random_uuid(),

  -- The short name, used for the fallback subdomain: acme.yourdomain.com
  -- works on the day the brand is created, before anybody has touched DNS.
  slug text not null unique
    check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),

  -- The custom domain, lowercase, no scheme and no port: app.acme.com.
  -- Null until the agency points one at us.
  domain text unique
    check (domain is null or domain = lower(domain)),

  name text not null,
  -- The part rendered in the accent gradient, as the platform's own
  -- wordmark splits "Neura" and "Chat". Blank for a single-word name.
  name_accent text not null default '',

  logo_url text not null default '',
  favicon_url text not null default '',
  -- One hex colour. Blank keeps the platform's own accent.
  accent_hex text not null default ''
    check (accent_hex = '' or accent_hex ~ '^#[0-9A-Fa-f]{6}$'),

  site_title text not null default '',
  site_description text not null default '',
  support_email text not null default '',
  support_whatsapp text not null default '',

  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Who may edit a brand's look. An agency, not a workspace: the people here
-- sign in and see their own clients, not a customer's inbox.
create table if not exists public.brand_owners (
  brand_id uuid not null references public.brands (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (brand_id, user_id)
);

create index if not exists brand_owners_user_idx on public.brand_owners (user_id);

-- Which front door a workspace came in through. Null means the platform's
-- own — the owner's direct customers, which is every workspace that
-- existed before this migration ran.
alter table public.organizations
  add column if not exists brand_id uuid references public.brands (id) on delete set null;

create index if not exists organizations_brand_idx on public.organizations (brand_id);

-- --- row level security ---------------------------------------------------

alter table public.brands enable row level security;
alter table public.brand_owners enable row level security;

-- A brand is public by definition: the login page has to render the right
-- logo before anybody has signed in, so the anonymous key must be able to
-- read it. Nothing private lives on this row.
drop policy if exists brands_public_read on public.brands;
create policy brands_public_read on public.brands
  for select using (is_active);

-- No insert, update or delete policy at all. Brands are created by the
-- platform owner and edited by their agency through server actions that
-- check who is asking and then write with the service role, which is the
-- same shape every other administrative write in this app has.

drop policy if exists brand_owners_read_own on public.brand_owners;
create policy brand_owners_read_own on public.brand_owners
  for select using (user_id = auth.uid());

-- --- keeping updated_at honest --------------------------------------------

create or replace function public.touch_brand()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists brands_touch on public.brands;
create trigger brands_touch
  before update on public.brands
  for each row execute function public.touch_brand();

notify pgrst, 'reload schema';


-- =====================================================================
-- 31-events.sql
-- =====================================================================
--
-- Everything that starts an automation today starts inside this product:
-- somebody messages a keyword, a booking is marked done, a comment lands
-- on a post. That covers a business whose whole life is WhatsApp, and
-- not one that runs its own till, its own bookings, its own stock.
--
-- A restaurant is the clear case. The orders live in the restaurant's own
-- panel. What this product should do is listen: an order was placed, a
-- table finished, a bill was paid — and send the right message at the
-- right moment without anybody retyping anything.
--
-- So: an event is a thing that happened, somewhere else, to somebody we
-- can message. It arrives over HTTP with an API key, it is written down
-- whether or not anything acts on it, and the rules that act on it are
-- rows rather than code.
--
-- Written down whether or not anything acts on it is the important half.
-- The question every integration gets stuck on is "did my event even
-- arrive", and a log that only records the ones that matched cannot
-- answer it.

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,

  -- "order.placed", "dining.finished". A dotted name, by convention
  -- rather than by constraint: the sender names their own events and a
  -- list we police here is a list that is always missing one.
  name text not null check (char_length(name) between 1 and 80),

  -- Who it happened to. The contact is resolved on the way in, so the
  -- log can show a name rather than a number, but the number is kept
  -- beside it because a contact can be deleted later.
  contact_id uuid references public.contacts (id) on delete set null,
  wa_id text,

  -- Whatever the sender included. Read by the rules for conditions and
  -- for filling the blanks in a message.
  data jsonb not null default '{}'::jsonb,

  source text not null default 'api' check (source in ('api', 'test')),

  -- What became of it. This is what makes the log worth reading.
  outcome text not null default 'received'
    check (outcome in ('received', 'matched', 'no_match', 'failed', 'ignored')),
  matched integer not null default 0,
  error text,

  created_at timestamptz not null default now()
);

-- The log, newest first, which is the only way anybody reads it.
create index if not exists events_org_time_idx
  on public.events (org_id, created_at desc);

-- And the rule lookup: every event asks "what listens for this name".
create index if not exists events_org_name_idx
  on public.events (org_id, name, created_at desc);

-- --- the rules ------------------------------------------------------------

create table if not exists public.event_automations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,

  name text not null,
  event_name text not null,
  is_active boolean not null default false,

  -- An optional condition on the payload, so one event name can drive
  -- several rules: order.placed where total is over 1000 is a different
  -- message from order.placed where it is not.
  match_field text,
  match_operator text
    check (match_operator is null
      or match_operator in ('equals', 'not_equals', 'contains', 'gt', 'lt', 'exists')),
  match_value text,

  -- What to do about it.
  --
  -- Deliberately only three. A sequence covers everything that needs a
  -- delay or more than one message — "thank you now, review tomorrow" is
  -- a two-step sequence, not a scheduling feature this table has to grow
  -- — and that engine is already running, already tested, and already
  -- knows how to let somebody out of it.
  action text not null default 'send_template'
    check (action in ('send_template', 'start_sequence', 'add_tag')),

  template_id uuid references public.message_templates (id) on delete set null,
  template_language text not null default 'en_US',
  -- One per blank in the template, in order. An entry may be a token
  -- such as {{data.customer_name}}, filled from the event itself — which
  -- is what makes these messages personal where a campaign's cannot be.
  variables text[] not null default '{}',

  campaign_id uuid references public.drip_campaigns (id) on delete set null,
  tag text,
  connection_id uuid references public.waba_connections (id) on delete set null,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists event_automations_lookup_idx
  on public.event_automations (org_id, event_name)
  where is_active;

-- --- row level security ---------------------------------------------------
-- The same shape as every other tenant table. The API route runs as the
-- service role, having already proved which workspace the key belongs to.

alter table public.events enable row level security;
alter table public.event_automations enable row level security;

drop policy if exists events_own_org on public.events;
create policy events_own_org on public.events
  for select using (
    org_id in (select org_id from public.org_members where user_id = auth.uid())
  );

drop policy if exists event_automations_own_org on public.event_automations;
create policy event_automations_own_org on public.event_automations
  for all using (
    org_id in (select org_id from public.org_members where user_id = auth.uid())
  ) with check (
    org_id in (select org_id from public.org_members where user_id = auth.uid())
  );

-- --- keeping updated_at honest --------------------------------------------

create or replace function public.touch_event_automation()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists event_automations_touch on public.event_automations;
create trigger event_automations_touch
  before update on public.event_automations
  for each row execute function public.touch_event_automation();

-- An API key has to be able to say what it may do. The column exists
-- already; this only guarantees a default for rows made before scopes
-- meant anything.
alter table public.api_keys
  alter column scopes set default '{}'::text[];

notify pgrst, 'reload schema';


-- =====================================================================
-- 32-staff-links.sql
-- =====================================================================
--
-- The events API assumed somebody else's software would call it. For a
-- business that already has a till or a booking panel, that is right. For
-- the restaurant that has a WhatsApp number and a notebook, it is a pipe
-- with nothing at the other end — and that is most of them.
--
-- A staff link is the other end. One web address, no login, big buttons:
-- type the customer's number, tap "Bill paid", and the automation runs.
-- A waiter opens it once on their phone and keeps it open all evening.
--
-- No login is the whole point, so the token carries the authority. Twenty
-- four random bytes, revocable, one per workspace — and it can only do
-- the one thing: fire events this workspace has already written rules
-- for. It cannot read a contact, a message or anything else.

create table if not exists public.staff_links (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,

  -- What it is for, so a revoked one can be told from a live one:
  -- "Front counter", "Rahul's phone".
  name text not null default 'Staff link',

  token text not null unique,

  -- Optional, and the reason this is a table rather than a column. A
  -- workspace can hand the counter one link and the delivery staff
  -- another, and take either back without disturbing the other.
  created_by uuid references auth.users (id) on delete set null,
  last_used_at timestamptz,
  uses integer not null default 0,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists staff_links_org_idx on public.staff_links (org_id);

alter table public.staff_links enable row level security;

-- Only the workspace sees its own links. The page that uses one reads it
-- with the service role, having been given the token in the URL — the
-- same shape as the public invoice page, and for the same reason: a
-- policy permissive enough to allow an anonymous token lookup is also
-- permissive enough to allow listing every link on the platform.
drop policy if exists staff_links_own_org on public.staff_links;
create policy staff_links_own_org on public.staff_links
  for all using (
    org_id in (select org_id from public.org_members where user_id = auth.uid())
  ) with check (
    org_id in (select org_id from public.org_members where user_id = auth.uid())
  );

notify pgrst, 'reload schema';


-- =====================================================================
-- 33-instagram-limits.sql
-- =====================================================================
--
-- An automation that answers every comment had no cap of any kind. On a
-- quiet week that is fine. On a reel that takes off it is a business
-- account sending hundreds of unsolicited messages to strangers in an
-- hour, which is what Instagram restricts accounts for — and the account
-- it restricts is the customer's, not ours.
--
-- Worse, a refused send was retried on the next matching comment as if
-- nothing had happened. Repeated refusals are themselves a signal to
-- Meta's integrity systems, so an automation that was already failing
-- made the situation worse the longer it ran.
--
-- Three things here:
--
--   * a count of what has actually been sent, so a limit can be real
--     rather than a guess
--   * limits per account, with conservative defaults, because the right
--     number for a corner shop is not the right number for a brand
--   * one switch that stops everything, instantly, without having to
--     find and turn off each automation in turn

create table if not exists public.instagram_sends (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  connection_id uuid not null references public.instagram_connections (id) on delete cascade,

  -- What it was, so a limit can treat a reply to a comment differently
  -- from an answer to somebody who wrote in first. The second is a
  -- conversation; only the first is unsolicited.
  kind text not null default 'dm'
    check (kind in ('dm', 'private_reply', 'comment_reply', 'followup')),

  created_at timestamptz not null default now()
);

-- The only query this table has: how many in the last hour, and today.
create index if not exists instagram_sends_window_idx
  on public.instagram_sends (connection_id, created_at desc);

alter table public.instagram_connections
  -- Conservative on purpose. An automation nobody is watching should
  -- stop early and be raised deliberately, rather than run until
  -- somebody at Meta decides it has gone too far.
  add column if not exists sends_per_hour integer not null default 30,
  add column if not exists sends_per_day integer not null default 150,

  -- The master switch. Set means every automation on this account is
  -- off, whatever each one says, and the reason is shown on screen.
  add column if not exists automation_paused_at timestamptz,
  add column if not exists automation_paused_reason text;

alter table public.instagram_sends enable row level security;

drop policy if exists instagram_sends_own_org on public.instagram_sends;
create policy instagram_sends_own_org on public.instagram_sends
  for select using (
    org_id in (select org_id from public.org_members where user_id = auth.uid())
  );

notify pgrst, 'reload schema';


-- =====================================================================
-- A lock so two scheduled runs cannot overlap
-- =====================================================================
--
-- Vercel's Hobby plan runs a cron once a day. A reminder set for 11am
-- therefore went out at 3am the following morning, and a one-minute
-- delay took until the next sweep — which is what "it works but it's
-- too late" means.
--
-- The fix is a heartbeat every minute from outside Vercel. That turns a
-- job which ran once a day into one that can still be running when the
-- next minute arrives, and three of these jobs select their work, send
-- it, and only then mark it done:
--
--   * appointment reminders
--   * campaign recipients
--   * drip enrolments
--
-- Run two of those at once and the same customer gets the same message
-- twice. On a broadcast that is the whole list, twice.
--
-- Each engine could claim its own rows, and three separate claims is
-- three chances to get it subtly wrong in code that sends real messages
-- to real people. One lock in front of the runner is smaller, and it
-- covers every job including ones added later.

create table if not exists public.cron_locks (
  name text primary key,
  -- When the holder's claim expires. A run that dies without releasing
  -- does not wedge the schedule for ever; the next run after this time
  -- takes it. Hence a time rather than a boolean.
  locked_until timestamptz not null default now(),
  locked_at timestamptz,
  released_at timestamptz
);

insert into public.cron_locks (name, locked_until)
values ('jobs', now())
on conflict (name) do nothing;

-- Nobody but the service role. There is nothing here for a customer to
-- read, and a lock a browser could take is not a lock.
alter table public.cron_locks enable row level security;

notify pgrst, 'reload schema';


-- =====================================================================
-- Telling the business when a customer books
-- =====================================================================
--
-- A customer books on WhatsApp, the bot confirms it, the row lands in
-- the database — and nobody at the business knows until somebody thinks
-- to open the Appointments screen. For a clinic or a salon that is a
-- customer arriving at a time nobody prepared for.
--
-- Email rather than WhatsApp. Messaging the owner's own number needs an
-- approved template, because the owner has not written to the business
-- in the last 24 hours and never will — it is their own number. A
-- template can take days to approve and some accounts cannot create one
-- at all, so the notification would depend on the thing most likely to
-- be missing.

alter table public.appointment_settings
  add column if not exists notify_on_booking boolean not null default true,

  -- Where the alert goes. Null means the workspace owner's own address,
  -- which is the right default and needs no setting up. A business with
  -- a front desk puts the front desk here.
  add column if not exists notify_email text;

notify pgrst, 'reload schema';


-- =====================================================================
-- Scheduling a template, not just a plain message
-- =====================================================================
--
-- A scheduled message went out as plain text, and WhatsApp only delivers
-- plain text inside 24 hours of the customer's own last message. So the
-- one thing people schedule — a follow-up days later, a reminder next
-- week — was the one thing that could not be delivered. The dispatcher
-- even said "it has to go as an approved template", which was true and
-- impossible: there was nowhere to name one.
--
-- The body stays. With a template it holds the readable text, so the
-- list on screen and the record in the inbox say what was actually sent
-- rather than a template name nobody recognises.

alter table public.scheduled_messages
  add column if not exists template_name text,
  add column if not exists template_language text not null default 'en',

  -- Body variables in order: the first fills {{1}}, the second {{2}}.
  -- Fixed at scheduling time, which is honest — one scheduled message
  -- goes to one person, so there is nothing to personalise later.
  add column if not exists template_variables text[] not null default '{}';

notify pgrst, 'reload schema';


-- =====================================================================
-- Campaign analytics: what actually happened to each message
-- =====================================================================
--
-- A campaign to two thousand students recorded "sent" and stopped
-- there. WhatsApp reports far more than that — one tick when it leaves,
-- two when it reaches the phone, blue when it is read — and those
-- receipts were arriving and being written to the messages table only.
-- The campaign screen could not see them, so "how many have seen it"
-- had no answer anywhere in the product.
--
-- Four columns, each a time rather than a flag: a report wants to say
-- "read at 9:14pm", and a boolean cannot.

alter table public.campaign_recipients
  -- Two ticks: WhatsApp has it on the handset.
  add column if not exists delivered_at timestamptz,
  -- Blue ticks. Absent for anybody who has read receipts switched off,
  -- which is why "not read" is never reported as "not seen".
  add column if not exists read_at timestamptz,
  -- They wrote back. Stamped by the inbound webhook, not inferred from
  -- the inbox later, because a reply only counts as a reply to this
  -- campaign if it arrived after it went out.
  add column if not exists replied_at timestamptz,

  -- Which kind of failure, for the breakdown. The error column keeps
  -- Meta's own sentence for whoever runs the platform; this is the
  -- category the business sees counted.
  add column if not exists failure_kind text;

-- The report reads every recipient of one campaign, and the status
-- webhook finds one recipient by the id Meta sends back.
create index if not exists campaign_recipients_campaign_idx
  on public.campaign_recipients (campaign_id, status);

create index if not exists campaign_recipients_wa_message_idx
  on public.campaign_recipients (wa_message_id)
  where wa_message_id is not null;

-- Finding the campaign a reply belongs to: most recent send to this
-- number, newest first.
create index if not exists campaign_recipients_reply_idx
  on public.campaign_recipients (org_id, wa_id, sent_at desc);

notify pgrst, 'reload schema';


-- =====================================================================
-- The campaign summary, with delivery and reads in it
-- =====================================================================
--
-- The view behind the progress bar counted three things: sent, failed,
-- still queued. A business asking "how many have seen it" was asking
-- about numbers this view did not have, even though WhatsApp had been
-- reporting them all along.
--
-- Read and replied are counted from their timestamps rather than from
-- the status column. A recipient can be read and replied at once, and
-- one status column cannot hold both — which is why the receipts get
-- their own columns and these counts are not mutually exclusive.

create or replace view public.campaign_progress
with (security_invoker = on) as
select
  campaign_id,
  org_id,
  count(*)::bigint as total,
  count(*) filter (where status in ('sent', 'delivered', 'read'))::bigint as sent,
  count(*) filter (where status = 'failed')::bigint as failed,
  count(*) filter (where status = 'pending')::bigint as pending,

  -- Two ticks.
  count(*) filter (where delivered_at is not null)::bigint as delivered,
  -- Blue ticks. Always smaller than delivered, and not a measure of how
  -- many people saw it: anybody with read receipts switched off is read
  -- but never reported as read.
  count(*) filter (where read_at is not null)::bigint as read_count,
  count(*) filter (where replied_at is not null)::bigint as replied
from public.campaign_recipients
group by campaign_id, org_id;

grant select on public.campaign_progress to authenticated;

notify pgrst, 'reload schema';


-- =====================================================================
-- 39-carousel-templates.sql
-- =====================================================================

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


-- =====================================================================
-- 40-assistant-actions.sql
-- =====================================================================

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


-- =====================================================================
-- 41-inbox-speed.sql
-- =====================================================================

-- Why switching conversation was slow.
--
-- The inbox drew its preview lines — the one grey line under each name —
-- by fetching the six hundred most recent messages in the whole
-- workspace and keeping the first one it saw per conversation. That is
-- one query, which is why it looked reasonable, but:
--
--   * it reads six hundred rows including their content JSON to produce
--     at most two hundred short strings;
--   * `messages` is indexed on (org_id) alone, so ordering by created_at
--     means sorting every message the workspace has ever sent;
--   * and it is wrong. A workspace whose busiest chat holds four hundred
--     messages never reaches the quieter conversations at all, so their
--     preview line is simply blank.
--
-- And it ran again on every single click, because choosing a
-- conversation is a change of URL and the whole page is rebuilt.
--
-- This view answers the same question directly: the latest message per
-- conversation, one row each, using the index that already exists on
-- (conversation_id, created_at).
--
-- security_invoker so row-level security still applies as the caller:
-- without it the view would read as its owner and show one workspace's
-- previews to another.
--
-- Safe to run more than once.

create or replace view public.conversation_previews
with (security_invoker = on) as
select distinct on (m.conversation_id)
  m.conversation_id,
  m.org_id,
  m.type,
  m.content,
  m.created_at
from public.messages m
order by m.conversation_id, m.created_at desc;

grant select on public.conversation_previews to authenticated;

-- For everything else that reads a workspace's messages newest-first:
-- the campaign backfill, the exports, the admin screens. The index on
-- (org_id) alone cannot answer those without a sort.
create index if not exists messages_org_created_idx
  on public.messages (org_id, created_at desc);

notify pgrst, 'reload schema';


-- =====================================================================
-- 42-wallet-micros-repair.sql
-- =====================================================================

-- Repairing a wallet that was created before the unit changed.
--
-- The wallet shipped storing paise: amount_cents, balance_after_cents,
-- wallet_balance_cents. It was changed to micros — millionths of a
-- currency unit — because Meta's own rates are not whole paise, and
-- rounding 0.1150 either way is a few per cent wrong on the highest
-- volume message type there is.
--
-- That change was made by editing the same migration file, on the
-- assumption that nobody had run it yet. Anybody who had was left with:
--
--   * wallet_ledger still holding amount_cents and balance_after_cents,
--     because `create table if not exists` does nothing at all to a
--     table that already exists — it does not add the new columns, and
--     it does not complain;
--   * organizations holding BOTH wallet_balance_cents (with the real
--     balance in it) and wallet_balance_micros (added by name, sitting
--     at zero), because `add column if not exists` matches on the name;
--   * and a wallet_move function that writes micros into a table that
--     has no micros columns, so every top-up, every charge and every
--     adjustment fails with "column amount_micros does not exist".
--
-- This converts rather than recreates. A ledger is a record of money; a
-- fresh table would be a tidier way of losing somebody's statement.
--
-- Safe to run more than once, and safe on a database that never had the
-- old shape — every step checks for itself first.

-- ---------------------------------------------------------------------
-- 1. The ledger.

do $$
declare
  v_has_micros boolean;
  v_has_cents boolean;
begin
  -- Nothing to do if the table was never created; part 21 makes it.
  if to_regclass('public.wallet_ledger') is null then
    return;
  end if;

  select
    count(*) filter (where column_name = 'amount_micros') > 0,
    count(*) filter (where column_name = 'amount_cents') > 0
    into v_has_micros, v_has_cents
  from information_schema.columns
  where table_schema = 'public' and table_name = 'wallet_ledger';

  if v_has_micros then
    return;
  end if;

  -- Added nullable, filled, then made not null. Adding a not-null
  -- column to a table with rows in it fails outright.
  alter table public.wallet_ledger add column amount_micros bigint;
  alter table public.wallet_ledger add column balance_after_micros bigint;

  if v_has_cents then
    -- Paise to micros. One paise is ten thousand micros, so a balance
    -- of ₹518 stored as 51800 becomes 518000000.
    update public.wallet_ledger
      set amount_micros = amount_cents::bigint * 10000,
          balance_after_micros = balance_after_cents::bigint * 10000;
  else
    -- A shape nobody recognises. Zero is the only honest answer: it
    -- keeps the row and its description, and does not invent a figure.
    update public.wallet_ledger
      set amount_micros = coalesce(amount_micros, 0),
          balance_after_micros = coalesce(balance_after_micros, 0);
  end if;

  alter table public.wallet_ledger alter column amount_micros set not null;
  alter table public.wallet_ledger alter column balance_after_micros set not null;

  -- The guard that stops a stray minus sign turning a charge into a
  -- credit. The kind column is what says which way the money moves.
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.wallet_ledger'::regclass
      and conname = 'wallet_ledger_amount_micros_check'
  ) then
    alter table public.wallet_ledger
      add constraint wallet_ledger_amount_micros_check check (amount_micros >= 0);
  end if;

  if v_has_cents then
    -- Dropped last, and only once the new columns hold the same money.
    -- Nothing in the application has read these since the unit changed.
    alter table public.wallet_ledger drop column amount_cents;
    alter table public.wallet_ledger drop column balance_after_cents;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. The balance on the workspace.

do $$
declare
  v_has_cents boolean;
begin
  select count(*) > 0 into v_has_cents
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'organizations'
    and column_name = 'wallet_balance_cents';

  if not v_has_cents then
    return;
  end if;

  -- Part 21 added wallet_balance_micros by name, so it already exists
  -- and is zero: wallet_move writes the ledger row before it touches
  -- the balance, and that insert has been failing, so nothing can have
  -- moved the micros figure. Restricted to zero anyway, so a workspace
  -- that has somehow been credited since is not doubled.
  update public.organizations
    set wallet_balance_micros = wallet_balance_cents::bigint * 10000
  where wallet_balance_micros = 0
    and wallet_balance_cents <> 0;

  alter table public.organizations drop column wallet_balance_cents;
end $$;

-- ---------------------------------------------------------------------
-- 3. The old function, if the rename left one behind.
--
-- Changing a parameter's type creates a second function rather than
-- replacing the first, and then every call is ambiguous — which
-- Postgres reports as the function not existing.

drop function if exists public.wallet_move(uuid, text, integer, text, text, boolean);
drop function if exists public.wallet_apply(uuid, text, integer, text, text, boolean);

notify pgrst, 'reload schema';


-- =====================================================================
-- 43-sales-funnel.sql
-- =====================================================================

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


-- =====================================================================
-- 44-ai-credits.sql
-- =====================================================================

-- AI credits: handing out the platform's own AI allowance, workspace by
-- workspace.
--
-- Until now a workspace that never pasted an API key fell through to the
-- platform's key and spent the operator's money on every reply, with
-- nothing counting it and nothing stopping it. This is the meter and the
-- tap.
--
-- Counted in replies, not tokens: one AI answer is one credit. The
-- operator hands out a number a person can reason about, and a business
-- owner reading "312 AI replies left" knows exactly what that means.
--
-- Only the platform's key is metered. A workspace that pastes its own
-- key is spending its own money and is never counted or stopped.

alter table public.organizations
  -- Existing workspaces are filled with this default, which is the point:
  -- nobody on a trial wakes up to an assistant that has stopped.
  add column if not exists ai_credits_granted integer not null default 200,
  add column if not exists ai_credits_used integer not null default 0;

comment on column public.organizations.ai_credits_granted is
  'AI replies granted from the platform''s own key. Not a money balance.';
comment on column public.organizations.ai_credits_used is
  'AI replies already spent against the platform''s key.';

-- What the operator handed out and why. Grants only: a row per reply
-- would be millions of rows to answer a question the two counters above
-- already answer.
create table if not exists public.ai_credit_grants (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  amount integer not null,
  reason text not null default '',
  balance_after integer not null,
  created_at timestamptz not null default now()
);

create index if not exists ai_credit_grants_org_idx
  on public.ai_credit_grants (org_id, created_at desc);

alter table public.ai_credit_grants enable row level security;

drop policy if exists "members read their grants" on public.ai_credit_grants;
create policy "members read their grants" on public.ai_credit_grants
  for select to authenticated
  using (
    org_id in (select org_id from public.org_members where user_id = auth.uid())
    or public.is_platform_admin()
  );

-- No insert or update policy on purpose: grants are written by the
-- platform admin through the service role, never by a workspace.

-- Spending one credit, atomically.
--
-- Security definer so the send path can call it without RLS on
-- organizations getting in the way, and safe as such: the only thing it
-- can do is take credits away from the caller's own workspace. It
-- refuses rather than going negative, which is what stops the overrun
-- when two replies are written at the same moment.
drop function if exists public.spend_ai_credit(uuid, integer);
create or replace function public.spend_ai_credit(p_org_id uuid, p_amount integer default 1)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  spent boolean;
begin
  if p_amount is null or p_amount < 1 then
    return false;
  end if;

  update public.organizations
     set ai_credits_used = ai_credits_used + p_amount
   where id = p_org_id
     and (ai_credits_granted - ai_credits_used) >= p_amount
  returning true into spent;

  return coalesce(spent, false);
end;
$$;

-- Giving a credit back when the provider never answered. Bounded at zero
-- so a double refund cannot mint credits out of nothing.
drop function if exists public.refund_ai_credit(uuid, integer);
create or replace function public.refund_ai_credit(p_org_id uuid, p_amount integer default 1)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.organizations
     set ai_credits_used = greatest(0, ai_credits_used - greatest(0, coalesce(p_amount, 0)))
   where id = p_org_id;
end;
$$;

-- Handing credits out, atomically, with the line that explains it.
--
-- Security definer, and granted to the service role alone. The counter
-- has to move as `granted = granted + n` rather than a read followed by
-- a write, or two people topping up the same workspace at the same
-- moment would each overwrite the other's grant.
drop function if exists public.grant_ai_credits(uuid, integer, text);
create or replace function public.grant_ai_credits(
  p_org_id uuid,
  p_amount integer,
  p_reason text default ''
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  remaining integer;
begin
  if p_amount is null or p_amount = 0 then
    raise exception 'A grant needs a number of replies.';
  end if;

  update public.organizations
     set ai_credits_granted = greatest(ai_credits_used, ai_credits_granted + p_amount)
   where id = p_org_id
  returning ai_credits_granted - ai_credits_used into remaining;

  if remaining is null then
    raise exception 'No such workspace.';
  end if;

  insert into public.ai_credit_grants (org_id, amount, reason, balance_after)
  values (p_org_id, p_amount, coalesce(p_reason, ''), remaining);

  return remaining;
end;
$$;

-- The service role only, for all three.
--
-- Everything that calls these runs on the server with the service key.
-- Granting them to `authenticated` would put them on the public API,
-- where refund_ai_credit would let any member of a workspace wind their
-- own meter back to nothing.
revoke all on function public.spend_ai_credit(uuid, integer) from public, authenticated;
revoke all on function public.refund_ai_credit(uuid, integer) from public, authenticated;
revoke all on function public.grant_ai_credits(uuid, integer, text) from public, authenticated;
grant execute on function public.spend_ai_credit(uuid, integer) to service_role;
grant execute on function public.refund_ai_credit(uuid, integer) to service_role;
grant execute on function public.grant_ai_credits(uuid, integer, text) to service_role;

notify pgrst, 'reload schema';


-- =====================================================================
-- 45-flows.sql
-- =====================================================================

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


-- =====================================================================
-- 46-flow-questions.sql
-- =====================================================================

-- =====================================================================
-- Flows that ask a question
-- =====================================================================
--
-- A flow can now ask a customer something and wait for the answer. When
-- their next WhatsApp message arrives, the webhook has to find out — fast,
-- before the chatbot answers — whether a flow is waiting on this person.
-- This index makes that one lookup quick however many runs pile up.
--
-- Safe to run more than once. Flows work without it; it only makes the
-- check cheaper.

create index if not exists workflow_runs_waiting_contact_idx
  on public.workflow_runs (contact_id, created_at desc)
  where status = 'waiting';

notify pgrst, 'reload schema';


-- =====================================================================
-- 47-human-chat.sql
-- =====================================================================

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

-- 48-assistant-media.sql
alter table public.ai_assistants
  add column if not exists media_library jsonb not null default '[]'::jsonb;

notify pgrst, 'reload schema';

-- 49-reply-audience.sql
alter table public.ai_assistants
  add column if not exists reply_audience jsonb not null default '{}'::jsonb;

alter table public.chatbot_flows
  add column if not exists reply_audience jsonb not null default '{}'::jsonb;

notify pgrst, 'reload schema';

-- 50-agency-panel.sql
alter table public.plans
  add column if not exists brand_id uuid references public.brands (id) on delete cascade;
create index if not exists plans_brand_idx on public.plans (brand_id);
alter table public.coupons
  add column if not exists brand_id uuid references public.brands (id) on delete cascade;
create index if not exists coupons_brand_idx on public.coupons (brand_id);
alter table public.brands
  add column if not exists payment_org_id uuid references public.organizations (id) on delete set null;
alter table public.brands
  add column if not exists payment_provider text not null default '';
alter table public.brands
  add column if not exists per_client_fee_cents integer not null default 20000
    check (per_client_fee_cents >= 0);
alter table public.brands
  add column if not exists yearly_fee_cents integer not null default 1500000
    check (yearly_fee_cents >= 0);
alter table public.brands
  add column if not exists paid_until date;
alter table public.brands
  add column if not exists clients_paid_until date;
alter table public.brands
  add column if not exists billing_note text not null default '';
notify pgrst, 'reload schema';


-- =====================================================================
-- 51-agency-website.sql
-- =====================================================================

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

-- ============================================================
-- 52-contact-merge.sql
-- ============================================================
-- Part 52: one customer on WhatsApp and Instagram, as one contact.
--
-- merge_contacts moves everything that belongs to one contact onto
-- another — conversations, orders, invoices, notes, campaigns, every
-- table that points at a contact — combines their details, and removes
-- the empty one. All in one step: it either happens completely or not
-- at all. Only the server may call it, after checking who is asking.
--
-- contact_merge_dismissed remembers the pairs somebody said are not the
-- same person, so they are not asked again.
--
-- Safe to run more than once.

create table if not exists public.contact_merge_dismissed (
  org_id uuid not null references public.organizations (id) on delete cascade,
  pair_key text not null,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  primary key (org_id, pair_key)
);

alter table public.contact_merge_dismissed enable row level security;

drop policy if exists contact_merge_dismissed_select on public.contact_merge_dismissed;
create policy contact_merge_dismissed_select on public.contact_merge_dismissed
  for select to authenticated
  using (org_id in (select org_id from public.org_members where user_id = auth.uid()));

create or replace function public.merge_contacts(p_org uuid, p_keep uuid, p_drop uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  k public.contacts;
  d public.contacts;
  ref record;
  r record;
  v_main uuid;
begin
  if p_keep = p_drop then
    raise exception 'That is the same contact.';
  end if;

  select * into k from public.contacts where id = p_keep and org_id = p_org for update;
  select * into d from public.contacts where id = p_drop and org_id = p_org for update;
  if k.id is null or d.id is null then
    raise exception 'One of these contacts is not in this workspace.';
  end if;

  if k.wa_id not like 'ig:%' and d.wa_id not like 'ig:%' and k.wa_id <> d.wa_id then
    raise exception 'Both have a different WhatsApp number.';
  end if;
  if k.ig_user_id is not null and d.ig_user_id is not null and k.ig_user_id <> d.ig_user_id then
    raise exception 'Both have a different Instagram account.';
  end if;

  -- A WhatsApp chat from before numbers were recorded has no number on
  -- it, and neither does an Instagram chat, so the two would collide.
  -- Such a chat already sends from the workspace's main number, so that
  -- is the number it is given.
  if exists (select 1 from public.conversations where contact_id = p_drop and connection_id is null)
     and exists (select 1 from public.conversations where contact_id = p_keep and connection_id is null) then
    select id into v_main from public.waba_connections
      where org_id = p_org and status = 'active'
      order by is_default desc nulls last, created_at
      limit 1;
    if v_main is not null then
      update public.conversations c set connection_id = v_main
        where c.contact_id in (p_keep, p_drop)
          and c.connection_id is null
          and coalesce(c.channel, 'whatsapp') <> 'instagram'
          and not exists (
            select 1 from public.conversations x
            where x.contact_id in (p_keep, p_drop) and x.connection_id = v_main
          );
    end if;
  end if;

  -- Every table that points at a contact, found rather than listed, so a
  -- table added later is moved too.
  for ref in
    select c.conrelid::regclass as tbl, a.attname as col
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
    where c.contype = 'f' and c.confrelid = 'public.contacts'::regclass
  loop
    begin
      execute format('update %s set %I = $1 where %I = $2', ref.tbl, ref.col, ref.col)
        using p_keep, p_drop;
    exception when unique_violation then
      -- Only where a duplicate means nothing is lost: the kept contact is
      -- already in that group, or already a lead in the funnel. Anywhere
      -- else, stop and change nothing.
      if ref.tbl::text not in ('contact_group_members', 'public.contact_group_members',
                               'funnel_leads', 'public.funnel_leads') then
        raise exception 'Both contacts have a % row that cannot be combined.', ref.tbl;
      end if;
      for r in execute format('select ctid from %s where %I = $1', ref.tbl, ref.col) using p_drop loop
        begin
          execute format('update %s set %I = $1 where ctid = $2', ref.tbl, ref.col) using p_keep, r.ctid;
        exception when unique_violation then
          execute format('delete from %s where ctid = $1', ref.tbl) using r.ctid;
        end;
      end loop;
    end;
  end loop;

  -- The emptied contact goes first, so its number and Instagram id are
  -- free for the kept one.
  delete from public.contacts where id = p_drop;

  update public.contacts set
    wa_id = case when k.wa_id like 'ig:%' and d.wa_id not like 'ig:%' then d.wa_id else k.wa_id end,
    ig_user_id = coalesce(k.ig_user_id, d.ig_user_id),
    ig_username = coalesce(nullif(k.ig_username, ''), d.ig_username),
    name = coalesce(nullif(k.name, ''), d.name),
    email = coalesce(nullif(k.email, ''), d.email),
    tags = (select coalesce(array_agg(distinct t), '{}') from unnest(k.tags || d.tags) as t),
    custom_fields = coalesce(d.custom_fields, '{}'::jsonb) || coalesce(k.custom_fields, '{}'::jsonb),
    opted_out = k.opted_out or d.opted_out,
    opted_out_at = coalesce(k.opted_out_at, d.opted_out_at),
    opt_out_reason = coalesce(k.opt_out_reason, d.opt_out_reason),
    lead_stage = case when k.lead_stage = 'new' then d.lead_stage else k.lead_stage end,
    lead_score = greatest(k.lead_score, d.lead_score),
    lead_score_reasons = case
      when coalesce(d.lead_score, -1) > coalesce(k.lead_score, -1) then d.lead_score_reasons
      else k.lead_score_reasons end,
    source = coalesce(nullif(k.source, ''), d.source),
    campaign = coalesce(nullif(k.campaign, ''), d.campaign),
    deal_value = greatest(k.deal_value, d.deal_value),
    crm_refs = coalesce(d.crm_refs, '{}'::jsonb) || coalesce(k.crm_refs, '{}'::jsonb),
    created_at = least(k.created_at, d.created_at),
    updated_at = now()
  where id = p_keep;
end;
$$;

revoke all on function public.merge_contacts(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.merge_contacts(uuid, uuid, uuid) to service_role;

notify pgrst, 'reload schema';

-- ============================================================
-- 53-reply-report.sql
-- ============================================================
-- Part 53: how fast customers get an answer (the Reports page).
--
-- reply_report pairs every customer message that needs an answer with
-- the first reply after it, and counts: how long people waited, how many
-- got no answer, who on the team answered, messages per day, and which
-- chats are waiting for a reply right now.
--
-- It runs with the access of the person who opens the page, so it only
-- ever sees their own workspace. It changes nothing.
--
-- Safe to run more than once.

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
  if not public.is_org_member(p_org) then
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

-- ============================================================
-- 54-account-health.sql
-- ============================================================
-- Part 54: the account health checklist on each WhatsApp number.
--
-- Every morning Neura Chat asks Meta about each number (verification,
-- account review, display name, payment method, daily limit, quality,
-- customer messages, templates) and saves the answers here, so the
-- Numbers page and Admin -> Account health show them without asking Meta
-- again. "Check now" on a number refreshes it straight away.
--
-- Adds two columns. Changes no existing data. Safe to run more than once.

alter table public.waba_connections
  add column if not exists health jsonb,
  add column if not exists health_checked_at timestamptz;

notify pgrst, 'reload schema';

-- ============================================================
-- 55-campaign-retries.sql
-- ============================================================
-- Part 55: campaign messages are tried again when WhatsApp refuses them
-- for a reason that can change.
--
-- When WhatsApp is busy, or holds an offer back for the day, the message
-- is queued again and sent a little later (minutes for busy, a day for
-- the daily limit), up to three tries per person. This column counts the
-- tries, so a refusal can never turn into an endless loop of re-sending.
-- Until it exists nothing is retried on its own; "Send again" on the
-- campaign report still works.
--
-- Adds one column. Changes no existing data. Safe to run more than once.

alter table public.campaign_recipients
  add column if not exists attempts integer not null default 0;

notify pgrst, 'reload schema';

-- ============================================================
-- 56-wallet-topup-orders.sql
-- ============================================================
-- Part 56: lets wallet top-ups be recorded.
--
-- Pressing "Pay" on the Wallet page saves the payment as an order before
-- Razorpay opens. The orders table only accepted subscription,
-- onboarding fee, add-on and other, so every top-up was refused with
-- "violates check constraint orders_kind_check" and no money could be
-- added. This adds wallet top-up to the list.
--
-- Changes no existing data. Safe to run more than once.

alter table public.orders drop constraint if exists orders_kind_check;

alter table public.orders
  add constraint orders_kind_check
  check (kind in ('subscription', 'onboarding_fee', 'add_on', 'other', 'wallet_topup'));

notify pgrst, 'reload schema';

-- ============================================================
-- 57-plan-prices.sql
-- ============================================================
-- Part 57: new plan prices, and the ₹5,000 plan covers bulk messaging and
-- Instagram automation only.
--
-- Every platform plan goes up by ₹500 a month or ₹2,000 a year:
--   Starter  ₹1,000 -> ₹1,500 a month    ₹8,000  -> ₹10,000 a year
--   Growth   ₹1,500 -> ₹2,000 a month    ₹10,000 -> ₹12,000 a year
--   Scale    ₹2,000 -> ₹2,500 a month    ₹12,000 -> ₹14,000 a year
--
-- The ₹4,999 a year plan (slug "lauch") keeps its price and now opens only
-- bulk messaging (campaigns and templates), opt-in/opt-out lists, the
-- message wallet and Instagram automation, with one WhatsApp number and
-- one Instagram account. The inbox, contacts, numbers, settings, billing
-- and support always stay on.
--
-- Agencies' own plans are not touched. Prices are set to fixed amounts,
-- so running this twice changes nothing the second time.

update public.plans set price_cents = 150000 where slug = 'starter' and brand_id is null;
update public.plans set price_cents = 200000 where slug = 'growth' and brand_id is null;
update public.plans set price_cents = 250000 where slug = 'scale' and brand_id is null;

update public.plans set price_cents = 1000000 where slug = 'starter-yearly' and brand_id is null;
update public.plans set price_cents = 1200000 where slug = 'growth-yearly' and brand_id is null;
update public.plans set price_cents = 1400000 where slug = 'scale-yearly' and brand_id is null;

update public.plans
set feature_keys = array['campaigns', 'opts', 'wallet', 'instagram'],
    number_limit = 1,
    instagram_limit = 1,
    description = 'Bulk WhatsApp messaging and Instagram automation',
    features = '["Bulk WhatsApp messaging", "Approved message templates", "Opt-in and opt-out lists", "Instagram comment-to-DM automation", "1 WhatsApp number", "1 Instagram account"]'::jsonb
where slug = 'lauch' and brand_id is null;

notify pgrst, 'reload schema';

-- ============================================================
-- 58-team-on-whatsapp.sql
-- ============================================================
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

-- ============================================================
-- 59-team-tasks-v2.sql
-- ============================================================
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
