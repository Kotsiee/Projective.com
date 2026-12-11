# Comms Build Prompts — Claude Code Work Orders for Messaging, Notifications, Delivery & Discovery Search

> **Status: WORK ORDERS, not binding.** Self-contained Claude Code prompts for Wave 2 **track M**
> ([`FOUNDER_QUESTIONNAIRE.md`](FOUNDER_QUESTIONNAIRE.md) Part B §B.3): messaging, notifications,
> outbound delivery and discovery search. They close the open findings of
> [`COMMUNICATIONS_ASSETS_SEARCH_AUDIT.md`](COMMUNICATIONS_ASSETS_SEARCH_AUDIT.md) (CAS `M*`, `N*`,
> `S*`, `D*`) and the open rows of [`PRODUCTION_READINESS.md`](../readiness/PRODUCTION_READINESS.md)
> §E (§0.1), under the owner's rulings on **Decision #339** (N1–N4 and the P3 rows).
>
> **Verified against code 2026-11-23 at `f2e25929`.** 4 open, 0 partly done, 14 done (§0 ledger).
> Runnable now: NT5; NT6, which stops at its 🧑 first (added 2026-12-11 by Decision #726).
>
> **This file holds open work only.** A session that runs a prompt prunes it here when it finishes
> (§1's closing duty; [`build-prompts.md`](../reference/build-prompts.md) §2).
>
> Paste each prompt into its **own fresh session**, after the standard header (§1). Every prompt
> cites its evidence by finding ID and its ruling as `(Decision #NNN, ruling X)`. **Prompt IDs** are
> `MS*` (messaging), `NT*` (notifications), `SR*` (search) and `CD*` (delivery; merged in from the
> retired `COMMS_DELIVERY_BUILD_PROMPTS.md`), so that they never read as the audit's `M*` / `N*` /
> `S*` findings or as the questionnaire's rulings N1–N4.
>
> **A prompt marked 🧑 DECISION stops** and puts the named question to a human before it changes
> behaviour, with the options and a recommendation; §0.3 lists every open stop. Migrations are
> **edited in place** (root `CLAUDE.md` §1), and every prompt names the category file it edits.
>
> **Roadmap note: end-to-end encrypted chat is Planned after MVP** (Decision #339, the P3 row on
> flag (j)). Nothing here builds it. The server reads messages by design, because the Tier 2 mask,
> previews, search and dispute evidence need the text, and Supabase encrypts the database at rest.
> Z1 marks SYSTEM_ARCHITECTURE's two end-to-end encryption passages Planned.

---

## 0. Run order & dependencies

### 0.0 Done

Read a removed prompt with `git show <text at>:<path>`. The path is this file, except CD1, whose
text is in `documentation/readiness/COMMS_DELIVERY_BUILD_PROMPTS.md`.

| ID  | What landed                                                                                      | Commit                                                    | Text at    |
| :-- | :----------------------------------------------------------------------------------------------- | :-------------------------------------------------------- | :--------- |
| MS1 | `cht-` thread `ref`, the thread summary, `comms.inbox_tails`, project-stamped DMs                | `44382c08` (branch commit `bbcf3506` is not in this repo) | `f2e25929` |
| MS2 | One send door `sendMessage(actor, ref)`; `cht-` the only routed form; the project's DM group     | `4958c708` (#508; readiness `c33aef1f`)                   | `f2e25929` |
| MS3 | ETag long-poll on the chat's KV version: new messages, edits and deletes reach an open chat; comms out of Realtime; inbox reads keyed by the viewer's version (#591) | `9be8fbbc` | `b9f37ba8` |
| MS4 | `message.new` / `message.mention` from `comms.tg_notify_message`; a muted thread is quiet; each notice links its conversation (#590) | `a2e952db` | `df5c518b` |
| MS5 | Mute and delete-for-me are server state (`comms.set_dm_muted`, `comms.set_dm_deleted`; a one-to-one conversation back with the other person's next message, a group only when added back, a channel never); reactions written as the reader's own row, one of `REACTION_EMOJI`, telling the author (`message.reaction`); Read receipts and Typing hidden; the pop-out composer solid (#595) | `639b8180` | `8d7611a2` |
| NT1 | The engine obeys quiet hours, escalation, digests and collapse; `notify_engine.sql`              | `2f9a9bb6`                                                | `f2e25929` |
| NT2 | Fresh dispatch route on a Vault bearer, claimed deliveries, retry sweep (#344 (a))               | `ee275e93` (digest mail left as PRD-E15)                  | `f2e25929` |
| NT3 | Resend email transport, signed bounce webhook; a hard bounce blocks the address                  | `153f20d9` (transport `527b4cd6`)                         | `f2e25929` |
| NT4 | Web Push: VAPID transport, the device control, `sw.js` handlers, the manifest                    | `322c4dc9`, `a7ceeb92` (reaping is PRD-E18)               | `f2e25929` |
| SR1 | HNSW `ef_search` 200 + iterative scan, `search_path = ''`, unit-length guard; dead definers gone | `481aa59a`, `6f09b3ce` (+ T·E8 `dd4206d3`)                | `f2e25929` |
| SR2 | Bounded discovery query, per-caller embedding budget, hourly backfill job, Voyage key shape      | `1174c896` (+ T·W1 `bc805dff`)                            | `f2e25929` |
| SR3 | A signed-in viewer's context re-ranks Home and a no-words browse at `context_affinity` 0.25 (`search.fn_nearest_for_viewer`); KV-shared neighbours; pages are slices of one order (#585) | `b60d9125` | `53980e90` |
| SR4 | Load and delivery efficiency rank: `reliability_efficiency` 1.75 beside `workload` 1.50, a Standing-scaled term for freelancers, teams and their services, read through `org.profiles_index` (a team at its active members' mean) (#587, #615) | `4187e5f2` (#615) | `247fd743` |
| CD1 | Newsletter double opt-in, one-click unsubscribe, Turnstile, Resend contacts sync (#480, #502)    | `2f0feffd`, `cc591846`                                    | `f2e25929` |

Left open by these, with no prompt here: #502 flag (d) (whether an opt-in made on Resend's
preference page counts; the owner's question), and the §E rows in §0.1's last line.

### 0.1 PRODUCTION_READINESS §E — row → work order

| Row     | Gate | Crit     | Work order | The row flips when                                                               |
| :------ | :--- | :------- | :--------- | :------------------------------------------------------------------------------- |
| PRD-E4  | UAT  | Critical | CD2        | ✅ on CD2 (built locally: NT2)                                                   |
| PRD-E5  | UAT  | Critical | CD2        | ✅ on CD2 (built locally: NT3)                                                   |
| PRD-E6  | UAT  | Critical | CD2        | ✅ on CD2 (AU5 built it, #448; EPI §8.5 setup 4's hosted runbook, step 5)        |
| PRD-E7  | PROD | High     | CD2        | ✅ on CD2 (built locally: NT4)                                                   |
| PRD-E8  | PROD | Normal   | NT5 → CD2  | 🟡 on placeholders + callback tests · ✅ on CD2, once you hold the Twilio tokens |
| PRD-E10 | PROD | High     | CD2        | ✅ on CD2 (built locally: NT3)                                                   |
| PRD-E11 | PROD | Normal   | CD2        | ✅ on CD2 (built locally: CD1)                                                   |
| PRD-E14 | PROD | Normal   | CD2        | ✅ on CD2, once `news.<domain>` is verified and `newsletter_mail_from` is set    |

**The flip rule.** A row that needs only the app and the database (E3, E9: both closed, #591, #595)
is ✅ when its prompt's acceptance passes locally. A row that needs a provider account or hosted configuration (E4–E8, E10,
E11, E14) is 🟡 when it is built and proved locally, and ✅ only when CD2 proves it on a hosted
project. PRD-E6, PRD-C15 and PRD-M3 set that precedent.

**What each tier needs from §E.** MVP's row closed with MS3 (PRD-E3 ✅, #591), and UAT's E9 with MS5
(✅, #595). UAT now needs only CD2's E4–E6 cases. Rows with no work order here: E15 (PROJECTS NO2 ✅,
#565), E18 (PROJECTS NO3 ✅, #567), E16, E19, E20 and E21 (none yet; MS4 found E19, #590; MS5 found E20
and E21, #595); PRD-E13 and E17 closed with PROJECTS CH3 (#560).

### 0.2 Run order

| Phase                       | Prompts              | Why this order                                                                                                                                                                      |
| :-------------------------- | :------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **2 — Live**                | ✅ MS3 landed (#591) | Landed: the long-poll addresses a chat by MS2's `cht-` refs, and every door bumps its version (ruling N2).                                                                          |
| **3 — Notifications**       | NT5 → CD2            | CAS §2.5's order ends with SMS (ruling N3). CD2 then proves every outbound channel on a hosted project.                                                                             |
| **3b — Chat on the engine** | ✅ MS4 → ✅ MS5       | Landed: MS4 emits `message.*` into the fixed engine, with `cht-` links (#590); MS5 made every chat control persist, mute first (ruling N3 (d); #595).                                |
| **3c — The badge**          | NT6                  | From O·WP13 (#726): the summary's long-poll, after its 🧑 on the wake signal. Never beside IDENTITY MIN1 (`00001310`).                                                              |
| **4 — Search**              | ✅ SR3 → ✅ SR4       | Landed: SR3 re-ranks by the viewer's own context (#585); SR4 ranks on load and delivery efficiency (#587, #615).                                                                     |
| **Last**                    | Z1                   | Docs sweep, the end-to-end encryption roadmap marker and the CAS status column.                                                                                                     |

**The SQL lane.** Every open prompt except CD2 and Z1 edits `supabase/migrations`, so each counts
against Part B §B.0's cap of two SQL sessions on the one local DB, a cap shared with every other
track.

| Prompt | Migration files it edits (in place)                              |
| :----- | :--------------------------------------------------------------- |
| NT5    | `00005010`                                                       |
| NT6    | `00001310` (under its 🧑's option (i) or (ii); none under (iii))  |

**Waves.**

| Wave | SQL slot A                                   | SQL slot B                                   | App lane               | Starts when                                                                                   | §E rows that flip       |
| :--- | :------------------------------------------- | :------------------------------------------- | :--------------------- | :-------------------------------------------------------------------------------------------- | :---------------------- |
| 1    | ✅ MS4 (#590)                                 | ✅ MS3 (#591)                                | —                      | —                                                                                             | E3 ✅ (#591) · E9 🟡    |
| 2    | **NT5** (`00005010`)                         | ✅ MS5 (#595)                                 | —                      | now (MS3 and MS4 have landed)                                                            | E8 🟡 · E9 ✅ (#595)    |
| 2b   | —                                            | **NT6** (`00001310`)                         | —                      | now, its 🧑 first; never beside IDENTITY MIN1                                                 | —                       |
| 3    | ✅ SR3 (#585)                                 | —                                            | **CD2** (no migration) | CD2: NT5 merged and §0.3's hosted prerequisites | E4–E8, E10, E11, E14 ✅ |
| 4    | ✅ SR4 (#615)                                 | —                                            | —                      | —                                                                                             | —                       |
| Last | —                                            | —                                            | **Z1** (docs)          | every prompt above merged                                                                     | —                       |

MS3 (#591), MS4 (#590) and MS5 (#595) have landed, so NT5 may run now; every mute, wherever it is
made, now writes `is_muted`, so MS4's quiet muted threads hold for all of them.

These cannot run in parallel because they edit the same files:

- None: NT5 (`00005010`) and NT6 (`00001310`) edit different migrations (SR3 landed, #585; MS5,
  #595; SR4, #615).

**Cross-track file conflicts** (the §B.0 hot files first):

- **`00001300` (comms).** No prompt here edits it any more (MS5 landed, #595). MS5 closed SEC L7's
  reaction half by construction (`message_reactions_emoji_set`: one of six emoji, never text), so the
  trust track's L7 prompt skips `comms.message_reactions`.
- **`00002510` (grants).** One writer at a time across all tracks. No prompt here edits it any more
  (SR3 landed, #585; MS5, #595).
- **`features/devtools` + `dev-seam.ts`.** NT5 here, only if it edits the axis (SR3's
  `contextRanking` landed, #585); other tracks' axis-adding steps elsewhere.
- **`00005010` (the notification catalog).** Several tracks add rows to it (C·WP3 notices, F·DB4's
  schedule-failure notice, P·WP1's claim-TTL notices; EX2's landed, #548; PROJECTS NO1's, #566; EX1 needed none, #569; PROJECTS FL4's, #570). One writer at a
  time; here NT5 (MS4 ✅, #590).
- **The shared cache primitives (RED WP10a, landed `7f6b43d5`).** MS3 consumed the KV version keys
  and added `watchCacheVersion` beside them (#591); SR3 used `cachedGlobal(key, ttlMs, fetch)` (#585) from
  the same file (`packages/backend/core/kv.ts`). No prompt here edits `core/cache.ts`.
- **`MessagingBackendService.ts`, `conversations-ssr.ts`, `live-queries.ts`,
  `ChatFeed.island.tsx`.** No prompt here (MS5 landed, #595); T&S R2 landed (#635; MS3 landed, #591; PROJECTS CH4
  landed, #559; CH3 landed, #560; CH1 landed, #562).
- **`00001400`, `00002510` and the `search` schema.** The identity track's erasure (SEC G16, CAS
  S17) and the trust track's search grants and policies (SEC G13–G15, T&S P2d step 5) no longer wait on
  SR3 (#585) or SR4 (#615), which edited none of them.
- **`00000016` (`comms.dm_threads`).** The trust track's P2b adds `marketplace_window_until`; MS5
  landed (#595), so nothing here holds the file.
- **`services/explore/live-view.ts`.** The "Similar" rail's cache (RED D-17) is the optimisation
  track's; SR3 did not touch it (#585).
- **`packages/backend/core/env.ts`, `env-manifest.ts`, `.env.example` and SYSTEM_ARCHITECTURE's
  Environment Variable Contract.** NT5 appends keys, and so do other tracks: pull first, append
  only.
- **No prompt here edits the other §B.0 hot files:** `00001240` (finance money), `00001155`
  (sessions), `00001020` (workspaces), `00001060` (erasure), `stripe-webhook.ts` + `00001230`, and
  `live-wallet.ts` / `wallet-scope.ts`.

**Cross-track waits** (⏳ = waits for):

- O·RED WP13 (D-08, the chrome endpoint) landed (`3ae0cf84`); the badge it left is NT6 (#726).
  Its badge step moved here as NT6 (#726), because MS3's long-poll serves chats only.
- NT6 never runs beside IDENTITY MIN1, which also edits `00001310`.
- CD2 ⏳ NT5, and a hosted staging project (PRD-G9: OPS6 built its config and runbook, #512; OPS7
  brings it up).

### 0.3 Open decisions and human stops

| #    | Question                                                                                                                          | Stops                         | Recommendation                                                          |
| :--- | :-------------------------------------------------------------------------------------------------------------------------------- | :---------------------------- | :---------------------------------------------------------------------- |
| 🧑 5 | Owner gate, not a build stop: Voyage's written no-training terms before `EMBEDDINGS_ENABLED` (Decision #339 (d); #340, ruling T5) | Nothing in code               | Never switch it on in a committed file                                  |
| 🧑 6 | NT6: what wakes the badge's long-poll when a notification is inserted in SQL (Decision #726 flag (a))                            | NT6 before any code           | (i): the dispatch trigger posts every row; the route bumps the version |

**Hosted (CD2's 🧑 PREREQUISITES).** A hosted staging Supabase project and a deployed app at a
public HTTPS origin (PRD-G9; DEPLOYMENT_RUNBOOK.md §3 brings it up in OPS7, and its §7 lists what
this prompt needs there). You set every secret and every dashboard setting
yourself:

- Vault: `CRON_APP_URL` and `COMMS_DISPATCH_SECRET`, written by
  `deno task cron:vault --env-file <file>` (OPS1, #514 (g)), and the `comms.dispatch_webhook` flag
  on.
- Resend: `notify.<domain>` and `news.<domain>` verified, with SPF, DKIM, Return-Path and DMARC (EPI
  §8.5 setup 1–3). Also `RESEND_API_KEY`, `MAIL_FROM`, and the webhook endpoint
  `https://<origin>/api/comms/webhooks/resend` with its secret as `RESEND_WEBHOOK_SECRET`.
- GoTrue: EPI §8.5 setup 4's hosted runbook (SMTP, Site URL, templates, rate limit).
- Push: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.
- Text (when you have them): the three Twilio keys, a Messaging Service, geo-permissions limited to
  launch markets, and the status callback `https://<origin>/api/comms/webhooks/twilio`.
- The newsletter (CD1 Option A, #502; EPI §8.5 setup 8's runbook): in Resend, create the segment and
  the topics `General` and `Changelog` (default subscription opt_out), and add the four `contact.*`
  events to the webhook. In `security.platform_params`, set `newsletter_provider_segment_id`,
  `newsletter_provider_topic_ids` and `newsletter_mail_from`. Then turn the
  `newsletter.provider_sync` flag on.

No agent types, pastes or echoes a secret, and no agent changes a hosted setting. **Twilio tokens**
(#339 flag (n)): you obtain them; PRD-E8 stays 🟡 until then.

### 0.4 Notes for the coordinator

- No prompt here depends on Wave 1's other open items: whether `project_stages.create_category` is
  stored as a label (#338 P4; ranking never reads it), the
  FX margin (#337 M5), the Agency contract-rate fee (#252 against #187), or any ⚖️ item.
- RED D-27 (encode `(created_at, id)` in the message cursor) is listed under this track by the
  optimisation file, but MS3 declined it (#591): the code keeps a message-id cursor on purpose,
  because a JavaScript timestamp loses the microsecond precision the keyset needs (`live-queries.ts`
  §Cursors). Record it as declined, not as owned.
- A reading applied, not a stop: a one-to-one conversation deleted for oneself returns with the next
  incoming message, while a group or an entity channel never does (MS5 wrote the rule into
  PRODUCT_SPEC §Messaging E, #595).
- Not written here, because they are outside §B.3's track M row: CAS M11 (edit or delete one's own
  message, with a re-mask), M18 (voice-memo drift), M21 (Zod on the messaging GET routes), N4/N5
  (payload hygiene and legacy keys: #336 (e), #57 (a)), N7 beyond `message.*`, S21 (lexical
  relevance), S33 (the jobs session seeded `search-query-log-retention` dormant until the identity
  track writes `search.fn_prune_query_logs`; SEC G13 is the trust track's P2d), CAS §3 (F1–F33:
  files, streaming and the inspector) and D4 (the asset picker's `--fw-bold` title,
  `features/files/styles/asset-picker.css:115`, still open). Z1 lists each one as Open with no
  owner, unless another track's file claims it (PROJECTS CH1 closed M11, #562).

---

## 1. Standard header — paste above EVERY prompt

```text
You are working in the Projective monorepo (Deno 2.x; apps/web Fresh 2 + Vite + Preact islands
with @preact/signals; packages/ui the pure-CSS BEM design system @projective/ui; packages/types the
Zod SSOT @projective/types; packages/backend fat services @server/services/*; supabase/migrations
Postgres with RLS everywhere; Deno KV for cross-isolate caches; Voyage voyage-4 vectors in
pgvector).

Before writing code:
  1. Read the root CLAUDE.md and every sub-directory CLAUDE.md on the paths you touch (at least
     documentation/CLAUDE.md, packages/ui/CLAUDE.md, and documentation/database/CLAUDE.md when SQL
     changes), then documentation/reference/guardrails.md and
     documentation/reference/pr-checklist.md.
  2. Read documentation/architecture/COMMUNICATIONS_ASSETS_SEARCH_AUDIT.md (CAS) and the finding
     IDs your prompt cites in SECURITY_MODERATION_AND_AI_GAPS.md (SEC),
     PROJECTIVE_REDUNDANCY_AND_OPTIMIZATION_AUDIT.md (RED, with ADC Q7, Q8, Q11 in
     its §2) and documentation/api/EXTERNAL_PROVIDERS_AND_
     INFRASTRUCTURE_SPECIFICATION.md (EPI §3, §5, §8).
  3. Read the OWNER RULINGS on Decision #339 in full (rulings N1–N4 and the P3 rows):
     grep -n '^| 339 |' documentation/reference/decisions/decisions-122-126.md. Then read the rows
     your prompt cites (#335, #338, #340, #341, #343), and grep documentation/reference/decisions/
     README.md for the surface you touch. At minimum also read #10, #88, #147, #148, #156, #173,
     #179, #180, #203, #204, #306 and #308.
  4. Read documentation/database/{comms,search}/{Tables,Functions,Policies}.md for the objects you
     change, and documentation/architecture/FOUNDER_QUESTIONNAIRE.md Part B §B.0 (hot files).
  5. Read documentation/architecture/COMMS_BUILD_PROMPTS.md §0 (run order, locks, stops, and the
     PRODUCTION_READINESS §E rows §0.1 maps to your prompt). File:line refs were last checked on
     2026-11-23 at f2e25929: re-check each against the current tree before relying on it; another
     track may have landed since.

Hard rules (merge gates; reject your own diff if any of these fails):
  Messaging and notifications
  - comms.fn_notify never raises and never rolls back its caller: it runs inside escrow and stage
    RPCs. A handler may add a RAISE WARNING; it never re-raises.
  - No private-zone content reaches any SaaS (EPI §3.5 rule 2). A push carries a title, a
    same-origin deep link and a notification id; an email or SMS carries the title and the link.
    None of them ever carries a message body, a notification body or a payload (rule 4).
  - Mandatory catalog types ignore preferences and snooze; only overrides_quiet_hours types break
    quiet hours for push and SMS (Decision #339, ruling N3 (a)). A hard bounce blocks every
    category for that address; an unsubscribe blocks Marketing only (ruling N3 (b)).
  - Every inbound provider webhook follows EPI §3.3: a capped raw body, a timing-safe signature
    check with a 300 s tolerance, the comms.delivery_events (provider, provider_event_id) key
    claimed in the same transaction as the effect, 2xx for handled, replayed and ignored events,
    and ids only in logs.
  - Every machine-to-app entry point (the dispatch webhook, cron routes) checks its bearer in
    constant time and answers 404 otherwise (the apps/web/routes/api/finance/cron/* pattern).
  - A secret whose value is XXXX-XXXX or the wrong shape counts as absent (EPI §3.2). Committed
    files hold placeholders only; real keys live in .env.local, Vault or the host's secret store.
  - Islands never touch Supabase or @server/*, and there is no browser Realtime client: live
    updates come from server routes only (root CLAUDE.md §2; Decision #339, ruling N2).
  SSOT & architecture
  - Migrations are consolidated and EDITED IN PLACE (supabase/migrations/vvvvtooo_type_purpose.sql).
    Never append ALTER TABLE ADD COLUMN / ALTER TYPE ADD VALUE patches or a new "fix" file. Each
    statement goes in its category file: 0 enums/tables · 1 functions/triggers · 2 policies/grants
    · 3 views · 4 indexes · 5 seed (00005060 = scheduled jobs).
  - comms and search are deny-by-default for EXECUTE (00002510). Grant a new function explicitly,
    to the narrowest role, or not at all. A SECURITY DEFINER function pins search_path = '' and
    schema-qualifies everything.
  - A schema or RPC-contract change lands with its Zod schema (packages/types/{comms,messaging,
    explore,slugs}), the backend mapper and documentation/database/{comms,search}/* in the SAME
    change. Never drop a column, table or FK without asking me.
  - Thin routes: HTTP parse + Zod + auth guard ONLY. Logic lives in packages/backend/services/*
    and returns ServiceResult<T> (#10). Route slugs are prefixed and opaque; uuids do not route
    (#88).
  - Signal-first state; useEffect only for external APIs (fetch loops, visibility, push, audio).
  - Path aliases only; folders components/ islands/ styles/ hooks/ wrappers/ types/ core/; no src/.
  - JSDoc on exports; // #region [Name] … // #endregion; no meta-comments.
  UI (DESIGN_SYSTEM.md; root CLAUDE.md §3)
  - Token-only pure CSS + strict BEM; no inline style= except packages/ui styleVars().
  - A control that renders must do something (§3.11). A transport, toggle or action that cannot
    work yet is not rendered, or renders locked with its reason (LockedDialog). Never a dead switch.
  - Anti-tag: metadata is inline --text-secondary text; containers only for controls, lifecycle
    statuses, required disclosures and counts. Changing figures are tabular-nums.
  - Press feedback is transform: scale() only, removed under BOTH reduced-motion channels.
  - A new or changed @projective/ui component updates the DESIGN_SYSTEM.md §C.1 roster in the
    same change.
  Product
  - Business rules land in documentation/business/PRODUCT_SPEC.md, with concrete numbers in
    documentation/business/finance-model.md. A prompt that builds a rule marked **Not built yet**
    (Decision #NNN, ruling X) or **Planned** removes that marker in the same change.
  - A lifecycle or state change updates documentation/PRODUCT_MANAGEMENT.md in the same change. No
    bespoke statuses; nothing hard-deleted (archive, revoke, lifted_at).
  - A route or URL change updates documentation/architecture/ROUTING.md in the same change.
  - Every new simulatable axis gets its Dev Context Switcher control in the same change:
    DevOverrides + DEV_DEFAULTS, the DevOption list, the DevContextPanel control, and reflect() set
    AND delete (apps/web/features/devtools/core/dev-context.ts, apps/web/utils/dev-seam.ts). A dev
    cookie is honoured only under DENO_ENV=development (the pj.dev.embeddings pattern).
  - A NEW contradiction between source docs: do not pick a side. Add a decision row (the newest
    documentation/reference/decisions/decisions-*.md + a README index line; re-check the index for
    a number collision right before you write) and ask me.

SQL session rules (for every prompt that edits supabase/migrations):
  - There is ONE local Supabase DB. At most 2 SQL sessions run at once, on disjoint migration
    files. `deno task db:reset` is standing-approved; announce every run to the other sessions
    before you start it.
  - Reproduce first: a probe under supabase/probes/ wrapped in BEGIN … ROLLBACK (or a Deno unit
    test). Run probes with `deno task test:probes`.
  - Finish with your own clean `deno task test:probes:fresh` (it resets, then runs every probe),
    with no other session resetting during that run.

Verification: `deno task check`, `deno task lint`, `deno task test:unit` (the theme-engine
failures are pre-existing, Decisions #96 (a) and #157 (m): compare any red test with main before
calling it yours), and `deno fmt` on the files you touched only, never a directory. Docs are CRLF in
the working tree: edit them with the editor tools, never sed, and judge `deno fmt --check` on an LF
copy. A packages/* edit needs a dev-server restart (no HMR). For a UI prompt also run
`deno task dev`, sign in as the seeded personas (documentation/database/Seed.md) and capture 1440,
900 and 390 px screenshots in light, dark, data-contrast="high" and data-motion="reduced".
This checkout may be shared with other sessions: never switch branch, never stash, and stage only
your own hunks. Commit on the branch you were given with a clear message; do not push, and do not
open a PR unless I ask.

Readiness (Decision #444): in the same change, update documentation/readiness/
PRODUCTION_READINESS.md: the §E row(s) that §0.1 maps to your prompt (status, and evidence naming
your commit and decision); recompute the §E line and the three tier rows of the Scoreboard (score =
Σ weight × credit / Σ weight; ✅ 1 · 🟡 0.5 · ❌ 0; Critical 3 · High 2 · Normal 1; ⏸ rows
excluded); add one line to §Score history. The flip rule (§0.1): a row needing a provider account
or hosted config is 🟡 when built and proved locally, ✅ only on CD2. Update USER_FLOWS.md if a
flow's status changes. A gap you find and do not fix gets a new row at the end of §E, never silence.

When you finish, do the closing duty (documentation/reference/build-prompts.md §2) in the same
commit as the work:
  - In documentation/architecture/COMMS_BUILD_PROMPTS.md: a done prompt leaves the file. Delete its
    section and add its row to §0's Done ledger (ID · what landed · commit · text at <commit>^). A
    partly done prompt keeps only its open steps, with their numbers unchanged, under one rewritten
    Status line. A ruled 🧑 stop becomes the ruled step, with its decision number.
  - Treat any step you built for another prompt the same way, in the file that holds it.
  - Run git grep -n "<ID>" documentation/ and update every place that still calls it open: the
    PRODUCTION_READINESS / USER_FLOWS Track cells, the audit's Status column, other prompts' waits,
    and this file's row in documentation/reference/build-prompts.md §3.
  - If the file has no prompts left, delete it, log it in build-prompts.md §4 and repoint its links.
```

---

## 2. Messaging

Every messaging prompt has landed (MS1–MS5, §0.0), and what they left open is closed: PRD-E19
(seeded notices, found by MS4, #590), PRD-E20 (a reaction reaches an open chat without a reload) and
PRD-E21 (no chat header offers Pop out chat on a phone), both found by MS5, #595, all three by #627.

---

## 3. Notifications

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
  - Findings: CAS §2.1 (SMS is in 0 of 112 catalog rows); §2.3; §2.5 step 5 (SMS last, and only
    for security alerts and session-starting-now reminders, because of per-message cost and
    SIM-swap exposure); D5 (SMS rendered as a selectable transport that can never send). ST2 rewrote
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

SQL SESSION: run probes with `deno task test:probes`; at most 2 SQL sessions at once on the one
local DB, on disjoint migration files, each announcing its resets; finish with your own clean
`deno task test:probes:fresh`. Never beside MS4 or NT3 (00005010).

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

> **Status 2026-11-23:** open; ⏳ NT5 and the hosted prerequisites (§0.3; staging is PRD-G9, which
> OPS7 brings up by DEPLOYMENT_RUNBOOK.md, #512 ruled 2026-12-11). NT2, NT3,
> NT4 and CD1 have landed. The owner deferred it twice (#484), and neither run built any of it. The
> `--check` gap is ruled (Decision #484, flags (a) and (c)) and written into FILES and step 1 below.

```text
PROMPT CD2: The hosted delivery proof — every outbound channel sends for real on staging

ROLE: Release / platform engineer. Runs after NT5 has merged (NT2–NT4 and CD1 have), against the
hosted STAGING project only. No migration. It writes one script and one bearer-guarded read, and
records one runbook pass. YOU (the owner) run the sends from your own terminal; this session reads
the output you paste.

CONTEXT:
  - The flip rule (COMMS_BUILD_PROMPTS.md §0.1): PRD-E4, E5, E7, E8, E10, E11 and E14 are 🟡 when
    built and proved locally, and this prompt proves each on a hosted project. PRD-E6's remainder
    is EPI §8.5 setup 4's hosted runbook, step 5 ("Prove it").
  - The hosted wiring is the owner's (§0.3, "Hosted"). Never type, paste, echo or log a secret, and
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

🧑 PREREQUISITES — STOP first and list, by name, everything in §0.3's "Hosted" list that the
--check mode cannot see yet. Run nothing else until I say they are set.

FILES:
  - scripts/delivery-smoke.ts (new) + `deno task smoke:delivery` with a $comment in deno.json
    (the smoke:stripe pattern; not part of `deno task test`). It reads its target only from
    variables I export in my own shell (DELIVERY_SMOKE_ORIGIN, DELIVERY_SMOKE_SUPABASE_URL,
    DELIVERY_SMOKE_SERVICE_ROLE_KEY, DELIVERY_SMOKE_INBOX, DELIVERY_SMOKE_PHONE, and
    DELIVERY_SMOKE_DISPATCH_SECRET, the bearer for the liveness read: #484 flag (a)), never from a
    file, and never prints one.
  - apps/web/routes/api/comms/dispatch.ts (the GET), features/notifications/core/dispatch-ssr.ts,
    a route test; documentation/architecture/ROUTING.md (the GET row)
  - documentation/api/EXTERNAL_PROVIDERS_AND_INFRASTRUCTURE_SPECIFICATION.md (§8.1, §8.2, §8.5,
    §8.6: each runbook step marked done on staging with the date; §10)
  - documentation/architecture/SYSTEM_ARCHITECTURE.md §Scheduled jobs (the comms Vault secrets)
  - documentation/readiness/PRODUCTION_READINESS.md and USER_FLOWS.md (the PJ rows of case g)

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
  - None of CD2's §0.1 rows is ❌ (PRD-E8 may stay 🟡 until Twilio is live).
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
    (packages/backend/core/kv.ts), 304 when nothing is new, Retry-After: 5 without Deno KV.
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
     new summary and ETag, or 304. Without Deno KV it answers at once with Retry-After, as the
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

---

## 4. Discovery search

Every search prompt has landed (SR1–SR4, §0.0). What SR4 left open has no prompt here: a Standing
row that was never recomputed holds the column default 0.5 rather than the platform median (#615
flag (a)), which is Standing's to close.

---

## 5. Last — Docs

### Z1 — Comms, notifications and search docs sweep, and the audit status

> **Status 2026-11-23:** open; runs last, after every other prompt in this file has merged.

```text
PROMPT Z1: Comms, notifications and search docs sweep

ROLE: Documentation steward. Docs only; no code. Runs after every prompt above has merged.

CONTEXT:
  - Rulings: end-to-end encrypted chat is Planned after MVP, with encryption at rest now (Decision
    #339, the P3 row on flag (j)); an SSE stream follows the long-poll later (ruling N2). Each
    prompt above already updated the docs its own change touched (the same-change rule); this
    sweep closes what is left and records status.
  - Each built rule's **Not built yet** marker was removed by the prompt that built it; a marker
    that remains must name its prompt or its open 🧑 (§0.3).

FILES: documentation/database/{comms,search}/*; business/PRODUCT_SPEC.md (§Messaging E,
§Notifications, §Reputation & Discovery, the in-app-only bullet :95-97, the sitemap row :3714,
:4668-4669); business/finance-model.md §16.7; PRODUCT_MANAGEMENT.md (the Notification delivery,
Scheduled notification and Inbox folder rows); architecture/SYSTEM_ARCHITECTURE.md (§The
Notification Engine, §Caching Strategy, §Discovery, the end-to-end encryption passages :685-686 and
:2705-2706, the env contract); architecture/ROUTING.md; api/EXTERNAL_PROVIDERS_AND_
INFRASTRUCTURE_SPECIFICATION.md (§3.2's push row, §3.4, §8, §10, §11);
architecture/COMMUNICATIONS_ASSETS_SEARCH_AUDIT.md (a Status column on §8: Fixed by <prompt>, or
Open with an owner); the #339 decision row (each flag Resolved with its ruling and prompt, or Open
with an owner).

STEPS:
  1. Rollup, not restatement (documentation/CLAUDE.md rule 2): link to the source of truth instead
     of copying it.
  2. Mark SYSTEM_ARCHITECTURE's end-to-end encryption passages **Planned** after MVP, and state what
     is true now: the server reads messages by design, because the Tier 2 mask, previews, search
     and dispute evidence need the text, and Supabase encrypts the database at rest. Mark an SSE
     stream for typing and presence **Planned** (ruling N2).
  3. Check that every **Not built yet** marker a prompt above built is gone, and that every
     remaining one names its prompt or its open 🧑.
  4. Add the CAS §8 status column and resolve each #339 flag (with its ruling and prompt) or leave
     it Open with an owner. List this file's §0.4 "Not written here" items as Open with no owner,
     unless another track's file claims them.

ACCEPTANCE: grep -n "Not built yet" PRODUCT_SPEC.md finance-model.md shows no #339 or #338 P4
marker for built work; the CAS §8 status column has no blank cells; every function and trigger
named in MS1–SR4 appears in documentation/database/{comms,search}/*.
```

---

## Map of merged files

`documentation/readiness/COMMS_DELIVERY_BUILD_PROMPTS.md` (PRODUCTION_READINESS §E's rollup) merged
here on 2026-11-23. Read it with
`git show f2e25929:documentation/readiness/COMMS_DELIVERY_BUILD_PROMPTS.md`.

| Old section                                 | Went                                                                                                       |
| :------------------------------------------ | :--------------------------------------------------------------------------------------------------------- |
| Header                                      | This file's header (the §E scope)                                                                          |
| §0.1 Row → work order, the flip rule        | §0.1                                                                                                       |
| §0.2 Run order: waves and cross-track locks | §0.2 (Waves; Cross-track file conflicts). The score projection was dropped: the Scoreboard holds the score |
| §0.3 Human stops, items 1–4                 | Ruled and built (NT2, MS2, CD1, the `newsletter` reservation): done, §0.0                                  |
| §0.3 Human stops, items 5–6                 | §0.3 ("Hosted", Twilio tokens)                                                                             |
| §1.1 Standard header additions              | §1 (before-you-write step 5; the verification paragraph)                                                   |
| §1.2 Readiness addendum                     | §1 (the Readiness paragraph)                                                                               |
| §1.3 Launcher                               | Dropped: paste §1, then the prompt; nothing else is assembled                                              |
| §2 deltas on MS2, NT2, NT3, NT4             | Done, §0.0                                                                                                 |
| §2 deltas on MS3, MS4, MS5, NT5             | Folded into each prompt's status line, CONTEXT, FILES, steps and acceptance                                |
| §3 CD1                                      | Done, §0.0                                                                                                 |
| §3 CD2                                      | §3, CD2 (with #484's rulings folded in)                                                                    |

The COMMS deltas in `PROJECTS_BUILD_PROMPTS.md` §2 (MS4, MS5, NT5 and CD2, verified 2026-11-19; that
section is gone, read it at `f2e25929`) are folded into the same prompts here.
