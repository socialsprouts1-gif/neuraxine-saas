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
