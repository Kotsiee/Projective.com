# Comms build prompts

Messaging, notifications, outbound delivery and discovery search. Evidence:
[`audits/comms.md`](../audits/comms.md) (CAS `M*`, `N*`, `S*`, `D*`). Rulings: Decision #339.
Readiness: PRODUCTION_READINESS §E. Read [`HEADER.md`](HEADER.md) first.

Prompt IDs are `MS*` (messaging), `NT*` (notifications), `SR*` (search) and `CD*` (delivery), so they
never read as the audit's findings or as rulings N1–N4. "EPI" is
[`external-providers.md`](../architecture/external-providers.md).

## Order and waits

1. **NT5** (`00005010`): runnable now.
2. **NT6** (`00001310`): runnable now, its 🧑 first. It may run beside NT5.
3. **CD2** (no migration): after NT5, and once the hosted prerequisites below exist.
4. **Z1**: last.

## Stops

| Question | Stops | Recommendation |
| :-- | :-- | :-- |
| 🧑 What wakes the badge's long-poll when a notification is inserted in SQL (#726 flag (a)) | NT6, before any code | Option (i): the dispatch trigger posts every row and the route bumps the version |
| 🧑 Voyage's written no-training terms, before `EMBEDDINGS_ENABLED` (#339 (d); #340 T5) | Nothing in code | Never switch it on in a committed file |

**Hosted prerequisites for CD2.** A hosted staging project and a deployed app at a public HTTPS
origin (PRD-G9, OPERATIONS OPS7; [`deployment-runbook.md`](../architecture/deployment-runbook.md) §3
and §7). The owner sets every secret and every dashboard setting. No agent types, pastes or echoes a
secret, and no agent changes a hosted setting.

