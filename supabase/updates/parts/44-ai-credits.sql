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
