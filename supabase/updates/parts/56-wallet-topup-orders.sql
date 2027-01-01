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
