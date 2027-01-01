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
