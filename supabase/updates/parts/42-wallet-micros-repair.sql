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
  v_has_micros boolean;
begin
  select
    count(*) filter (where column_name = 'wallet_balance_cents') > 0,
    count(*) filter (where column_name = 'wallet_balance_micros') > 0
    into v_has_cents, v_has_micros
  from information_schema.columns
  where table_schema = 'public' and table_name = 'organizations';

  -- Added here rather than assumed. Part 21 adds it by name, so on a
  -- database that has run part 21 it is already there — but a repair
  -- that only works when the thing it is repairing has been half
  -- applied is how this bug happened in the first place.
  if not v_has_micros then
    alter table public.organizations
      add column wallet_balance_micros bigint not null default 0;
  end if;

  if not v_has_cents then
    return;
  end if;

  -- wallet_move writes the ledger row before it touches the balance,
  -- and that insert has been failing, so nothing can have moved the
  -- micros figure. Restricted to zero anyway, so a workspace that has
  -- somehow been credited since is not doubled.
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