- **Vault:** `CRON_APP_URL` and `COMMS_DISPATCH_SECRET`, written by
  `npm run cron:vault -- --env-file <file>` (#514 (g)), and the `comms.dispatch_webhook` flag on.
- **Resend:** `notify.<domain>` and `news.<domain>` verified, with SPF, DKIM, Return-Path and DMARC
  (EPI §8.5 setup 1–3); `RESEND_API_KEY`, `MAIL_FROM`, and the webhook endpoint
  `https://<origin>/api/comms/webhooks/resend` with its secret as `RESEND_WEBHOOK_SECRET`.
- **GoTrue:** EPI §8.5 setup 4's hosted runbook (SMTP, Site URL, templates, rate limit).
- **Push:** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.
- **Text**, once the owner holds the Twilio tokens (#339 flag (n); PRD-E8 stays 🟡 until then): the
  three Twilio keys, a Messaging Service, geo-permissions limited to launch markets, and the status
  callback `https://<origin>/api/comms/webhooks/twilio`.
- **Newsletter** (CD1 Option A, #502; EPI §8.5 setup 8): in Resend, the segment, the topics `General`
  and `Changelog` (default subscription `opt_out`) and the four `contact.*` events on the webhook. In
  `security.platform_params`: `newsletter_provider_segment_id`, `newsletter_provider_topic_ids` and
  `newsletter_mail_from`. Then the `newsletter.provider_sync` flag.

## Track rules

- `comms.fn_notify` never raises and never rolls back its caller: it runs inside escrow and stage
  RPCs. A handler may add a `RAISE WARNING`; it never re-raises.
- No private-zone content reaches any SaaS (EPI §3.5 rule 2). A push carries a title, a same-origin
  deep link and a notification id; an email or text carries the title and the link. None ever
  carries a message body, a notification body or a payload.
- Mandatory catalogue types ignore preferences and snooze. Only `overrides_quiet_hours` types break
  quiet hours for push and SMS (ruling N3 (a)). A hard bounce blocks every category for that address;
  an unsubscribe blocks Marketing only (ruling N3 (b)).
- Every inbound provider webhook follows EPI §3.3: a capped raw body, a timing-safe signature check
  with a 300 s tolerance, the `comms.delivery_events (provider, provider_event_id)` key claimed in the
  same transaction as the effect, 2xx for handled, replayed and ignored events, and ids only in logs.
- There is no browser Realtime client: live updates come from server routes only (ruling N2).
- The message cursor stays a message id. A JavaScript timestamp loses the microseconds the keyset
  needs, so RED D-27 is declined, not owed (#591).
- A one-to-one conversation deleted for oneself returns with the next incoming message; a group or an
  entity channel never does (#595).

## Readiness rows

A row that needs a provider account or hosted configuration is 🟡 when it is built and proved
locally, and ✅ only when CD2 proves it on a hosted project.

| Row | Gate · Crit | Work order | Flips when |
| :-- | :-- | :-- | :-- |
| PRD-E4, E5, E6 | UAT · Critical | CD2 | CD2 passes (E6: EPI §8.5 setup 4's runbook, step 5) |
| PRD-E7, E10 | PROD · High | CD2 | CD2 passes |
| PRD-E8 | PROD · Normal | NT5, then CD2 | 🟡 on placeholders and callback tests; ✅ on CD2 with the Twilio tokens |
| PRD-E11, E14 | PROD · Normal | CD2 | CD2 passes; E14 also needs `news.<domain>` verified and `newsletter_mail_from` set |
| PRD-E16, E19, E20, E21 | — | None yet | — |

## Prompts

### NT5 — SMS through Twilio: built now on placeholder keys; the switch shows only when configured

> **Status 2026-11-28:** open and runnable now (NT2, NT4 and MS4 have landed; `00005010` is free). No Twilio transport exists; `dispatch-transports.ts:57` still says "SMS (NT5) is
> still to come".

```text
PROMPT NT5: SMS through Twilio — built on placeholder keys; the switch shows once it is configured

ROLE: Backend engineer. Its waits, NT2 and NT4, have landed.

CONTEXT:
  - Ruling: build everything Twilio needs now, with XXXX-XXXX placeholders, while the owner obtains
    the tokens; the SMS switch renders only once Twilio is configured (Decision #339, the P3 row on
    flag (n); root CLAUDE.md §3.11).
  - Findings: no row of the notification catalog routes to SMS today. SMS is the last transport, and
    only for security alerts and session-starting-now reminders, because of per-message cost and
    SIM-swap exposure. CAS D5 (SMS rendered as a selectable transport that can never send). ST2 rewrote
    NotificationsSection.tsx: the SMS column renders today with "nothing is sent yet" copy drawn
    from the liveness map (data.delivery, services/comms/channel-liveness.ts, which reads the
    transport registry). EPI §8.6: the Messaging Service, status callbacks verified with
    X-Twilio-Signature, geo-permissions. supabase/config.toml's [auth.sms.twilio] (:394) scaffolds
    GoTrue's own Twilio block for Level 1 phone OTP.
  - PRODUCT_SPEC §Notifications rule 2 names the time-critical types that break quiet hours for
    push and SMS: a session starting in minutes, a security alert, a failed payout.

FILES:
  - supabase/migrations/00005010_seed_notification_catalog.sql ('sms' added to the default
    channels of account.password_changed, account.new_device_login, session.reminder_5m and
    payout.failed, plus any other security-alert row the grep finds; nothing else)
  - packages/backend/services/comms/{transport-twilio.ts (new), dispatch-transports.ts} + tests
  - apps/web/routes/api/comms/webhooks/twilio.ts (new, thin: X-Twilio-Signature over the full URL
    and the sorted form parameters, timing-safe, then fn_record_delivery_event with provider
    'twilio' and provider_event_id = the MessageSid and MessageStatus)
  - apps/web/features/settings/{components/sections/NotificationsSection.tsx,
    core/notifications-model.ts + its test} (no new settings
    field: the liveness map's data.delivery.sms is the smsAvailable this prompt asks for)
  - packages/backend/core/env.ts; .env.example (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and
    TWILIO_MESSAGING_SERVICE_SID = XXXX-XXXX; SUPABASE_AUTH_SMS_TWILIO_AUTH_TOKEN at :123 leaves);
    packages/backend/core/env-manifest.ts (TWILIO_AUTH_TOKEN is planned("COMMS NT5") today: make
    the three keys live app entries, and drop the cli SUPABASE_AUTH_SMS_TWILIO_AUTH_TOKEN entry);
    supabase/config.toml (the GoTrue block reads the same names; `enabled` stays false, because
    switching phone OTP on is the identity track's call)
  - packages/types/comms/catalog.ts + catalog.contract.test.ts; supabase/probes/sms_routing.sql
    (new)
  - documentation: EPI §8.6 (the runbook: the Messaging Service, geo-permissions limited to launch
    markets, SMS-pumping protection), §3.4, §10; SYSTEM_ARCHITECTURE's env contract; ROUTING.md
    (the callback route); PRODUCT_SPEC.md §Notifications (which types may text) and :95-97 (remove
    the marker once email, push and SMS have each shipped)

STEPS:
  1. Twilio is configured when TWILIO_ACCOUNT_SID matches ^AC[0-9a-f]{32}$, TWILIO_AUTH_TOKEN is 32
     hex characters and TWILIO_MESSAGING_SERVICE_SID matches ^MG[0-9a-f]{32}$; placeholders count as
     absent. One name per secret: config.toml's auth_token reads env(TWILIO_AUTH_TOKEN), and
     SUPABASE_AUTH_SMS_TWILIO_AUTH_TOKEN leaves .env.example.
  2. The transport POSTs to the Messages API with MessagingServiceSid, To = the claimed confirmed
     phone, Body = the title and the short link (no body text, EPI §3.5 rule 4), and StatusCallback
     = the webhook URL. 2xx → sent (provider_ref = the SID); a 4xx for an invalid number → failed,
     and the number joins comms.channel_suppressions for sms; 429 or 5xx → failed, for the sweep's
     back-off.
  3. smsAvailable is data.delivery.sms, which flips once the Twilio transport registers (no second
     flag). The whole SMS ("Text") column and its master switch render only while it is true
     (#339 flag (n)); delete the "Nothing is sent by text message yet" copy
     (features/settings/core/notifications-model.ts:52) and its test line. A
     person with no confirmed phone sees the switch disabled, with the reason and a link to verify
     a phone (§3.11), but only once the identity track has shipped phone verification; until then
     the column does not render for them.
  4. Catalog: the four types above (and any other security-alert row) gain 'sms'. Record the rule
     in PRODUCT_SPEC §Notifications: a text message carries only a security alert, a session
     starting in minutes or a failed payout.
  5. Dev Context Switcher: no new axis. ST2's notificationDelivery axis already draws every channel
     live or off; check that it covers the SMS column.

SAME CHANGE: migrations edited in place (the seed) + the catalog contract test + database/comms
docs; PRODUCT_SPEC (the SMS rule and the marker); ROUTING; the env contract and env-manifest.ts.

SQL SESSION: run probes with `npm run test:probes`; at most 2 SQL sessions at once on the one
local DB, on disjoint migration files, each announcing its resets; finish with your own clean
`npm run test:probes:fresh`. Never beside MS4 or NT3 (00005010).

ACCEPTANCE:
  - sms_routing.sql: a new-device login for a user with a confirmed phone and SMS on → an sms
    delivery row, which stays inside quiet hours (overrides_quiet_hours); message.new never routes
    to sms.
  - With the placeholders, no SMS transport registers and the settings page shows no SMS column
    (notificationDelivery = auto); notificationDelivery = live shows it.
  - Callback tests: a bad signature → 400; a valid "delivered" → the delivery is delivered; a
    replay is a no-op.
```

### CD2 — The hosted delivery proof: every outbound channel sends for real on staging

> **Status 2026-11-23:** open; ⏳ NT5 and the hosted prerequisites ("Stops" above; staging is PRD-G9, which
> OPS7 brings up by architecture/deployment-runbook.md, #512 ruled 2026-12-11). NT2, NT3,
> NT4 and CD1 have landed. The owner deferred it twice (#484), and neither run built any of it. The
> `--check` gap is ruled (Decision #484, flags (a) and (c)) and written into FILES and step 1 below.

```text
PROMPT CD2: The hosted delivery proof — every outbound channel sends for real on staging

ROLE: Release / platform engineer. Runs after NT5 has merged (NT2–NT4 and CD1 have), against the
hosted STAGING project only. No migration. It writes one script and one bearer-guarded read, and
records one runbook pass. YOU (the owner) run the sends from your own terminal; this session reads
the output you paste.

CONTEXT:
  - The flip rule ("Readiness rows" above): PRD-E4, E5, E7, E8, E10, E11 and E14 are 🟡 when
    built and proved locally, and this prompt proves each on a hosted project. PRD-E6's remainder
    is EPI §8.5 setup 4's hosted runbook, step 5 ("Prove it").
  - The hosted wiring is the owner's ("Hosted prerequisites for CD2" above). Never type, paste, echo or log a secret, and
    never change a hosted setting. The script reports names, presence and shape only (the
    cron:vault rule: print names, never a value), and it prints ids, never addresses or tokens.
  - The script cannot see the hosted app's environment (RESEND_API_KEY, MAIL_FROM, the VAPID pair,
    the Twilio keys), so the app reports its own liveness (ruled: Decision #484). GET
    /api/comms/dispatch, behind the same constant-time COMMS_DISPATCH_SECRET bearer as the POST,
    answers deliverySources() (services/comms/channel-liveness.ts) as the dispatcher and each
    channel by name with ✓ / ✗ only. It also reports RESEND_WEBHOOK_SECRET and the Twilio callback
    token as present ✓ / ✗ (#484 flag (c)). Any other bearer gets the same 404.
  - Resend publishes test recipients for delivered, bounced and complained outcomes
    (…@resend.dev). Check its current docs for the exact addresses.

🧑 PREREQUISITES — STOP first and list, by name, everything in the "Hosted prerequisites" list that the
--check mode cannot see yet. Run nothing else until I say they are set.

FILES:
  - scripts/delivery-smoke.ts (new) + `npm run smoke:delivery` with its line in package.json's "//scripts"
    (the smoke:stripe pattern; not part of `npm run test`). It reads its target only from
    variables I export in my own shell (DELIVERY_SMOKE_ORIGIN, DELIVERY_SMOKE_SUPABASE_URL,
    DELIVERY_SMOKE_SERVICE_ROLE_KEY, DELIVERY_SMOKE_INBOX, DELIVERY_SMOKE_PHONE, and
    DELIVERY_SMOKE_DISPATCH_SECRET, the bearer for the liveness read: #484 flag (a)), never from a
    file, and never prints one.
  - apps/web/routes/api/comms/dispatch.ts (the GET), features/notifications/core/dispatch-ssr.ts,
    a route test; documentation/architecture/ROUTING.md (the GET row)
  - documentation/architecture/external-providers.md (§8.1, §8.2, §8.5,
    §8.6: each runbook step marked done on staging with the date; §10)
  - documentation/architecture/SYSTEM_ARCHITECTURE.md §Scheduled jobs (the comms Vault secrets)
  - documentation/readiness/production-readiness.md and readiness/user-flows.md (the PJ rows of case g)

STEPS:
  1. `--check`: presence and shape only. The dispatch route answers 404 to a wrong bearer, and its
     GET answers the liveness map to the right one (every channel ✓ except sms until Twilio is
     set); /api/notifications/push/config answers 200; vault.secrets holds CRON_APP_URL and
     COMMS_DISPATCH_SECRET (names only, never decrypted_secrets); comms.dispatch_webhook is on;
     security.platform_params holds newsletter_provider_segment_id and
     newsletter_provider_topic_ids, and the newsletter.provider_sync flag is on (CD1 Option A). It
     prints a table of names with ✓ / ✗.
  2. `--send <case>`, each case printing ids only, and each waiting for my "seen" where a human
     must look:
     a. auth (PRD-E6): a recovery from /forgot-password for the test inbox and a password change →
        both branded emails arrive, DKIM passes, the reset link is /forgot-password?step=reset
        with no address in it, and the logo loads.
     b. dispatch (PRD-E4, E5): the service role calls comms.fn_notify for the test account with a
        mandatory type → its email delivery goes queued → sent within 60 s, then delivered through
        the Resend webhook. A forced transport failure is retried by comms-dispatch-sweep.
     c. suppression (PRD-E10): a throwaway account on the bounced test address → the address is
        suppressed for every category, exactly one account.email_undeliverable exists, and a second
        mandatory notice comes back 'suppressed'. The complained address → Marketing only.
     d. push (PRD-E7): I enable "Alerts on this device" in Chrome on the staging origin; a mandatory
        notice shows a system notification whose click opens the in-app path.
     e. sms (PRD-E8, only when Twilio is configured): a new-device login for the test account with
        a confirmed phone → one text carrying the title and the link, then a delivered callback.
     f. newsletter (PRD-E11, E14): subscribe the test inbox → one confirmation mail from
        news.<domain>; Confirm → confirmed, and the contact appears in the provider list; the
        mail's one-click unsubscribe → unsubscribed_at set.
     g. projects mail (USER_FLOWS PJ-17, 60, 61, 71, 72), each case once its prompt has merged: a
        stage.invite email and the mail to an address with no account (PROJECTS NO1 ✅, #566;
        that mail needs `project_invite_mail_enabled`, off until counsel), a schedule.event_invite email and push, an
        event.reminder_email, a digest (PROJECTS NO2 ✅, #565), and a guest invitation through the
        transport PROJECTS NO4 gives it.
  3. Flip each proved row to ✅ with the date, "staging" and the smoke run's ids. A case that
     could not run keeps its 🟡 and says what is missing. Production repeats EPI §8.5 setup 4 and
     `smoke:delivery --check` as part of PRD-G8's go-live: write that line into EPI §8.5.

ACCEPTANCE:
  - `smoke:delivery --check` prints no ✗ on staging (sms excepted until Twilio is live).
  - A route test: GET /api/comms/dispatch with a wrong bearer → 404; with the right one → names and
    ✓ / ✗ only, no value.
  - Every case that ran has its ids in the readiness evidence.
  - None of CD2's readiness rows is ❌ (PRD-E8 may stay 🟡 until Twilio is live).
```

### NT6 — The notification badge holds a long-poll instead of a 30 s poll

> **Status 2026-12-11:** open, handed over from O·WP13's step 4 (Decision #726). It stops at its
> 🧑 first: what wakes the hold. Never beside IDENTITY MIN1 on `00001310`.

```text
PROMPT NT6: The notification badge holds a long-poll instead of a 30 s poll

ROLE: Full-stack engineer. 🧑 DECISION first; one SQL step under option (i) or (ii).

CONTEXT:
  - Ruling: an ETag long-poll first (SSE later); caches invalidate through KV version keys bumped by
    the writing service, with TTL as the backstop (Decision #339, ruling N2). O·WP13's step 4, the
    badge, moved here because MS3's long-poll serves chats only (Decision #726).
  - Today: UserActions.island.tsx starts startInboxPolling
    (apps/web/features/notifications/core/notification-state.ts), a setTimeout chain that GETs
    /api/notifications/summary every POLL_MS (30 s) while the tab is visible, at once on becoming
    visible, and every BURST_POLL_MS under the dev burst. The route answers at once, with no ETag
    and no hold (NotificationInboxBackendService.summary → comms.get_notification_summary).
  - The pattern: MS3's chat long-poll (apps/web/features/messaging/routes/since-handler.ts,
    GET /api/messaging/since): If-None-Match, a 25 s hold on watchCacheVersion
    (packages/backend/core/kv.ts), 304 when nothing is new, Retry-After: 5 with no shared store.
  - The gap: a notification is inserted in SQL (comms.fn_notify, 00001310) on many paths, so no TS
    writer can bump a version key after each insert. The AFTER INSERT trigger
    on_notification_created_dispatch (comms.fn_dispatch_notification) reaches
    POST /api/comms/dispatch only for a row with an email, push or SMS channel, and only while
    comms.dispatch_webhook is on. The inbox's own writes (read, seen, archive, read-all) run in
    NotificationInboxBackendService and can bump the key directly.

🧑 DECISION (before any code): what wakes the hold when a notification arrives?
  (i) ⭐ The dispatch trigger posts every new notification, in-app included, and the dispatch
      route bumps the recipient's version key before it sends anything. It reuses a signed
      transport that exists, and the hold wakes at once.
  (ii) comms.fn_notify bumps a per-recipient sequence row, which the hold re-reads by primary key
      every few seconds. No pg_net dependency, but reads while it holds.
  (iii) Keep the visible-tab 30 s poll and record NT6 as declined.
  Recommendation: (i), with the hold's own end as the TTL backstop.

FILES (under (i)):
  - supabase/migrations/00001310_functions_comms_notifications.sql (fn_dispatch_notification's
    channel filter, edited in place)
  - apps/web/features/notifications/core/dispatch-ssr.ts and
    packages/backend/services/comms/NotificationDispatchService.ts (bump first) + tests
  - apps/web/routes/api/notifications/summary.ts (thin) over a handler in since-handler.ts's shape
  - packages/backend/services/comms/NotificationInboxBackendService.ts (the inbox writes bump)
  - apps/web/features/notifications/core/{notification-state.ts, NotificationService.ts} + tests
  - documentation/database/comms/Functions.md; ROUTING.md (the /api/notifications/summary row);
    SYSTEM_ARCHITECTURE.md where ruling N2's live poll is described

STEPS:
  1. Reproduce: a counting test over startInboxPolling shows one summary GET per POLL_MS while the
     tab is visible.
  2. Build the wake signal as ruled. Under (i) the route bumps the version before dispatching, and
     bumps even when no external channel is due; a row with only in_app sends nothing else.
  3. GET /api/notifications/summary answers with an ETag (a hash of the summary). Given a matching
     If-None-Match it holds up to 25 s on the recipient's version key, then answers 200 with the
     new summary and ETag, or 304. With no shared store it answers at once with Retry-After, as the
     since route does.
  4. notification-state.ts loops on conditional GETs while the tab is visible: it re-arms at once
     after a 200 or 304, backs off after an error or a Retry-After, and stops when the tab hides.
     The dev burst keeps its cadence. No fixed POLL_MS interval remains.
  5. With the dispatch webhook off (local, and any deploy without Vault), the hold still ends at
     25 s and re-reads, so the badge is never staler than one hold and never loops faster than
     Retry-After (#726 flag (b)).

ACCEPTANCE:
  - Under (i), a notification inserted for a user wakes that user's held summary within a second,
    and another user's hold stays asleep.
  - Marking a notification read in one tab updates the badge in another within one hold.
  - The counting test shows one held request at a time per visible tab, and no fixed 30 s poll
    remains in notification-state.ts.
```

### Z1 — Comms docs sweep

> **Status 2026-12-15:** open; runs last.

```text
PROMPT Z1: Comms, notifications and search docs sweep

ROLE: Documentation steward. Docs only; no code. Runs after every prompt above has merged.

STEPS:
  1. Rollup, not restatement (documentation/CLAUDE.md rule 2): link to the source of truth instead
     of copying it. Read documentation/database/{comms,search}/*, the messaging, reputation and
     accounts parts of business/product-spec/, finance-model §16.7, PRODUCT_MANAGEMENT.md (the
     Notification delivery, Scheduled notification and Inbox folder rows), the messaging, caching
     and env-contract parts of architecture/system-architecture/, ROUTING.md and
     architecture/external-providers.md (§3.2's push row, §3.4, §8, §10, §11).
  2. Mark the architecture's end-to-end encryption passages **Planned** after MVP (Decision #339, the
     P3 row on flag (j)), and state what is true now: the server reads messages by design, because
     the Tier 2 mask, previews, search and dispute evidence need the text, and Supabase encrypts the
     database at rest. Mark an SSE stream for typing and presence **Planned** (ruling N2).
  3. Check that every **Not built yet** marker a prompt built is gone, and that every one left names
     its prompt or its open 🧑.
  4. audits/comms.md: re-check each "landed, not re-checked" ID against the code. Delete what is
     fixed and add its ID to "Closed"; keep what is open, with an owner. Resolve each #339 flag.

ACCEPTANCE: grep -rn "Not built yet" documentation/business shows no #339 or #338 P4 marker for built
work; audits/comms.md has no unchecked ID; every function and trigger the MS and SR prompts named
(DONE.md) appears in documentation/database/{comms,search}/*.
```
