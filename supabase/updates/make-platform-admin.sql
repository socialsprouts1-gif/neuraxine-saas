-- Make somebody a platform admin.
--
-- A platform admin sees the staff area — every workspace, the plans, the
-- billing screens — rather than only their own organisation. It is not a
-- role inside an organisation: it is one row in platform_admins, keyed on
-- the Supabase auth user.
--
-- Run it in the Supabase SQL editor. Safe to run twice; a second run
-- changes nothing.
--
-- To grant it to somebody else, replace the address in BOTH statements
-- below.
--
-- The person must have signed up first. Before that there is no auth user
-- to point at, so the insert does nothing and the check at the bottom
-- returns no rows — which is the answer: create the account, then run
-- this again.

insert into public.platform_admins (user_id)
select u.id
from auth.users u
where lower(u.email) = lower('neurachats@gmail.com')
on conflict (user_id) do nothing;

-- What the database believes now.
--   one row, is_platform_admin = true   → done
--   one row, is_platform_admin = false  → the insert was blocked; check
--                                         you ran this as the owner
--   no rows                             → no account with that address yet
select
  u.email,
  u.id as user_id,
  (a.user_id is not null) as is_platform_admin,
  u.created_at as account_created,
  u.last_sign_in_at
from auth.users u
left join public.platform_admins a on a.user_id = u.id
where lower(u.email) = lower('neurachats@gmail.com');
