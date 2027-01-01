# Sales funnel, Phase 1: manual test

Run this against a **separate free Supabase project**, never the production one.

## 1. One-time setup

1. **Test database.** Create a free Supabase project. In its SQL editor, paste all of `supabase/setup.sql` and run it.
2. **`.env.local`.** Copy `.env.local.example`. Fill in the test project's URL and keys, `META_APP_SECRET`, `TOKEN_ENCRYPTION_KEY` and `CRON_SECRET`, plus the funnel block at the bottom (steps 4–6 give you the values).
3. **A public URL.** Meta and Razorpay need to reach your machine. Run `npm run dev`, then expose it, for example with `cloudflared tunnel --url http://localhost:3000`, and use that `https://…` address below. Set `NEXT_PUBLIC_APP_URL` to it.
4. **Your workspace and admin rights.** Sign up in the app. In the SQL editor, make yourself a platform admin:
   `insert into platform_admins (user_id) select id from auth.users where email = '<you>';`
5. **The sales number.**
   - Under **Integrations**, connect a test WhatsApp number. Meta's free test number works.
   - In Meta, point the app's webhook at `https://<tunnel>/api/webhooks/whatsapp`.
   - Run `select id from waba_connections;` and put the id in `FUNNEL_CONNECTION_ID`.
6. **The plan.** Under **Admin → Plans**, create the ₹5,000/year plan, then click **Hide** on it so it stays off the pricing page, billing and the upgrade screen. The funnel still sells it. Put its slug in `FUNNEL_PLAN_SLUG`.
7. **Razorpay, test mode.**
   - Under **Integrations** on the same workspace, connect Razorpay with the test `key_id`, `key_secret` and a `webhook_secret`.
   - Under **Admin → Payments**, choose that workspace and Razorpay as the platform gateway.
   - In the Razorpay dashboard (test mode), add the webhook `https://<tunnel>/api/webhooks/payments/razorpay` with the same secret. Tick the events `payment_link.paid`, `payment.captured` and `payment.failed`.
8. **Google Places.** Put a key with **Places API (New)** enabled in `GOOGLE_PLACES_API_KEY`.
9. **Templates** (needed only for the form path, test G).
   - Run `npm run funnel:templates` to see the payloads.
   - Then run `npm run funnel:templates -- --submit`, with `FUNNEL_WABA_ID` and `META_ACCESS_TOKEN` set.
   - Wait for `nc_report_ready` and `nc_payment_retry` to be approved.

Restart `npm run dev` after editing `.env.local`.

## 2. Tests

From your own phone, message the sales number. Keep **Inbox** open in the app beside it.

| # | Do | Expect |
|---|---|---|
| A1 | Send "Hi" | It asks for your Google Maps link, or your business name and city. |
| A2 | Send a real business, e.g. "Glow Salon, Pune" | M1 arrives with **See report** and **Not now**, and the footer "Reply STOP to opt out". |
| A3 | Tap **See report** | The report image arrives with a caption. Every number in it (rating, review count, closed hours, closing time) matches the business's Google listing. Nothing is invented. |
| A4 | Tap **What can fix this?** | The pitch arrives, with **What does it cost?** and **Talk to a person** buttons. |
| A5 | Tap the price button | "7 days at just ₹100. Then ₹5,000/year instead of ₹8,000…" |
| A6 | Tap **Start trial** | A link to `…/api/funnel/pay/<id>` arrives, saying "No AutoPay". |
| B1 | Before paying, tap **I have paid** | "We haven't received your payment yet", with the **same** link. `select count(*) from guest_checkouts;` is still 1. |
| A7 | Open the link and pay with Razorpay's test UPI `success@razorpay` | You land on `/auth/register?claim=…`. WhatsApp gets "Payment received. Welcome…" with the same claim link, once. |
| A8 | Create the account from that page | **Billing** shows the ₹5,000 plan, ending **7 days from now**, with no bonus days. |
| C1 | On a new lead (use another phone, or delete the rows), pay with a failing test method | One "payment didn't go through" message, with **Retry** and **Talk to a person**. A second failure sends nothing more. |
| D1 | At any step, send STOP | Exactly one confirmation, from the inbox's opt-out handler. Nothing more is sent, even if you tap old buttons. `funnel_leads.stage = 'stopped'`. |
| D2 | Then send START | The inbox re-subscribe confirmation. The chat moves to the top of the inbox as **high** priority. The bot does not resume the pitch. |
| E1 | Mid-funnel, type a free question | "Connecting you to our team…". The chat is high priority in the inbox. Further texts get no auto-reply. |
| F1 | Reply to the lead from the NeuraChat inbox | It arrives as a normal message. The whole funnel conversation is visible in the thread. |
| G1 | `curl -X POST https://<tunnel>/api/funnel/optin -H 'Content-Type: application/json' -d '{"phone":"<your number>","business":"Glow Salon","city":"Pune","consent":true}'` | `{"ok":true,…}`, then the `nc_report_ready` template on WhatsApp. Sending the same request again returns `alreadyInFunnel`. |
| G2 | The same request with `"consent":false` | 400, and nothing is sent. |
| H1 | Message a **different** connected number in the workspace | The workspace's own bots answer as before. The funnel is not involved. |
| I1 | In Razorpay, resend the `payment_link.paid` webhook | Nothing new on WhatsApp. The lead stays at `paid`. |

## 3. Useful queries

```sql
select stage, business_name, opt_in_source, checkout_id, link_opened_at from funnel_leads order by created_at desc;
select status, amount_cents, period_days, paid_at, claimed_org_id from guest_checkouts order by created_at desc;
select plan_id, current_period_end from subscriptions order by updated_at desc;
```

## Not in Phase 1

- Follow-ups F1–F3, the link-opened nudge and the day-5 renewal link (Phase 2). The table exists; nothing schedules into it yet.
- The free-text intent classifier and WhatsApp alerts to reps (Phase 2). Free text hands off to a person for now.
- The demo bot and video (Phase 3). Their buttons stay hidden.
