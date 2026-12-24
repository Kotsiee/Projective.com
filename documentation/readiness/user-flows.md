# User Flows — every flow, and what each still lacks

> Living tracker (Decision #444). Every user flow the product specifies, by persona, with its
> implementation status and the gap that stands between it and done, scored for the three readiness
> tiers. Seeded from the 2026-11-18 static audit at `d63ab286` (+ #443): four read-only flow
> inventories checked against routes, `/api` handlers, services and migrations, with spot checks.
> Companion: [readiness/production-readiness.md](production-readiness.md) holds the platform-wide gaps (the
> `PRD-` IDs cited below).
>
> **Last verified:** 2026-11-18 · **Basis:** static reading of the code; live provider accounts
> (Zoom, Microsoft), hosted Supabase and Stripe were not exercised.

## How this file works

Status, Crit, Gate and the score are defined once, in
[readiness/production-readiness.md §How this file works](production-readiness.md#how-this-file-works): ✅ 1 ·
🟡 0.5 · ❌ 0 · ⏸ excluded; Critical 3 · High 2 · Normal 1; a tier counts every flow gated at it or
earlier. Here a **row is one flow**, and its Status is the flow's end-to-end state on the live path
(every `*_BACKEND_LIVE` gate on): ✅ a user can complete it with no known blocker · 🟡 it completes,
but a step, a notification, hardening or a defect is missing · ❌ it cannot be completed (no door,
no UI, or a placeholder).

**Updating** follows the same-change rule (`reference/pr-checklist.md`): flip the row, cite the
commit or decision, recompute the scoreboard. A flow the spec gains gets
a row at the end of its section; IDs are never reused.

**Personas.** Guest (signed out) · Client · Freelancer · Seller (a freelancer or team selling from
`/catalogue`) · Buyer · Team admin · Business member (owner, billing or spend roles) · Enterprise
owner · Minor (13–17) · Operator (`ops.admin_users`) · System (a job or webhook) · Any (any
signed-in person).

## Scoreboard

| Tier | Score | Flows counted | ✅ | 🟡 | ❌ | Critical not ✅ |
| :-- | --: | --: | --: | --: | --: | --: |
| **Investor MVP** | **94%** | 61 | 54 | 7 | 0 | 5 |
| **UAT** | **90%** | 194 | 155 | 38 | 1 | 10 |
| **Production** | **84%** | 258 | 181 | 68 | 9 | 17 |

Eight ⏸ flows are excluded. The flow scores run higher than readiness/production-readiness.md's because most
flows complete end to end today; what they lack sits mostly in the platform layer that file tracks
(delivery, safety, operations, compliance), which a flow inherits as 🟡 rather than ❌.

| Cluster | Flows | ✅ | 🟡 | ❌ | ⏸ | Score |
| :-- | --: | --: | --: | --: | --: | --: |
| ID — Identity, account, profile & public site | 57 | 36 | 19 | 0 | 2 | 82% |
| MK — Discovery, marketplace, checkout & sessions | 67 | 47 | 18 | 1 | 1 | 87% |
| PJ — Projects, collaboration, files & calendar | 78 | 63 | 12 | 0 | 3 | 92% |
| MW — Money, workspaces, legal & operator | 64 | 35 | 19 | 8 | 2 | 74% |

**Critical flows not yet ✅, by the tier they gate:**

- **MVP:** PJ-17, 49 · MW-15, 33, 38
- **UAT:** ID-16, 20 · MK-29 · PJ-60 · MW-59
- **PROD:** ID-11, 15, 29 · MK-20, 41 · MW-19, 61 ❌

## What breaks the most flows

These platform gaps account for most 🟡 and ❌ rows. Each is tracked once, in
readiness/production-readiness.md.

| Gap | Tracked as | Flows it holds back |
| :-- | :-- | :-- |
| No email, push or SMS reaches anyone; in-app only | PRD-E4, E5, E6, E7, E9 | ID-06, 16, 20, 38, 42 · MK-13, 16 · PJ-17, 60, 61, 62, 71 · MW-16, 20, 33 |
| Chat has no live delivery and no single send door | PRD-E2, E3 | PJ-47, 49, 50 |
| No malware scan (the link scan fails closed since LK1, PRD-D4 ✅) | PRD-D3 | ID-50 · PJ-56, 63 · MK-37 |
| Escrow can strand (no ghosting timer, archive) | F22, F23 | PJ-21, 31, 41, 42 |

---

## ID — Identity, account, profile & public site

### Public site

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| ID-01 | Front page (guest Explore Home; signed in → `/explore`) | Guest | `/` | ✅ | High | MVP | — (#349) |
| ID-02 | Features index, demo stage, FAQ | Guest | `/features` | 🟡 | High | PROD | Landing launch gate open: #303 (a) compression, (b) head placement (`flows/LANDING.md` §0) |
| ID-03 | About with live platform metrics | Guest | `/about`, `/api/public/metrics` | 🟡 | Normal | PROD | Metrics would count seed and test-mode money (#303 (c)); founders band undrawn until real founders are supplied (#277) |
| ID-04 | Public pricing | Guest | `/pricing` | ✅ | High | PROD | — (SBP S4, `86c9048c`; walked 2026-12-01: a guest's **Choose** signs in and comes back to the plan; signed in as @noor, **Choose Pro** opens Stripe Billing Checkout, a £12.99 a month subscription on the plan's own Price). After a `db:reset`, run `scripts/stripe-plan-prices.ts` or **Choose** answers "not on sale yet" |
| ID-05 | Help centre, search, "Was this helpful?" | Any | `/help/[...path]`, `/api/help/{search,feedback}` | ✅ | High | UAT | — |
| ID-06 | Contact intake (sales, support, dispute, security) | Any | `/contact`, `/api/contact`, `/api/contact/attachments/*` | 🟡 | High | UAT | No acknowledgement mail; triage has no UI (MW-60); attachments unscanned (PRD-D3) |
| ID-07 | Feedback board: suggest, vote, follow | Any | `/feedback`, `/api/feedback/ideas/*` | 🟡 | Normal | UAT | The status door is operator-API only, so every idea stays "Under review", visible to its author alone |
| ID-08 | Newsletter subscribe | Guest | footer, changelog, `/api/newsletter/subscribe` | 🟡 | Normal | PROD | Double opt-in, per-topic consent and the one-click unsubscribe are built (#480, PRD-E11 🟡): a confirmation mail, `/newsletter/confirm`, `/newsletter/unsubscribe`. The Resend contacts sync is built too (#502): issues go out from Resend to the confirmed addresses, and a provider unsubscribe or complaint comes back. No hosted send is proved yet (CD2) |
| ID-09 | Articles | Guest | `/articles`, `/articles/[slug]` | ✅ | Normal | PROD | — |
| ID-10 | Changelog and RSS | Guest | `/changelog`, `/changelog/[version]`, `rss.xml` | ✅ | Normal | PROD | — |
| ID-11 | Legal hub: documents, versions, compare, PDF | Any | `/legal`, `/legal/[slug]{,/pdf}` | 🟡 | Critical | PROD | Every version `reviewedAt: null` → "Draft — pending legal review", noindexed (PRD-M1) |
| ID-12 | Share-link resolution | Guest | `/share/[slug]` | ✅ | Normal | UAT | — |
| ID-13 | Outbound-link exit interstitial | Any | `/exit?url=` | ✅ | Normal | PROD | Needs `LINK_SAFETY_API_KEY` in production (PRD-D5) |

### Sign-up, sign-in & onboarding

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| ID-14 | Terms and privacy accepted at sign-up | Guest | `/join`, `/join?complete=terms` | ✅ | Critical | PROD | Every path's final step requires the unticked box. Terms + AUP are recorded accepted and Privacy shown, in the profile's own transaction at the server's versions. A material version re-asks on `/join?complete=terms` (#446, PRD-M2). The documents are still unreviewed drafts (ID-11) |
| ID-15 | Sign up with email and password | Guest | `/join`, `/api/auth/join` | 🟡 | Critical | PROD | Bot check built locally, hosted Turnstile keys unset (PRD-C15, #447); hosted password rule unset (PRD-C13, #449) |
| ID-16 | Email confirmation (code, link, resend, poll) | Guest | `/verify`, `/api/auth/{verify,confirm,resend,verification-status}` | 🟡 | Critical | UAT | Hosted SMTP unproven (PRD-E6). The link's token is spent only by a POST from `/verify/confirm` (#445) |
| ID-17 | Google sign-up and sign-in (PKCE, One Tap, pre-fill) | Guest | `/api/auth/oauth/google`, `/api/auth/callback`, `/api/auth/oauth/one-tap` | 🟡 | High | PROD | No name or email rides the URL: `/join?oauth=google` reads the pre-fill from the verified session's claims (LOW1 item 4, `78b2ea3b`). Google One Tap on `/login` and `/join` (#665) exchanges its ID token through GoTrue with a server-held nonce and lands as the PKCE callback does. Left: nonce check on locally, hosted unset (PRD-C14); no live Google run, PKCE or One Tap (#449 (b), #665 (a)) |
| ID-18 | Sign in (email or @handle, keep me signed in) | Any | `/login`, `/api/auth/login` | ✅ | Critical | MVP | — (#382; rate limit and CSRF `12a80862`) |
| ID-19 | Sign out and silent refresh | Any | `/api/auth/{logout,refresh}` | ✅ | Critical | MVP | A revoked session can act for up to an hour (`jwt_expiry`) |
| ID-20 | Forgot and reset password (6-digit code) | Any | `/forgot-password`, `/api/auth/{forgot-password,reset}` | 🟡 | Critical | UAT | Completes live: no address in the link, and the reset saves the password (#448). Hosted SMTP unproven (PRD-E6) |
| ID-21 | Return-path redirect (`redirectTo`) | Any | every auth surface | ✅ | Normal | PROD | — (`safeRedirect` refuses every `/api` door but the two download doors a signed-out navigation returns to; LOW1 item 7, `78b2ea3b`) |
| ID-22 | Legacy auth aliases | Guest | `/register`, `/reset`, `/onboarding` | ✅ | Normal | PROD | — (`/register` and `/onboarding` answer 308 to `/join`, `/reset` to `/forgot-password`, the query kept; the sitemap says so; LOW1 item 6, `78b2ea3b`) |
| ID-23 | Enterprise SSO | Enterprise owner | `/login` SsoPanel, `/api/auth/sso` | ⏸ | Normal | UAT | Ruled hidden (#336 S7 (b)); hidden behind `AUTH_SSO_ENABLED` since SSO1 (#613; PRD-C18 closed); the SAML roadmap is X1 |
| ID-24 | Two-step verification (TOTP) and step-up | Any | Settings → Account | ✅ | Critical | PROD | Built (MFA1, #612, `9e1f5ccc`): turn on an authenticator from Settings → Account (a backup offered), the code at sign-in, removal behind a code, recovery by an operator reset after re-verification. MFA2 (#729, `22b3a386` + `94da491d`): a code from the last 10 minutes and a live session before the six sensitive actions. MFA3 (`34e5c526`): the payout doors ask it themselves, and a reset holds withdrawals 72 hours (PRD-C17 ✅). Walked live 2026-12-11: all six actions asked for one code, and a session signed out elsewhere was refused within 5 seconds |
| ID-25 | Individual onboarding wizard | Guest | `/join` | ✅ | Critical | MVP | Ends on `/home`, the command center (ID-31) |
| ID-26 | Enterprise onboarding (multi-step, owner date of birth) | Guest | `/join` (enterprise) | 🟡 | High | UAT | Initial stakeholder invites missing from `EnterpriseJoinSchema`; no enterprise console (MW-52); KYB deferred |
| ID-27 | An owner without a profile completes step 1.6 | Enterprise owner | `/join?complete=owner` | ✅ | High | UAT | — (OWN1, OWN2) |
| ID-28 | Under-13 block | Guest | `/join` | ✅ | Critical | PROD | — (`/join` reads the server's `pj_join_age_lock` cookie and renders the minimum-age message in every tab of that browser session, as `/api/auth/join` refuses every post; LOW1 item 5, `78b2ea3b`) |
| ID-29 | 13–17 restricted experience | Minor | app-wide (`restricted-surfaces.ts`, `age-gate.ts`, the DB) | 🟡 | Critical | PROD | the adult-only Settings payloads are refused (`6b4cf32b`, IW-L5); under-16 marketing rule unbuilt (MIN1); private names readable (IW-M13) |
| ID-30 | An adult proxy for minors in businesses | Minor | — | ⏸ | Normal | PROD | Pending counsel (#336 I4); built behind `org.minor_workspace_proxy`, off (MIN2, `5dc3eac9`): business seats only (#611); while it is off, the DB refuses every minor seat |
| ID-31 | Post-login home | Any | `/home` | ✅ | Critical | MVP | — (the command center, #633: walked signed in against the live database on 2026-12-01 as @noor (a client) and @marisdelacroix (a freelancer): `/home`, `/home/analytics` and `/home/activity` answer 200 with live data at 1440, 900 and 390 px and in dark, with no console error and no failed request) |
| ID-32 | Switch acting context | Any | account menu, `/api/context/{switch,enterprises}` | ✅ | Critical | MVP | Service and route unit-tested (`e8b563b8`, IW-L4) |
| ID-33 | Become a freelancer / partner | Client | `/become-partner`, `/api/user/freelancer` | ✅ | Critical | MVP | — |
| ID-34 | Freelancer back to client (90-day restore) | Freelancer | Settings → Account, `/api/user/lifecycle` | ✅ | Normal | PROD | The window is a dial, and erasing the seller data is its own path, done within 30 days (ERA2, #620, `ecca30ec`). The seller half deletes the portfolio and forgets the seller row in search (ERA1, #616, `daafc08b`). Switching leaves the team seats, and a team owner hands the team over first (ERA3, #623, `1f5c2e86`) |

### Account & settings

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| ID-35 | Settings hub, search, attention, completeness, modal | Any | `/settings`, `/api/settings/attention` | ✅ | High | UAT | — |
| ID-36 | Identity view and @handle change (2 per 3 days, 90-day hold) | Any | `/settings/account`, `/api/user/handle` | ✅ | High | UAT | Name and birth-date corrections go through support |
| ID-37 | Email addresses (add, verify, primary, remove, sign-in move) | Any | `/api/user/emails/*` | ✅ | High | UAT | — (#451: the sign-in moves to a confirmed address after a password re-auth; a revoked device's token lives out its hour until MFA2, as ID-19) |
| ID-38 | Password change | Any | Settings → Account | 🟡 | High | UAT | Reset link works (#448); hosted SMTP unproven (PRD-E6); secure change on locally, hosted unset (PRD-C16) |
| ID-39 | Connected sign-in accounts | Any | `/api/user/identities/*` | ✅ | Normal | UAT | Only Google is enabled; the rest read "Not available yet", as specified |
| ID-40 | Profile privacy (visibility, local time, photo zoom) | Any | Settings → Profile | 🟡 | High | PROD | A private profile's name and handle stay readable over PostgREST (IW-M13; PRD-C21) |
| ID-41 | Language, region, appearance, accessibility, shortcuts | Any | `/api/user/preferences` | ✅ | Normal | UAT | — |
| ID-42 | Notification preferences and quiet hours | Any | Settings → Notifications, `/api/user/notifications` | 🟡 | High | UAT | Toggles save, but email, push and SMS send nothing yet (PRD-E4, E5, E7, E8); each channel now says so (ST2) |
| ID-43 | Messaging preferences (receipts, away replies) | Any | Settings → Messaging | ✅ | Normal | UAT | — |
| ID-44 | Scheduling and call terms | Any | Settings → Scheduling | ✅ | Normal | UAT | — |
| ID-45 | Screen-sharing privacy mode | Any | Settings → Privacy, ⌘⇧S | 🟡 | Normal | PROD | ST3–ST5 built (#297, ST5 build notes 2026-12-11, `5a089f18`): Settings → Privacy & screen sharing, the account-menu switch, Ctrl/⌘ + Shift + S and the top-bar eye-off mark, over the engine (carriers, pre-paint restorer, cross-tab bridge with a text scrub, `ui-obscure` tiers, masked money fields with a hold-to-Show, masked inbox rows). `tests/e2e/screen-share.spec.ts` passes with JavaScript on and off (2026-12-23, live local database), and its live test drives all four switches across two tabs. The published fee rules are masked at their source like any other figure: on `/home/analytics`, a team's Payouts, `/view` and its offer ledger, the stage picker, the order totals, the pay, funding, contract and fee dialogs, and the ticket's Finances tab; no formatted amount is a `key` on a walked page. Amounts drawn as text after the page has loaded, which the bridge's one scrub misses, mask themselves too (§B.14 item 7): the ticket window, the board's List view, Fair Exit, member removal, agreed terms in a dispute, buying a revision, the quote offer, a conversation's details, a business's Billing, the catalogue's table and editor, and the shared `CommitReview`. The spec opens a ticket's tabs and the List view (`screen-share.spec.ts`, four tests); render tests hold the parts that need no dialog. Toasts are masked where they are drawn: `ToastBody` runs every toast's summary and detail through `maskSensitiveText` while the mode is on (#297 (f), `ToastBody.test.tsx`). Open: masked in the code but not opened with the mode on: the stage's Fair Exit and its contest, a dispute's agreed terms, buying a revision, funding a stage, an approval request, a paid promotion, paying an invoice (the seed has none unpaid), the submission review, the prices in project create and setup, the wallet's messages, a calendar event's money note, the hire menu and the apply form's stage prices. Whether Firefox, Edge and Safari let the page have the chord needs a person (#297 (a), QA SET-13) |
| ID-46 | Delete account (30 days, cancellable) | Any | Settings → Account, job `account-erasures` | ✅ | Critical | PROD | Erasure reaches every personal row and sweeps the files' bytes (ERA1, #616, `daafc08b`); scheduling it leaves every seat (ERA3, #623, `1f5c2e86`); a person with money records leaves only a legal hold in Vault, destroyed when its periods pass, and a restore replays the erasure from its tombstone (ERA4, #631, `ERA4SHA`) (PRD-C19) |
| ID-47 | Personal data export | Any | Settings → Account, job `account-data-exports` | 🟡 | High | PROD | Built (#450): request (recent sign-in, one a day) → ZIP of 15 domains → 7-day download, proved live on the shared stack; the hosted job dispatch waits on PRD-G6, the email on NT3 (PRD-E5) |
| ID-57 | Block and unblock a person | Any | profile ⋯ menu and foot, conversation menu, Settings → Privacy, `/api/user/blocks` | 🟡 | High | PROD | Built (#749, `3c5f7983`): both ways, a block stops new 1-1 conversations and their sends, person file grants, project, team and business invitations, applications, quote requests and follows; projects, teams and businesses the two share carry on, and the 1-1 history stays readable. Blocking removes the person grants and follows between them. The blocker gets Blocked people and refusals that name the person; the blocked person a neutral sentence and no notice; Standing never counts it. Open (#749 flags (a)–(d)): calendar invitations and discovery calls are not guarded, nor email invitations and their accept doors; invitations and applications sent before the block stand; pickers still list a blocked person |

### Profile & saved

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| ID-48 | Public profile (Work · Experience · Reviews · Posts) | Guest | `/[handle]`, `/[handle]/[tab]`, `/api/profile/[handle]` | ✅ | Critical | MVP | — (every entity kind; `org.get_profile_view`) |
| ID-49 | Edit the profile in place | Any | `/[handle]`, `/api/profile/[handle]/save` | ✅ | High | MVP | — (#439) |
| ID-50 | Photo upload, crop, OAuth picture | Any | File Picker, `/api/media/*`, `/api/profile/[handle]/media` | ✅ | High | MVP | Quarantined and re-encoded; no malware scan (PRD-D3) |
| ID-51 | Showcase six-slot grid | Any | `/api/profile/[handle]/showcase` | ✅ | Normal | UAT | Video refused until metadata stripping exists (#340) |
| ID-52 | Portfolio add, edit, archive | Any | `/api/profile/[handle]/portfolio{,/archive}` | ✅ | High | MVP | — |
| ID-53 | Experience: roles, education, certifications | Freelancer | Experience section | 🟡 | Normal | PROD | Nothing sets `org.certifications.verified`, so the badge can never show |
| ID-54 | Follow; follower and following lists | Any | `/api/profile/[handle]/{follow,connections}` | ✅ | Normal | UAT | — |
| ID-55 | Public availability calendar | Guest | `/[handle]/availability` | ✅ | High | UAT | Hidden for minors |
| ID-56 | Saved items and collections | Any | `/saved`, `/api/saved/*` | ✅ | High | UAT | — |

---

## MK — Discovery, marketplace, checkout & sessions

### Discovery

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| MK-01 | Explore Home and rails | Any | `/`, `/explore` | ✅ | High | MVP | "Picked for you" thin while interest events are stubbed; saves don't feed ranking (#180 (c)) |
| MK-02 | Keyword search with category, sort, facets, typeahead | Any | `/explore?q=`, `/api/explore/{search,suggest}` | ✅ | High | PROD | S24 built: later pages are slices of page 1's order (SR3, #585) · S21 built (#459) · S37, S30 built (SR2) |
| MK-03 | Semantic re-rank and "Similar" rail | Any | same | 🟡 | Normal | PROD | `EMBEDDINGS_ENABLED=false` until Voyage's no-training terms are on file · S11 built (SR1: `ef_search` 200, iterative scan) |
| MK-04 | Guest browsing and search-engine indexing | Guest | `/explore`, `/view/:id`, `/:handle/view/:id` | ✅ | High | PROD | #452: the sitemap index lists public listings, posts and profiles; both view routes declare `/view/:id` canonical |
| MK-05 | Card menus and `?intent=book\|contact\|apply` | Any | Explore cards → `/view/:id?intent=` | ✅ | Normal | UAT | — (DS3: a team's or a business's Message reaches its owner; More (⋯) opens the menu on touch; #422 (b), (e)) |
| MK-06 | Standing and Reliability shown in discovery | Buyer | cards, `/view`, `/:handle` | 🟡 | Normal | PROD | Reliability Index unbuilt (#338 P4); #454 retired Pro's `discovery_boost` (ranking is not for sale) |
| MK-07 | Promote a listing | Seller | `/catalogue/:slug` panel → Explore slot | 🟡 | Normal | PROD | Built and on (#770): a labelled slot on searches the listing matches, measured in counted clicks, from the plan or Trusted Standing up (#454, #764); the operator reads it at `/admin/promotions`; Pro is bought on `/pricing` (SBP S4). Built and off: buying clicks, paying when it sells, and the Explore home slot (counsel E2.26, E2.27) |

### Listing view, intents & saves

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| MK-08 | Product: Buy now or Add to basket | Buyer | `/view/:id` | ✅ | High | UAT | Delivery broken (MK-29) |
| MK-09 | Pipeline service: "Add to Projects" | Client | `/view/:id` → `/api/services/instantiate-pipeline` | ✅ | Critical | MVP | The client cancels a funded service at every width, settled first: below the lane breakpoint from the Overview band (#479, seen at 390). Unclaimed escrow binds nobody until a claim and can't enter work (#474) |
| MK-10 | One-Off or Single-Task service: scope → basket → pay | Client | `/view/:id` → `/api/services/configure` | ✅ | High | UAT | — (#457: payment creates the seller-owned engagement with milestone 1 held, or every milestone under the whole-project prepay; live wallet and card checkouts of both). A business account buys one too (MK-56, #751) |
| MK-11 | Book a 1-on-1 session or a block → checkout | Buyer | `/view/:id` or `/:handle` Hire → `/api/services/book-session` | ✅ | High | UAT | — (#453: a block's line reads "2 of 6 sittings scheduled" with each time; the profile books in `/view`'s dialog; answers reach the order line). The provider reads them in the session sidebar (MK-55, #752) |
| MK-12 | Cohort: reserve a seat → checkout | Buyer | `/view/:id` or `/:handle` Hire → `reserveSeat` | ✅ | High | UAT | — (#498: a seller opens a cohort, and the card, the phone's buy bar and the seat panel disclose its start, cadence, close and minimum; #522: the seat meter, capacity line and seat field read the cohort's real remaining seats, closing #455 (g); intake answers reach the order line, #453. Walked live 2026-12-01 as @noor on Maris's cohort `svc-ruxa6p25af`: **Reserve seat** held one seat with an answer for the host, checkout by wallet charged US$90 ("Seat confirmed · escrow held", the sitting already on her Projective calendar), and the meter fell from 16 to 15 of 16. The seat's hold, confirm and refund are probe-proved, `cohort_open.sql`, `waitlist_invite.sql`) |
| MK-13 | Join a cohort waitlist | Buyer | `/api/services/waitlist` | 🟡 | Normal | UAT | #455: invited in order with a 48-hour held seat, converts or expires, seller queue on the Clients tab. Left: the invite is in-app only (NT3), so a buyer who is away can miss the hold |
| MK-14 | Project opening → Apply | Freelancer | `/view/:id?intent=apply` | ✅ | High | MVP | — (the handshake is PJ-15; #522: the two-column dialog, stage pills, Apply as only with a team to apply as) |
| MK-15 | Team or business storefront | Buyer | `/:handle`, `/:handle/view/:id` | ✅ | Normal | UAT | — |
| MK-16 | Contact seller: a question or a custom quote | Buyer | `/view` → `/api/services/contact-action` → `/api/services/quotes` | ✅ | High | UAT | — (#491, CK7: checkout charges the accepted offer, never the listing, as a one-milestone One-Off whose escrow and checklist are the offer's; a lapsed offer refuses at checkout; probes `quote_offers`, `quote_checkout`. #522: the quote dialog asks the seller's own questions, every move is a `quote_events` row and a card in the conversation, the terms are frozen under a SHA-256 reference checkout re-checks, and a dispute shows them; probe `quote_evidence`. Walked live 2026-12-01: @noor asked Maris for a quote on "Design-system foundation" from `/view` (Contact me → Request a custom quote), Maris sent a US$450 offer from the thread, Noor accepted it to her basket and paid by wallet ("Custom offer · escrow held"), and the engagement opened with one funded milestone whose checklist is the offer's three deliverables. The seller can also quote first, MK-62) |
| MK-17 | Save an item from Explore | Any | card bookmark, results drawer | ✅ | Normal | UAT | — (DS3: the drawer saves through `/api/saved`; `/api/explore/bookmark` removed; #522: the listing card's kebab and right-click menu carry ONE Save, press to save or open its submenu to file into a list) |

### Basket, checkout & orders

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| MK-18 | Basket: add, remove, save for later, lists, owner switch | Buyer | drawer, `/checkout`, `/api/basket/*` | ✅ | High | UAT | The idle-basket nudge is built (CK5, #492: one Marketing email per idle spell to an opted-in adult) and off until counsel confirms consent |
| MK-19 | Buy now (one line) | Buyer | BuyNowModal → `/checkout/payment` | ✅ | High | UAT | — |
| MK-20 | Checkout details (delivery and billing) | Buyer | `/checkout/details` | 🟡 | Critical | PROD | Tax built and accepted in test mode, off pending counsel (CK4, #544; acceptance `92a9887a`, #641): a GB consumer (UK VAT 20%), an EU business with a VAT ID (reverse charge) and a US buyer (Washington sales tax) each get Stripe's tax at checkout and on the order, and a refund reverses it at Stripe; `tax_collection_enabled` stays off, so no tax is shown or charged yet. ✅ once counsel rules and the switch is on in the target environment (PRD-M5)|
| MK-21 | Pay from the wallet | Buyer | `/checkout/payment` → `place_wallet_order` | ✅ | Critical | MVP | Wallet + card split unsupported (CO17, planned) |
| MK-22 | Pay by card (saved or new, 3DS) | Buyer | same → Stripe → order | ✅ | Critical | MVP | Needs `FINANCE_BACKEND_LIVE` and a Stripe key |
| MK-23 | Express pay (Apple Pay, Google Pay, PayPal) | Buyer | same | 🟡 | High | UAT | Built to be proven (CK6, #504): `npm run stripe:domains` registers the hosts in test mode and a redirect wallet's return lands on its confirmation once (unit + e2e); left for a human: `--apply` and live domains on a hosted host, then the Apple Pay (iOS Safari), Google Pay (Android Chrome) and PayPal runs recorded in the providers spec §4.3 F |
| MK-24 | Pay by invoice (on account) | Business member | same → `place_on_account_order` | 🟡 | Normal | UAT | Needs KYB and monthly invoicing (Business Pro, bought on `/pricing`, SBP S4); an on-account order not yet walked live |
| MK-25 | Business checkout spend approval | Business member | `/api/checkout/approval` | ✅ | Normal | UAT | Notice in-app only |
| MK-26 | Promo code | Buyer · Seller | `/api/basket/promo` · `/catalogue?view=promotions` | ✅ | Normal | UAT | CK2 (#536): a seller (a person, or a team's `publish_listings` holder) issues, lists and archives codes over all or chosen product listings at `/catalogue?view=promotions`; a seller's code discounts only their lines and they fund it, a platform code is the platform's cost (`losses_promos`); one redemption per account by default (DB19, #511); the route answers 429 with `Retry-After` past 10 tries a window (`promo_redemption_concurrency.sql` 15/15, `basket-promo-route.test.ts`). DB21 must reverse a platform share on refund (#536 (a)) |
| MK-27 | Pay in the buyer's own currency | Buyer | `?pay_in=` | ⏸ | High | PROD | Built, switched off pending counsel and a live rate feed (#435; PRD-F18) |
| MK-28 | Browse prices in a display currency | Any | header switcher | 🟡 | Normal | PROD | Seeded rates only: the hourly feed and its Open Exchange Rates adapter are built (#539, #573, #577) but its App ID is not set (a human step); a converted price states its rates' date and when it is stale (UI5, `6c7269c3`) (PRD-F21) |
| MK-29 | Receive and download a purchased product | Buyer | `/checkout/confirmation` · `/files?source=purchases` | 🟡 | Critical | UAT | Built (CK1, #488): each product line writes its entitlement in the purchase's own transaction (`place_on_account_order` too) on a version frozen at publish into the policy-less `originals` bucket; `/api/downloads/[entitlement]/[fileId]` streams after an RLS gate and 404s a refunded, revoked or foreign purchase; the A8 box gates Pay; probes `product_delivery`, `product_delivery_race` green. Left: the live run in the app (wallet and a test-mode card, both files of a two-file bundle, a second buyer's 404, screenshots), not walked because the shared local stack was saturated and rebuilt mid-build; the per-entitlement daily ceiling (ASSET §6 gate 7) is not built |
| MK-30 | Order confirmation, receipt, `.ics`, every past order | Buyer | `/checkout/confirmation`, `/checkout/orders`, `/api/checkout/{order,calendar}` | ✅ | High | UAT | CK3 (`f3ba4c3b`, #517): `/checkout/orders` lists every past order of the acting account, keyset-paged, each line linked home, and a block's receipt lists every sitting (closes #453 (c)); unit-tested (`order-history.test.ts`, 7 pass), the 25-order walk in the app not recorded. The receipt's `?order=` is a raw uuid (PRD-J6) |
| MK-31 | Refund or cancel an order, line by line | Buyer, Operator | — | ✅ | Critical | UAT | A line and its order are written `refunded` or `cancelled` as their escrows are refunded (DB19, #511), and a buyer cancels a digital product while its sale clears, the page saying what comes back (DB21, #542, `product_refunds.sql`). After a download the buyer reports a faulty or missing file instead, and an operator rules on it (DB21, #543). An operator refunds a card payment from `/admin/ledger`'s Unledgered payments, or returns a top-up found by its payment id, shown the wallet effect before the commit (MR3, #589, `card_refund.sql`) |

### Reviews

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| MK-32 | Leave a review; seller reply | Buyer, Seller | `/projects/:slug?review=`, `/view` ReviewsPanel, `/:handle/reviews` | ✅ | High | UAT | — (walked signed in, #640: a buyer downloads a purchase, reviews it from Purchases, the product's average moves, the seller is told and replies on `/view`, and both render; the engagement arm likewise, #644). Report on a review is built (T&S R2, #635); the author is not told of a reply; a product review's presentation is MK-66 |
| MK-33 | Reciprocal client review, Client Trust Score, warning | Freelancer | — | ✅ | Normal | PROD | — (built in the owner's sweep `9329d713`, recorded by RV2, fe4400a8, #644; walked signed in: a provider reviews the client back and the review stays blind until the client's arrives, which reveals and tells both; Client Trust Score v1 per client party, shown from 3 reviews on a business's profile and, since 52ff7867, a person's; a warned client's openings rank last in Explore and Apply waits on `ClientTrustDialog`) |
| MK-34 | Read reviews and ratings | Any | `/view` ReviewsPanel, `/:handle` | ✅ | Normal | UAT | Every review rests on a completed anchor and the reply renders under it; a withdrawn or hidden review leaves every reader and average (#487) |
| MK-66 | A product review reads as a product's | Buyer, Seller | `/view/prd-…` ReviewsPanel, `ReviewDialog` | ✅ | Normal | UAT | — (fixed, 52ff7867, #640 (f), (g): a product review reads "Verified purchase" with no person's track, the seller is told the product was rated, the dialog names its seller as who replies, and both review dialogs dock as bottom sheets below `--bp-md`) |
| MK-67 | Search by how soon the work is needed | Any | `/explore?delivery=` Needed within | ✅ | High | UAT | — (#769: every seller stays; those likely to be late move down and their card says by how many days) |

### Seller catalogue

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| MK-35 | Create a listing (Quick-Init) | Seller | `/catalogue?create=…`, `/api/catalogue/create` | ✅ | Critical | MVP | — (#501, SC1: `CatalogueListingRowSchema` pins all 30 columns; the console parses each row at `parseListingRow`) |
| MK-36 | Item workspace: edit, media, offer, pricing, intake, SEO | Seller | `/catalogue/:slug` | ✅ | High | MVP | — (#522: a buyer question can follow an earlier yes/no or choice, show or hide, and since SC13 (`da87301c`, #639) an earlier number above or below a figure, read from the starting value when untouched; a question may take one to five of the buyer's own files, opened to the seller when the request, invitation or order reaches them, taken back on a withdrawal and not deletable while the work runs (`5adb92ea`, #648); a number takes a starting value and linear guide pricing; the builder refuses a follow-up of nothing above it. #525: Edit runs Basics · Offer · Pricing · Availability · Media · Buyer questions · SEO, the questions are built at `/catalogue/:slug/questions`, an extra revision round costs at most half the price) |
| MK-37 | Product listing with files and licence | Seller | Offer → AttachmentList | 🟡 | High | UAT | Sale originals are private, frozen at publish (A6) and delivered (CK1, #488, probe-proven); ✅ once the publish → copy → download run is walked live. Protection beyond delivery is #393's later phases (MK-47) |
| MK-38 | Pipeline blueprint, one price a ticket per stage | Seller | Offer, Pricing | ✅ | Critical | MVP | — (#503, SC2: a bought or added Pipeline's stages carry the listing's CREATE category, `service_instantiation.sql`; #769: every ticket in a stage costs the stage's price) |
| MK-39 | 1-on-1 session listing: presets, RRULE, session plan | Seller | Availability section | ✅ | High | UAT | — (#503, SC2: Studio Fern's Design mentorship block is seeded with a six-sitting `session_plan`; #525: the plan is edited at `/catalogue/:slug/plan`) |
| MK-40 | Open a cohort and schedule group sittings | Seller | Availability section, `/api/catalogue/cohorts` | ✅ | High | UAT | — (#498, SC3: a seller opens a cohort (seats, first sitting, weekly, fortnightly or fixed dates, an enrolment close and an optional minimum) and cancels one before it starts with every seat refunded and the queue kept in order; probe `cohort_open.sql`. SCH-WP7 step 5: the provider adds a sitting after opening and renames one from the session sidebar, and each seat-holder sees it on their calendar; probe `session_windows.sql` §4. Walked live 2026-12-01 as @marisdelacroix: **Cancel cohort** (`?cohort=cancel:…`) on a cohort with one sold seat refunded it in full ("Cancelled before it started; every seat was refunded in full"); **Open the next cohort** (`?cohort=open`) opened 12 seats with a minimum of 4, shown on `/view` before anyone pays; the session sidebar renamed its sitting and added a second, refusing a time inside her time off in words first) |
| MK-41 | Publish, pause, archive, duplicate, batch, delete | Seller | console, `/api/catalogue/{status,batch,duplicate}` | 🟡 | Critical | PROD | Its pictures are screened before it publishes (T&S SN3, #645); a hosted environment needs its node (PRD-D10). The write bypass #494 found (a seller's bare UPDATE or INSERT published a listing with no cover or price, and clearing `published_at` reopened #217's currency lock, through `00002520`'s grant and the owner-only policies) is closed: only the definer door moves `status` / `published_at` (`42501` otherwise), and a first publish tells the seller's followers in one notice a day (SC4, #535; probe `catalogue_publish_locks` §5, §8) |
| MK-42 | Buyer simulation / preview | Seller | `/catalogue/:slug/simulate` | ✅ | Normal | UAT | `x-frame-options` loosened (#219 (d)) |
| MK-43 | Listing analytics | Seller | `/catalogue?view=analytics` | ✅ | Normal | UAT | — (#506, SC5: a service or product page shown writes one view, at most one per viewer per listing per 30 minutes, never the seller's own or a crawler's, `listing_view_events.sql`; the rollup derives `view_count` / `order_count`; `13_analytics.sql` seeds 91 days). Impressions and views need the EXPLORE flag (environment); only the events route writes them, through a service-role door (PRD-C36, #739) |
| MK-44 | Clients pipeline | Seller | `?view=clients`, `/api/catalogue/clients` | ✅ | Normal | UAT | — (SC6, #537: no Clients link carries a uuid but `?event=`, an inquiry opening `/messages/dm-<buyer>`; a team's or a business's order names the entity, and messages reach its owner; inquiries reach the board with their buyer, who was blank before). Quotes are answered in the drawer (`QuotePanel`, #458) |
| MK-45 | Team catalogue | Team admin | `/teams/:h/catalogue/*` | ✅ | High | UAT | — (SC6, #655: any `publish_listings` holder edits, publishes, pauses and copies every team listing, whoever created it, and creating one needs it; a delete is the creator's while still a holder, or an admin's or owner's; a refusal says who may; presets on the team's schedule; walked signed in) |
| MK-46 | Request to Sell; shared IP; royalty routing | Freelancer, Client | Overview `?sell=` | 🟡 | Normal | PROD | Built (SC7, #545, `sale_royalty.sql`): the paid maker of a released stage asks to sell named delivered files for a royalty; the client grants some or all, or declines; a grant mints a draft with provenance that delivers only granted files; every sale routes the client's royalty through the pending window, and a refund takes it back. A shared-ownership stage lists at once. Left: ⚖️ counsel's licence wording, then the owner switches grants on (`sale_grants_enabled`) |
| MK-47 | Asset protection, delivery APIs, takedown and report | Seller, Operator | proposed `/api/catalogue/files/*` | 🟡 | High | PROD | #393 phases 0 (CK1, #488), 1 (#SC9P1: no signed read URL reaches a browser) and 6 (#656: a source-code purchase installs from a private npm registry with a revocable token, and a licence gateway signs verdicts a kit fails open on) built, and phase 2 (#658: a product's files pass the format whitelist, the archive rules and the malware scan at attach and at publish; #659: a file to sell uploads resumably up to 2 GiB and is checked in the background by ranged reads, one streamed pass and the safety node's large-file scan); 3–5 and 7 not; 16 of 21 rulings open (A2, A6, A7, A8, A10 ruled; A7, #657: a sale original may be up to 2 GiB; A10, #658: no classifier on originals); the inbound copyright path is built (SC8, #652, `dfc4dc4e`): a notice without an account at `/legal/notice`, shut until counsel's regime (`copyright_notices_enabled` off, ⚖️ #496 (C)); an operator's takedown that holds a listing off sale until an operator lifts it; the seller's one counter-notice; the creator's and the workspace's strike counts on the desk |
| MK-57 | Edit a published listing within its locks | Seller | `/catalogue/:slug` | ✅ | High | PROD | — (SC4, #535: the locks are held on the tables, so a direct write meets the editor's refusals; `promoted` is the plan check's alone; a showcase cannot name another person's file; a published listing keeps its last cover and stage, `PG422`; probe `catalogue_publish_locks` §5–7) |
| MK-59 | Let people join a cohort that has started | Seller, Buyer | Offer section toggle | ❌ | Normal | PROD | The toggle (`allow_continuous_enrollment`) renders and does nothing, and every cohort's enrolment closes by its first sitting, as ruled (#498 (b)); `enrollment_window_days` has no reader or writer. Re-read by SC11 (#541): a rolling listing gives a late buyer next week's run instead, and the toggle still does nothing |
| MK-60 | Publish a product only with the files it sells | Seller | `/catalogue/:slug` publish | ✅ | High | UAT | — (SC4, #535: the gate refuses a product with no library file, `PG422 a file to deliver`, and the checklist says **Attach a file to deliver**; probe `catalogue_publish_locks` §9. Products already on sale without one are marked Needs attention, #535 (d)) |
| MK-63 | Run a group session on rolling weekly times | Seller, Buyer | `/catalogue/:slug/plan` Rolling weekly → `PUT /api/catalogue/cohorts`; `/view` Starts | 🟡 | Normal | PROD | SC11 (`999615f0`, #541): a seller gives each session a weekday and time, every week's session 1 opens a run as an ordinary cohort four weeks ahead (job `cohort-template-chains`, and at once on save), session k at the next slot after k-1 ends in the seller's zone, a run that closes empty is cancelled quietly, and a buyer lands on the earliest run with a seat and may pick a later start; probe `cohort_templates.sql` 10/10 (clock change, idempotent, disjoint, full-run spill, quiet close, refund as a manual cohort, calendar clash) and the cohort, waitlist and session probes green in a rolled-back harness. Missing: the seller's and buyer's walk with screenshots of `/plan` and the Starts picker, and a clean `test:probes:fresh` (the shared DB was rebuilt without SC11 during the session) |
| MK-64 | Sell a session by the hour, each sitting its own length | Seller, Buyer | `/catalogue/:slug` Pricing Per hour · `/catalogue/:slug/plan` lengths → `/view` → `/checkout` | 🟡 | Normal | PROD | SC10 (`081ac691`, #642): a seller prices a Session or Group Session per hour and may give its sittings lengths of their own (a varying length forces per hour); checkout charges each sitting ⌊rate × minutes ÷ 60⌋, a block the sum of its sittings and a seat the listing's sittings × seats, exactly what escrow then holds, by wallet and by card (`session_hourly.sql`); a per-hour listing with no length is refused (PS501). ✅ once the seller's and buyer's walk is recorded with screenshots (#642 (b)); a per-session seat is priced once per cohort (#642 (a), ruled) |
| MK-65 | Receive a session's files on its schedule | Seller, Buyer | `/catalogue/:slug/plan` files → the session sidebar's Session files, `/api/sessions/:slug/files` | 🟡 | Normal | PROD | SC12 (`9d2b0b00`, #638): a seller attaches up to eight library files to each plan session, each with a reveal policy (On booking · At session start · After session · Manual reveal); publishing freezes them (`catalogue.session_plan_versions`, copied to `originals`) and a seat reads the copy current when it was booked; `projects.fn_session_file_visible` judges the policy at request time, Reveal now tells the buyer once (`session.files_revealed`), and a sitting refunded in full closes its files (`session_files.sql`). Walked live 2026-11-30: saoirsebyrne attached and froze two files, theo booked the block by wallet, the On booking file downloaded (200) and the Manual one answered 404 until the host's Reveal now, then one notice and a 200. Missing: a live listing's file change reaches later bookings only through Pause and Resume (#638 (a)); on a phone the session sidebar, and so its files, has no entry (#638 (b)) |

### Calls & sessions

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| MK-48 | Set availability and the call offer | Seller | `/[handle]` in place | ✅ | High | UAT | — (#439; the owner's save carrying call settings, with the weekly cap, cooldown and auto-confirm still unreadable to clients, is held by probe `owner_availability_save.sql`) |
| MK-49 | Request a courtesy / discovery call | Buyer | profile Consultation modal, `/view` Contact | 🟡 | High | UAT | Walked 2026-12-11 (#755): @noor asked by the profile's Consultation modal and by `/view` Contact, and a visitor, signed in or out, gets no composer and books from an open block's Book this slot (S-33). Left: rooms never run on a live Zoom or Microsoft account (#386, #392) |
| MK-50 | Host answers a call: confirm, decline, propose, no-show | Seller | `/calendar` CallActionBar | ✅ | High | UAT | Walked 2026-12-11 (#755): confirm, propose, decline and no-show each tell the other party; the call's reminder now emails as well (S-18), proven locally in Mailpit through the dispatcher. Its hosted send is CD2's (PRD-E5) |
| MK-51 | Paid consultation | Buyer | profile Hire → `/checkout` | ✅ | Normal | PROD | Walked (SCH-WP6, `a6fe17fe`, #581): profile Hire → `/checkout` → held on the host's Consultations engagement; the host confirms; on both calendars |
| MK-52 | Attend a sitting: join, presence, lessons, "did it happen" | Buyer, Seller | session workspace, `/api/sessions/*`, `/meet/:room` | 🟡 | High | UAT | Walked 2026-12-11 on the live local DB. A 1-1 (@noor with Studio Fern): the host adds her own link, the attendee's workspace reads Live now with Join session, and the `/meet` lobby's Join hands out the link and records the attendance (`join_click`); a day after the sitting the sweep asks "Did this session happen?", and Yes releases its US$180.00 escrow. A group sitting (Maris's cohort): the same join for a paid seat, and every seat-holder, a claimed seat included, has each sitting on their calendar (#575). Fixed on the way (`9b9b1cfb`, #752 (F)): a claimed seat read `unfunded` and could not join, and a buyer with several bookings saw the wrong next one. Left: presence on a live provider room (Zoom, waiting on the owner's tunnel URLs for the live-rooms walk); lessons have a door (`complete_lesson`) but no surface renders or ticks the curriculum; a sitting's `/meet` lobby lists nobody coming or checked in (it reads no roster for a sitting room) |
| MK-53 | Cancel a seat or session for a refund (24-hour rule) | Buyer | session sidebar, `/api/sessions/memberships/:id/cancel` | ✅ | High | UAT | — (SCH-WP7, S-22: the seat's Cancel states before the press what it would do, from the server's `fn_cancel_preview`: full refund, the 60-minute grace, the provider moved it, or the provider keeps the payment; probe `session_windows.sql` §2, §3. Walked live 2026-12-01: @noor's seat on a cohort 21 days out read "Full refund — the cohort's first session is more than 24 hours away" before the press, and **Cancel my seat** refunded the US$90 in full to her wallet and gave the seat back to the cohort, 16 of 16) |
| MK-54 | Reschedule a sitting (1-on-1 handshake, group vote) | Buyer, Seller | session workspace | ✅ | Normal | UAT | Walked 2026-12-11 on the live local DB (SCH-WP7, #575). 1-1: @noor proposes, the provider counters and sends it over, Noor accepts, and the sitting and its calendar entry move; inside 24 h the inspector says "Too late to move this" and the door refuses (409 `inside_lockout`). Group: Maris offers two times for a cohort's second sitting and opens the vote ("carries with 3 of 4 votes", closing 24 h before the earliest option); three seat-holders carry one and the sitting moves; once the cohort has started, the dissenter reads "Part refund: the provider moved a session" and leaves with US$135.00 of US$270.00 refunded, the provider keeping the held half (#344 (f), #576), and the seats she shared end with hers (#522) |
| MK-55 | Provider reads a session booking's intake answers | Seller | `/projects/:slug` session sidebar | ✅ | High | UAT | #752: the host (the owner, or an active member of the owning team) reads each live or finished booking's answers in the session sidebar, `projects.get_session_answers` beside the forfeits. Words are masked as Tier 2 masks counterparty text (#742), a seat claimed through a link is covered by its buyer's answers, an under-18 holder's are withheld, and #639's files open through the seller's grant (probe `session_answers_host`; walked 2026-12-11 as @saoirsebyrne: Chloe Winters's booking opens to "Record the session for me: Yes" and "Do you have brand guidelines?: No", and the buyer sees no such section) |
| MK-56 | A business buys a One-Off or Task | Business member | `/view/:id` → `/checkout` | ✅ | Normal | PROD | — (#751: the business wallet pays under the business spend gate and the business becomes the engagement's client; walked as Helia Finance, order PJ-2026-510B8C. Later milestones are probed, not walked: nobody can deliver a bought One-Off in the app yet, #751 (c)) |
| MK-58 | A group cohort completes after its last sitting | System | job `auto-release-session-escrow` | ✅ | Normal | PROD | #752: the session sweep had completed cohorts since add3965e; now a named, counted last step (`projects.fn_complete_cohorts`): `completed` once a sitting was held and none is still scheduled. A sitting in progress or moved later keeps the cohort running, a cancelled one counts for neither side, and held escrows and open disputes settle their seats, not the run (probe `cohort_complete`) |
| MK-61 | Share booked seats through a link; claim one | Buyer, Any | `/view/:id` lane Your seats → `/invite/:token` (`s-`) | ✅ | High | UAT | #522: a buyer of several seats opens one link from the lane, anyone signed in claims one seat first come first served until the first session (nothing charged, a sponsored membership), the buyer sees who claimed and can turn it off, and the shared seats end with the buyer's (probe `quote_evidence` §7). Walked 2026-12-11 on a live wallet checkout (@noor, 3 seats, US$270.00): she shares 2 from the lane, @theo and @renkoda each claim one (nothing charged), the lane shows "Claimed by Theo Almeida", Turn off answers "Seats already claimed stay claimed", and a later claim is refused (409). Fixed on the way (`9b9b1cfb`): a claimed seat can join its sitting, and its Cancel says the seat goes back instead of "Full refund". The buyer can also email the link (#752: `mail_cohort_seat_link`, sent by the `projects-invitation-mail` job, a verified holder told in-app instead; PJ-17's caps, cooldown and opt-outs, `comms.fn_invite_mail_blocked`). It goes out under #753's ruling, ending with why it came and its stop and wrong-recipient links, and a report turns the link off and tells the buyer (`act_on_seat_link_mail`, #752 (G)); probe `seat_link_mail` §10, proven in Mailpit on a private stack |
| MK-62 | Seller sends a custom quote from a conversation | Seller | `/messages` drawer, `/catalogue` client drawer → `POST /api/services/quotes` | ✅ | High | UAT | — (#522: the seller picks one of their published services, never a group session, and sends an offer to someone who has written to them; it lands as a quote card in the thread, opens a host-issued request born answered, and runs the ordinary accept → pay path; probe `quote_evidence` §5. Walked live 2026-12-01: in Noor's thread Maris's **Send a quote** listed only "Design-system foundation" (her group session left out), the US$200 quote landed as a card (`origin` host, `answered`), and Noor accepted it and paid by wallet into a funded one-milestone engagement) |

---

## PJ — Projects, collaboration, files & calendar

### Project setup

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| PJ-01 | Quick-Init a project → draft; portfolio and proposals | Client, Freelancer | `/projects` modal, `/api/projects/{create,list}` | ✅ | Critical | MVP | — |
| PJ-02 | Configure (brief, IP, NDA, bonus, roles) and publish with lock | Client | `/projects/:slug/details`, `/api/projects/setup` | ✅ | Critical | MVP | — (a setup save names its version; a stale one is refused 409, never merged: ST1 `295f12f8`, #551) |
| PJ-03 | Preview before publishing | Client | `/projects/:slug/preview` | ✅ | Normal | UAT | — |
| PJ-04 | A service-backed engagement from "Add to Projects" | Client, Seller | Overview | ✅ | High | MVP | — (the client creates every ticket and the details the seller edits exclude them, #427 (a) confirmed; either side's write shows on the other's next read: ST6 `08f27344`, #555) |
| PJ-05 | Overview and lane activity marks | Any | `/projects/:slug`, `/api/projects/nav-seen` | ✅ | Normal | UAT | — (#146) |

### Stages

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| PJ-06 | Create a stage (name, CREATE label, rate) | Client | board and timeline rigs | ✅ | Critical | MVP | — (#416, #421) |
| PJ-07 | Edit a stage: scope, seats, roles, price | Client | `/details`, `[channelId]/details` | ✅ | High | MVP | — |
| PJ-08 | Reorder stages | Client | `/details` | ✅ | Normal | UAT | — |
| PJ-09 | Delete or archive a stage | Client | `/details` | ✅ | High | UAT | Remove deletes an untouched stage and it stays gone (ST2, `60a0d652`, #553); a touched one is archived after a confirmation, every ticket on it settled (refunded before work started, its Fair Exit floor after) and archived, and no DELETE reaches a stage with history (PM-WP4b, #605) |
| PJ-10 | Stage dependencies (open on completion, chains) | Client | `/details`, `/timeline` | ✅ | High | UAT | — (PM-D7b, #617, `ad1fa620`): a waiting stage opens when its predecessor completes plus its delay (or before its deadline for a negative one), funds under the Chain Reaction at its own price, and refuses claims and work until then; the client opens one by hand. Guarded by PM-D7a (#593): no loop and no other project's stage on any path, a ticket's route inside its project |
| PJ-11 | Claiming pauses on a stage while your work there is overdue | Freelancer | claim on the board and the ticket | ✅ | High | UAT | — (#769: no limit on work held; the board reads `projects.get_my_overdue_stage_ids` and says why, the claim door decides; probe `overdue_claim_pause.sql`) |
| PJ-12 | Open Pull self-claim | Freelancer | stage Tasks | ✅ | Critical | MVP | — |
| PJ-13 | Manual assignment | Client | — | ✅ | Normal | UAT | Built (ST3, `1929b313`, #547): a Manual stage's client pins a Ready ticket to a live-seat holder (Routing control in the stage inspector, Assign to… and its picker); the freelancer accepts it by claiming or declines it, and nothing binds until then. Probe `seat_lock_and_pins.sql` region 3. Open: team-seat members are not offered in the picker (#547 (a)); an unfunded pin stays off the freelancer's board until funded (#547 (c)) |
| PJ-14 | Round Robin, Parallel Stream, Global Workload Kanban | Client | — | ⏸ | Normal | PROD | Planned (#338 P3) |

### Hiring & members

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| PJ-15 | Apply to a seat; withdraw | Freelancer | `/api/projects/{apply,applications/withdraw}` | ✅ | Critical | MVP | Notice in-app only |
| PJ-16 | Answer applications (accept → fund and confirm; reject) | Client | `/members?view=requests` | ✅ | Critical | MVP | — |
| PJ-17 | Invite to a project or stage (≤10, cooldowns) | Client | Members, `/api/projects/hire`, `/invite/:token` | 🟡 | Critical | MVP | An email invitation is answered by its own link, and an address with no account is mailed it once and lands on it after `/join` (NO1, #566, `invitation_email.sql`). The mail goes out on the owner's ruling in place of counsel's, saying why it came, with a signed stop and a wrong-recipient report that withdraws the invitation and shows the inviter Wrong address (#753). Left: the hosted send, CD2 (PRD-E4) |
| PJ-18 | Accept or decline an invitation | Freelancer | context panel, `/projects` | ✅ | Critical | MVP | — |
| PJ-19 | Stage invite link → ask to join | Freelancer | `/invite/:token` | ✅ | Normal | UAT | — |
| PJ-20 | Manage invitations, roles, admins, ticket grants | Client | `?view=invitations`, `/api/projects/:id/members/:mid/role` | ✅ | High | UAT | — (only definer doors write seats and participants: ST5 `70b0d8c5`, #554) |
| PJ-21 | Remove a member | Client | `/api/projects/members/remove` | ✅ | Critical | UAT | Each held ticket is refunded before work started or ends at its Fair Exit floor after, then back to New; the confirmation lists each ticket's outcome first (`/api/projects/members/removal-preview`); a direct unassign over held escrow is refused (PM-WP4b, #605) |

### Tickets & delivery

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| PJ-22 | Create or edit a ticket (stages, dates) | Client | board, `/api/projects/board/ticket` | ✅ | Critical | MVP | — (every hold is at its stage's own price; a ticket carries none: PM-P6, #598) |
| PJ-23 | Fund a ticket stage by stage (wallet or card) | Client | funding line → basket or Buy now | ✅ | Critical | MVP | Driven end to end in a browser on the live path (TK2, #557; `npm run test:e2e:funding`, two runs in a row on a fresh reset): one stage through the basket and the checkout narrowed to the ticket, paid from the business wallet; a stage held and two later ones prepaid in one Buy now, the freelancer seeing the marks; Buy now by a 3-D Secure card and a plain one, held after the signed webhook and after a reload; a short wallet and a paid-for stage refused. Open, not blocking: once the funding stage is held the ticket offers no later stage to buy (#557 (b)). TK1 (#556, `592ccfc0`): everyone on a ticket sees which stages are prepaid, never the amounts; a reservation keeps its price; the payer refunds one prepaid stage while unreached; a ticket sent back to New gives its reservations back (probe `stage_funding_prepaid.sql` 9–13; walked as Maris and Hannah Cole) |
| PJ-24 | Claim a ticket | Freelancer | `/api/projects/ticket/claim` | ✅ | Critical | MVP | — (seat, Ready, held escrow and capacity checked in SQL) |
| PJ-25 | An expired claim releases and refunds | System | job `projects-release-expired-claims` | ✅ | Critical | UAT | PM-WP1 (#516, `07d853f6`, PRD-G2 ✅): every 15 minutes, a claim still only `claimed` after 24 hours goes back to the pool, skipped if its work is starting; the claimant and the client are told and one history row is written. An escrow held at the claim is refunded; a prepaid one is re-armed, the ticket back in Ready, still funded. Probes `claim_ttl_sweep.sql`, `claim_ttl_sweep_race.sql` |
| PJ-26 | Move a ticket (drag, menus, drop refusals) | Client, Freelancer | `/api/projects/ticket/move` | ✅ | Critical | MVP | — (PM-WP6, `4be0dc3e`, #596): one rule, `projects.fn_assert_ticket_move`, on `move_ticket` and the table alike — an unclaimed ticket is the client's to move (review authority or a ticket manager), a claimed one its freelancer's and the client's project managers', never while it is being worked (#94). Each card carries the server's `canMove` / `moveTargets` and the board drags and drops only by them; `ticketMoveAllowed` is held to the same 1,536-cell truth table (`ticket_move_matrix.sql`). Walked: the client drags unclaimed cards and not the one being worked, the freelancer only her own, on its stage board |
| PJ-27 | Submit a deliverable or a draft | Freelancer | `/api/projects/submissions/create` | ✅ | Critical | MVP | — (drafts are their submitter's and their team's in RLS, realtime and the explorer, a client insert is a draft on its own ticket, stage and submitter with no review fields, every submission is numbered at insert, and a draft and its files are one write: PM-WP9, `17279158`, #604) |
| PJ-28 | Request a revision or a paid revision | Client | `…/submissions/:sid/review`, `paid-revision` | ✅ | Critical | MVP | — |
| PJ-29 | Accept a submission → release and Chain Reaction | Client | `…/review` | ✅ | Critical | MVP | — (each stage is held at its own price: PM-P6, #598; the next stage is the next live stage of its own project, and a freelancer with no seat or no room there leaves it unassigned and claimable: PM-D7a, #593) |
| PJ-30 | Approve a stage → release and handover unlock | Client | `…/stages/:id/approve` | ✅ | Critical | MVP | — (a stage's status is derived from its work: In progress while its tickets are worked or in review, Completed once every ticket is done or it is paid, Disputed and Blocked; the stored status is the money doors' alone: PM-S3, `55334241`, #603) |
| PJ-31 | A silent client's delivery auto-approves (ghosting) | System | — | ✅ | Critical | UAT | Built (PM-GH1, #599, `d40c108e`): approved automatically 14 days after it was sent, through the reviewer's own Accept; the 7- and 13-day reminders ride the in-app engine, their email is PRD-E5's and the hosted send CD2's (PRD-F23) |
| PJ-32 | Change a due date by agreement | Client, Freelancer | ticket modal, `/api/projects/ticket/due-date` | ✅ | Normal | UAT | — (PM-WP6 step 6, `4be0dc3e`, #596 (b), (c)): a claimed ticket's dates are frozen to both sides; one side proposes (one stage's date, or a whole-dated ticket's), the other accepts or declines, the proposal lapses when the ticket leaves work, and an accepted date re-judges a held deadline bonus (`ticket_due_date_agreement.sql`). Walked: @marisdelacroix proposed 20 Dec from the ticket view and @hannahcole accepted it; the date moved, both sides were told |
| PJ-33 | Report Workload Intensity | Freelancer | — | ⏸ | High | UAT | Withdrawn with Workload Intensity (#769): a ticket costs its stage's price, so there is no figure to contest |
| PJ-34 | Delete or archive a ticket | Client | `/api/projects/ticket/delete` | ✅ | High | UAT | Delete deletes a ticket without history and archives every other after its refund or Fair Exit split, from the board's menu and the ticket view's; history, submissions and reports kept; refunds read `refunded` (PRD-B6, PM-WP4b, #605) |
| PJ-35 | Ticket deep link and Copy link | Any | `?tkv=tkt-…` | ✅ | Normal | UAT | PM-WP8 (#601, `52bbb3b3`): Copy link and Open in a new tab give `?tkv=tkt-…` on the reader's page, else `/board` or the engagement (`ticketShareHref`); the `?ticket=<uuid>` builder (`TicketView.tsx:1120-1125`) is gone |
| PJ-36 | Board views, filters, grouping | Any | `/board`, `[channelId]/tasks` | ✅ | High | MVP | PM-WP8 (#601, `52bbb3b3`): `?view=&group=&q=&sort=&dir=` is the board's state (`BoardQuerySchema`; a 303 to the canonical query; `replaceState`; no `localStorage`), walked live at 1440 and 390; `/board` and stage `tasks` answer 303 for a type without them (PRD-J5's board half) |
| PJ-37 | Timeline (Gantt) | Any | `/timeline`, `/api/projects/timeline` | ✅ | Normal | UAT | The API answers a Task `404` with `view_absent` (PM-WP8, #601, `52bbb3b3`) |
| PJ-38 | Submissions explorer | Any | `/submissions/*` | ✅ | High | UAT | — (the tree is addressed `stg-…` · handle · number, one parser validated with `SubmissionListParamsSchema` serves both routes, and a uuid or unknown segment is a 404, never a shorter path: PM-WP9, `17279158`, #604) |

### Completion & exit

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| PJ-39 | Fair Exit (end a stage early) | Client | FairExitDialog, End this ticket, `…/fair-exit` | ✅ | Critical | UAT | #602, `4d00df2d`: each ticket settles at the higher of the client's tier (0–100%) and the floor its work has earned (`fn_fair_exit_floor`), per stage, per ticket or on a project cancel, after a 48-hour contest window |
| PJ-40 | Complete a project | Client | kebab, Overview band, `POST /api/projects/:id/complete` | ✅ | High | UAT | #569: completes on its own when the client approves the last stage with every ticket ended (`approve_stage` → `fn_complete_project`), or by the client's Complete, which closes the open work nobody funded and is refused while money is held (PF409) or under a live dispute (PD409); the review offer opens and the other side is told; a completed project takes no new escrow, and the client reopens it to extend (`project_completion.sql`; live as Priya Raman at 1440, 900 and 390) |
| PJ-41 | Cancel a project | Client | kebab, card, `POST /api/projects/:id/cancel` | ✅ | High | UAT | #479: settles first (unclaimed back whole, claimed work at the higher of the client's Fair Exit tier and its floor, through a 48-hour contest window, #602), then Cancelled; a dispute refuses (PD409); live at 1440 and 390 (the Overview band below the lane breakpoint) |
| PJ-42 | Archive a project | Client | kebab, `DELETE /api/projects/:id` | ✅ | Critical | UAT | #479: refused while escrow is held or reserved (PF409) and Cancel opens in its place (lane, card, `/details` rig; seen at 1440 and 390); archives once settled (`brief_cancel.sql`) |

### Disputes

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| PJ-43 | Raise a stage or ticket dispute (offer, Evidence Vault, PDF) | Client, Freelancer | DisputeCaseDialog (ticket view) | ✅ | Critical | UAT | EX2 (#548, #549, `21427dae`): either side raises on a ticket's held or still-clearing stage money, offers and accepts a split, an auditor rules through the ticket doors, and the ticket is frozen and tagged Disputed meanwhile. EX3 (#558, `a91a5080`): the raise freezes a hashed Evidence Vault (terms, escrows, history, submissions with their file hashes, the stage's rooms), its files copied to a private store; the parties read its hash and download the case summary PDF, an operator opens the raw snapshot. ⚖️ Retention is counsel's (no purge) |
| PJ-44 | No-show claim → attendance audit | Buyer | `/api/sessions/sittings/:id/no-show` | 🟡 | High | UAT | Never run on live Zoom or Teams (#386, #392) |
| PJ-45 | Respond with evidence; escalate | Client, Freelancer | DisputeCaseDialog | ✅ | High | UAT | — (`finance-dispute-sweep` registered); covers ticket cases too since EX2 (#548) |
| PJ-46 | Contest a Fair Exit | Freelancer | ticket Finances → Contest | ✅ | Normal | UAT | #602, `4d00df2d`: the payee contests a Fair Exit inside its 48-hour window, which opens a ticket dispute (`contest_fair_exit`) |

The operator's ruling is MW-59.

### Messaging

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| PJ-47 | Stage room and Discussion chat | Client, Freelancer | `/discussion`, `[channelId]/chat` | ✅ | Critical | MVP | Live delivery is built: a new message, an edit and a delete for everyone reach an open chat through its long-poll (COMMS MS3, #591; PRD-E3); a reaction is written as the reader's own row, one of six emoji, and tells the author (MS5, #595), and a reaction added or taken back reaches every reader with the chat open through the same long-poll (PRD-E20, #627); an archived room refuses a post at the database too, a body is at most 8,000 characters, and a sender's 61st message in a minute is refused, however many processes or direct writes there are (T&S P2d, #630, `8ce2941c`; probe `trust_p2_grants.sql`); rooms carry read marks (PRD-E13, CH3, #560). Edit and delete are built: the author edits within 15 minutes and deletes for everyone, an archived or disputed room's messages cannot change, every revision is kept for evidence (CH1, `2e8df2a4`, #562; probe `message_edit.sql`) |
| PJ-48 | Team and business private project rooms | Team admin, Business member | stage tree | ✅ | Normal | UAT | — CH2 (#561, `1958096c`): a team's own room opens when its seat on a stage goes live and a business's on every stage of a business-client project, in the same transaction (`comms.open_private_rooms`); only that team's, or the client side's, people read them (probe `private_rooms.sql`; live, North Loop's member and Atlas's client) |
| PJ-49 | DMs and groups (create, members, photo) | Any | `/messages/:id`, `/api/messaging/*` | 🟡 | Critical | MVP | The group photo is screened before it publishes (T&S SN3, #645); a hosted environment needs its node (PRD-D10). Live delivery is built (COMMS MS3, #591; PRD-E3). Addressed by `cht-` refs through one send door (#508). Read marks are the chat's POST after paint (SAC3, PRD-C11) |
| PJ-50 | Project DMs shown inside the project | Client, Freelancer | `/projects/:slug/cht-…` | ✅ | Normal | UAT | CH3 (#560, `619a3885`): the Private Messages group lists every thread stamped with or brought into the project, groups included, with no 500-message cap; its Files and Members tabs read the thread; reading it in place marks it read in `/messages` too; the Members "Message" brings a pair DM in (the other is told) and either may take it out, stamps kept. Probe `room_read_marks.sql`; live as Noor and Juno on the dev server: the room's and the DM's dots set and cleared, `/messages` cleared, the Files and Members tabs, take out and bring back |
| PJ-51 | Inbox folders: Primary, Requests, Archived | Any | `/api/messaging/conversations/[id]/folder` | ✅ | High | MVP | — |
| PJ-52 | Mute or delete a conversation | Any | `/messages` menus | ✅ | Normal | UAT | MS5 (#595, `639b8180`): both are server state, so they hold on every device: the header and row Mute write `comms.set_dm_muted` (a muted conversation sends no notice), and Delete conversation, confirmed first, writes the person's own `deleted_at` through `comms.set_dm_deleted`. A one-to-one conversation comes back with the other person's next message or when they open it again, a group only when a member adds them back, and a team's or business's channel cannot be deleted (probe `chat_actions.sql`) |
| PJ-53 | Context panel (accept, decline, fund and confirm a seat) | Client, Freelancer | `/api/messaging/conversations/[id]/context` | ✅ | High | MVP | — |
| PJ-54 | Link previews and the `/exit` interstitial | Any | `/api/links/preview`, `/exit` | ✅ | High | UAT | A link is `safe` only after a clean Web Risk lookup; offline or with no key it reads "not checked" and opens through `/exit` (LK1, #624, `c0840d7f`) |
| PJ-55 | Find in conversation | Any | Ctrl/⌘+F | ✅ | Normal | UAT | — (#418) |
| PJ-56 | Chat attachments; Go to message | Client, Freelancer | `/api/messaging/files` | 🟡 | High | MVP | Scanned for malware before it is admitted (T&S SN1, #621); admitted through the one admission contract (T&S SN2, #637); a hosted environment still needs its node (PRD-D3, TRUST H3). CH4 (#559): a send and its files are one write, so a refused file fails the send whole (M15 closed); a voice memo keeps its length and waveform on its link row and plays after a reload (M18 closed) |
| PJ-57 | Contact-detail masking and Projective Unlock | System | send path | ✅ | Critical | MVP | Tiers 1 and 2 and the unlock work (Tier 1: T&S P1d, #628, a 422 in the composer); the marketplace window and the cooling-off built (T&S P2b, #636); Tier 3 built and gated off (T&S SN6, #653, `8984ff97`: Presidio scores protected-phase messages and split numbers after they are stored, a reviewer acts on its findings); counterparty masking built (T&S P2c, `8644b602`, #742: every text one side of a protected engagement writes for the other is masked while the phase holds, refused first at its write service and queued for Tier 3; a shared file's name is masked to the other side) |
| PJ-58 | Report a message or file | Any | `POST /api/reports` | ✅ | High | PROD | Built (T&S R2, `2e67a877`, #635): Report message in every message menu, Report file in the files hub, the details panel and the inspector, Report on a submission; one dialog files the subject and a reason, and the report waits in `/admin/reports` with its frozen snapshot (walked live) |

### Notifications

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| PJ-59 | Notifications drawer and `/notifications` | Any | `/api/notifications/*` | ✅ | High | MVP | 30 s ETag poll; in-app only |
| PJ-60 | Email notifications, digests, escalation | System | — | 🟡 | Critical | UAT | Built locally: the dispatcher (NT2, #344 (a)) and email through Resend with signed bounces (NT3, #339 N3). A hard bounce blocks every category, and Settings → Account offers Confirm again. Escalation adds an email the dispatcher sends. The daily and weekly digests are claimed once and mailed as counts, titles and links (NO2, #565; PRD-E15). Left: a hosted send (CD2; PRD-E4, E5, E10) |
| PJ-61 | Web push and SMS | System | — | 🟡 | Normal | PROD | Web push is built locally (NT4): a browser turned on in Settings → Notifications → This device gets notifications through the dispatcher, proved in Chromium against FCM. A failing browser is dropped only when the push service says it is gone, after 5 consecutive failures across at least a day, or after 180 days with nothing delivered, and Settings then says so with Turn on again (NO3, #567; PRD-E18 ✅, probe `push_device_health.sql`). Left: SMS (NT5, PRD-E8) and hosted VAPID keys (CD2; PRD-E7) |
| PJ-62 | Chat message notifications | Any | — | ✅ | High | UAT | MS4 (#590, `a2e952db`): a message tells its readers in the inbox, `message.new` per conversation and `message.mention` for a person it @mentions, linked to the conversation, and never the sender or anyone who muted it. A mute made on `/messages` is honoured only from MS5 step 1 (PJ-52); email and push of these notices wait on CD2 (PRD-E5, E7) |

Notification preferences are ID-42.

### Files & assets

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| PJ-63 | Files hub: upload, folders, move, soft delete, dedup, history | Any | `/files/*`, `/api/files/*` | 🟡 | High | MVP | Every upload is scanned for malware (T&S SN1, #621; a hosted node is PRD-D3's); quota fails open until you flip it (#58; on in UAT, ruled #564; every stored byte, WebP tiers included, is metered since #564); an upload that never finishes is swept hourly and a person may have 20 waiting (T&S SN2, #637; F15); a deleted file's bytes are purged after 30 days and its row kept (#564, FL1) |
| PJ-64 | Link assets | Any | `/api/files/link` | ✅ | Normal | UAT | A filed link is `safe` only after a clean Web Risk lookup, else "not checked" behind `/exit`; a stored "not checked" verdict is rescanned after 30 minutes (LK1, #624, `c0840d7f`) |
| PJ-65 | Storage connectors | Any | Settings → Integrations, `/api/integrations/{browse,import}` | 🟡 | Normal | UAT | Steps 1–4 of FL2 landed (#568): a Drive file is added to the library as a reference, the tree pages and a drive's search is Drive's own, and S3 connects on its credential form; Dropbox, OneDrive and Frame.io are ruled Planned (#568). Add to Library asks for the folder, the library lists the added file there, and the person who added it, or the workspace's owners and admins, can remove it from the library, leaving it in Drive (#568 (b), (c), (i), ruling 2). Left: the live Drive round trip (FL2 step 5, with you) |
| PJ-66 | File Inspector | Any | `/inspect/:fileSlug`, `/api/media/proxy/:id` | ✅ | High | UAT | FL3 done (#563): the page routes by `fil-` and a uuid 404s, the inspector CSP is its own viewer base (F26), a raw PDF is a sandboxed attachment (F20). The Access tab's Link settings dialog paints sharp above its scrim (`0a862f88`, #570 (d)): its panel was `position: static`, so once the enter transition settled the absolutely positioned scrim painted over it in every browser, blurring it and catching every press (a press on a choice closed the dialog); the panel is positioned now, like every other app modal's |
| PJ-67 | Preview modal; project Files tab | Client, Freelancer | `/projects/:slug/files` | ✅ | High | MVP | — |
| PJ-68 | Share links and access grants | Any | `/api/files/{share-*,access}`, `/files?source=shared` | ✅ | High | UAT | — (a person grant tells that person and every grant is listed in Shared with me; a tier drop below Anyone with the link revokes the file's links after a confirm naming how many: FL4, #570; the block check is PJ-78) |
| PJ-78 | A person grant respects a block between two people | Any | `/api/files/access` | ✅ | Normal | PROD | — (#749, `3c5f7983`: `files.set_item_access` refuses a named person on either side of a block with the sharer or the file's owner, `PB403`; the blocker reads "You blocked {name}. Unblock them to share files with them.", the other side "You can't share this file with this person.", which never says block; blocking revokes the person grants already made between the two; probe `person_blocks.sql`) |

### Calendar, integrations & rooms

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| PJ-69 | Calendar entries, reminders, routines, colour, views | Any | `/calendar`, `/api/scheduling/{events,reminders,routines}` | ✅ | High | UAT | Reminders in-app only |
| PJ-70 | `.ics` import and export | Any | `/calendar` | ✅ | Normal | UAT | — (import saves native entries, #442) |
| PJ-71 | Entry invitations and RSVP | Any | `/api/scheduling/{invites,rsvp}` | 🟡 | High | UAT | Push and email not sent (#390; PRD-E4) |
| PJ-72 | Guest RSVP by token | Guest | `/rsvp/:token` | 🟡 | Normal | UAT | The hosted send (CD2). Guest mail honours bounces and the suppression list, from its own sender (NO4, #571); the POST is origin-checked since #475 (PRD-C12 ✅) |
| PJ-73 | Reschedule handshake and vote; courtesy no-show marks | Any | EventModal, `/api/scheduling/{reschedule,calls}` | ✅ | High | UAT | — (a vote past its deadline settles on a timer, `scheduling-settle-votes`; only the electorate's ballots count; OPS2, #513, PRD-G4 ✅) |
| PJ-74 | Project calendar | Client, Freelancer | `/projects/:slug/calendar` | ⏸ | Normal | UAT | Read and RSVP only by ruling (#343 C7 (a), #413) |
| PJ-75 | Connect and disconnect integrations | Any | Settings → Integrations, `/api/integrations/*` | ✅ | High | UAT | Live behind `INTEGRATIONS_BACKEND_LIVE`; the vault key rotates without a reconnect (PRD-H2 ✅, CFG2, #754) |
| PJ-76 | Calendar sync (busy in, mirror out) | Any | jobs `integrations-calendar-sync`, `outbound-sync` | 🟡 | High | UAT | Google proven; Microsoft never run (#386) |
| PJ-77 | Rooms (Meet, Teams, Zoom, custom), join, presence | Any | `/meet/:roomSlug`, `/api/integrations/webhooks/:provider` | 🟡 | High | UAT | Built (SCH-WP4b/5); unproven on live Teams, Zoom, Meet (#386, #392) |

---

## MW — Money, workspaces, legal & operator

### Wallet

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| MW-01 | Wallet overview and scope carousel (`?w=`) | Any | `/wallet?w=`, `/api/wallet/{overview,switcher,funding}` | ✅ | Critical | MVP | Cross-currency totals: the server marks each an estimate and names what it excludes (SV5, #588), and every surface renders it: `≈`, the rates' date, "Excludes …" (UI5, `6c7269c3`; C13, PRD-F20 ✅); FA UI gates D1/D2 (UI1) and D7 (UI3, `e8b2ca49`: each pot opens the Pots dialog) fixed |
| MW-02 | Top up by card | Any | wallet hero, `/api/wallet/action` | ✅ | Critical | MVP | Needs the FINANCE flag and a Stripe key (the hero's Top up is the one home since #438; N15 superseded, #584) |
| MW-03 | Saved cards (add, default, remove) | Client, Business member | `/api/finance/cards/*`, `/api/cards` | ✅ | High | UAT | — |
| MW-04 | Transfer between own wallets or into a vault | Any | `/api/wallet/action` | ✅ | High | UAT | Same currency only; converting into another currency is DB18's Convert, built and switched off (#586) |
| MW-05 | Vault access rights (add, spend, withdraw, distribute) | Team admin, Business member | `/api/wallet/access` | ✅ | High | UAT | No reconciler of vault rights against workspace capabilities |
| MW-06 | Pots and reserves | Freelancer, Team admin | wallet lane | 🟡 | Normal | PROD | Built for a personal wallet (DB5; UI3, `e8b2ca49`): the Pots dialog creates, edits and archives pots and sets money aside or releases it, and the wallet shows Available and Earmarked side by side. A team wallet's pots have no surface yet (the overview projects only a personal wallet's) |
| MW-07 | Recurring deposits | Client, Business member | `/api/wallet/action`, job `/api/finance/cron/deposits` | 🟡 | Normal | UAT | The HTTP job skips without the FINANCE cron secret (PRD-G6); each rule's row menu pauses, resumes, re-prices or removes it (UI3, `e8b2ca49`) |
| MW-08 | Income Smoother | Freelancer | wallet config | ⏸ | Normal | PROD | Planned (#337 M6); refused `smoother_planned` |
| MW-09 | Transactions, CSV export, analytics | Any | `/wallet/transactions`, `/wallet/analytics` | ✅ | High | UAT | — (UI4, `eef09c07`) |
| MW-10 | Statements and bills (PDF) | Any | `/wallet/invoices`, `/api/finance/{statements,invoices}/[id]/pdf` | 🟡 | High | UAT | Each bill and issued statement has a PDF action, a refusal in words (UI2, #584); a statement download not yet walked live (none seeded); tax lines planned (A9) |
| MW-11 | Multi-currency wallets and display conversion | Any | `/api/finance/fx` | 🟡 | High | PROD | Seed rates: the hourly feed and its Open Exchange Rates adapter are built (#539, #573, #577; records all 12 or none; a rate ages in market hours) but its App ID is not set (a human step); the server carries the staleness mark (SV5, #588) and every converted figure renders it (UI5, `6c7269c3`; PRD-F21); the exponent list is one, TS = UI = SQL (DB8, #538; SV5, #588); an entity's currency comes from its owner's confirmed country (FBP DB9 done) |

### Payouts & verification

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| MW-12 | Stripe Connect payout-account onboarding (Accounts v2) | Freelancer, Business member | `/settings/verification`, `/api/finance/connect/*` | ✅ | Critical | MVP | — (a payout-account change asks for a fresh code: MFA2 + MFA3, PRD-C17 ✅) |
| MW-13 | Identity verification (Stripe Identity) | Freelancer | `/settings/verification`, `/api/finance/identity/session` | ✅ | Critical | MVP | — |
| MW-14 | The payout-ready earning gate ("no forever-escrow") | Freelancer, Team admin | gig and seat doors | ✅ | Critical | UAT | — (DB15, `9329d713`; SV7: every refusal says who acts — a buyer reads `seller_unavailable` at checkout and a 403 at seat reservation, a seller "Verify to publish". Walked 2026-12-01: @noor paid from her wallet for a Studio Fern session while one shareholder's payout set-up had lapsed, and Pay answered "This seller can't take payments yet, so this can't be booked right now. It's still in your basket." Nothing was charged, the line stayed, and the panel now says it once (`refusalLines`). A one-off bought from a seller who isn't ready goes through and binds nobody until a gated claim, as PRODUCT_SPEC §5 rules) |
| MW-15 | Withdraw to a bank | Freelancer, Team admin, Business member | wallet hero, job `/api/finance/cron/payouts` | 🟡 | Critical | MVP | Nothing is priced in AED, INR or NGN (#423, FBP DB9 done), and a payout in each other currency needs that settlement currency enabled in the Stripe Dashboard (a human act); a short-balance Transfer is returned and alerts (DB9); the stale-payout sweep is an HTTP job |
| MW-16 | A failed or cancelled bank payout | Freelancer, Team admin, Business member | webhook `payout.failed` | 🟡 | High | UAT | SV8 (`06525205`, `6e44f059`): a team's, business's or enterprise's owner and withdrawers are told, the notice links to the payout details, and the wallet says so until a later bank payout re-pays it. Left: the notice is in-app only (PRD-E4–E6); money left in Stripe pending counsel (M9) |
| MW-17 | Payout schedules (weekly, monthly, threshold) | Freelancer, Team admin | wallet config, job `/api/finance/cron/payout-schedules` | 🟡 | Normal | UAT | Built (DB4), awaiting re-verification; the HTTP job skips without the FINANCE cron secret |
| MW-18 | Instant payouts | Freelancer | — | ⏸ | Normal | PROD | Ruled (#337 P3 (d)); refused `instant_payout_planned` |
| MW-19 | Chargebacks, money side | Client, Freelancer | webhook `charge.dispute.*` | 🟡 | Critical | PROD | Ledgered in any order (DB2); the payee's still-clearing money is frozen and recovered first (DB6, #532, `dispute_window.sql`); platform losses read on `/admin/ledger` (DB16). Left: one Stripe test-mode dispute through the signed webhook, won and lost |

Refunds are MK-31.

### Business billing

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| MW-20 | Consolidated monthly invoice; pay on account | Business member | Billing module, job `finance-billing-cycle` | 🟡 | High | UAT | No tax (A9); `invoice.issued` in-app only; intervaled invoicing is Business Pro's, bought on `/pricing` (SBP S4, `86c9048c`) |
| MW-21 | Pay an invoice from the wallet | Business member | `/businesses/:h/billing`, `/api/finance/invoices/[id]/pay` | ✅ | High | UAT | — (KYB-gated, #247 (h)) |
| MW-22 | Auto-funding queue (Off, Add to basket, From wallet) | Business member | Billing module | 🟡 | High | UAT | Notices in-app only; the amount assert and the born-in-work gate landed (DB14, #574) |
| MW-23 | Low-balance warning and floor top-up | Business member | Billing module | 🟡 | Normal | UAT | `wallet.low_balance` in-app only; the floor top-up rides the deposits HTTP job (PRD-G6) |
| MW-24 | Spend approvals (request, decide, withdraw, expire) | Business member | checkout, `/api/workspace/spend-{decide,withdraw}` | 🟡 | High | UAT | Nothing asks for approval away from checkout (#239 (c)); Review now follows the server's `decidable` (V6, #584) |
| MW-25 | Business spend policy (caps, threshold, approvers) | Business member | `/businesses/:h/spend` | ✅ | High | UAT | Caps and threshold are Business Pro's, bought on `/pricing` (SBP S4, `86c9048c`; the gates back on, #472) |

### Plans & commission

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| MW-26 | See my plan (Settings → Billing) | Any | `/settings/billing` | ✅ | Normal | UAT | — (the current plan and each plan's price in the viewer's currency, SBP S5, `44fdc428`; buying, changing and cancelling stay on `/pricing` (MW-27), which the block links to; walked 2026-12-01 as @noor) |
| MW-27 | Buy, upgrade, downgrade or cancel a plan | Any | — | ✅ | High | UAT | `/pricing` (SBP S4, `86c9048c`): **Choose** buys a plan through Stripe Billing Checkout; **Change plan** (an upgrade, or a downgrade at period end) and **Manage plan** (cancel, card) open the customer portal; the webhook records each (`55ef2414`). Offered only to whoever may bill the account (a team's owner, or an admin granted billing, `088ccab5`) |
| MW-28 | Allowances and entitlements enforced | Any | `get_proposal_allowance` | 🟡 | High | PROD | Footprint and storage enforcement switched off; the business gates and, since #772, the proposal limits (15 / 45 a week, 2 / 5 every 10 hours) are enforced |
| MW-29 | Agency tier and annual prices | Team admin | — | ✅ | Normal | PROD | Agency (`team_agency`, monthly; annual by contract) and the annual prices are on `/pricing` (SBP S6) and bought there (SBP S4, `86c9048c`) |
| MW-30 | Marketplace commission on a product sale | Freelancer | checkout `place_wallet_order` | ✅ | High | UAT | — (DB11; 8% at every Standing rung, £1 at least, #764) |
| MW-64 | Every Standing rung is reachable | Freelancer | `org.fn_recompute_standing` | ✅ | Normal | PROD | A perfect record reaches Elite and a review moves its subject at once (RV3, #583, `standing_reviews.sql`); a settled ticket or stage marks its providers and the 15-minute Standing sweep refreshes every delivery input live (PM-WP5b, #609, `reliability_inputs.sql`) |

Public pricing is ID-04.

### Teams

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| MW-31 | Create a team (draft, handle check) | Freelancer | `/teams/create`, `/api/workspace/{create,handle}` | ✅ | Critical | MVP | — (payout-ready gated, #196) |
| MW-32 | Team setup, publish, visibility | Team admin | `/teams/:h`, `/teams/:h/settings` | ✅ | High | MVP | — |
| MW-33 | Invite by @handle or email (batch, revoke, resend, accept) | Team admin, Business member | Invite modal, `/api/workspace/invite*` | 🟡 | Critical | MVP | Email invitees get no email (PRD-E5); no step-up on role grants |
| MW-34 | Invite links and join requests | Team admin, Business member | `/api/workspace/{invite-link,join-request}` | ✅ | High | UAT | — (#318, #405) |
| MW-35 | Roles: presets, custom, templates, archive | Team admin, Business member | `/api/workspace/{role,role-archive}` | ✅ | High | UAT | The Contributor grant is an open flag (#264 (a)) |
| MW-36 | Roster: change role, remove, leave, stake redistribution | Team admin, Business member | `/api/workspace/{member,roster}` | ✅ | High | MVP | Scheduling an erasure leaves every seat and the stake redistributes by the split rule (ERA3, #623, `1f5c2e86`); payout readiness is on the roster (SV7) |
| MW-37 | Team and business channels | Team admin, Business member | `/teams/:h/channels/*` | ✅ | Normal | UAT | — (#306) |
| MW-38 | Team payout splits and distribution | Team admin | `/teams/:h/payouts`, `/api/workspace/payout` | 🟡 | Critical | MVP | Co-op split works; Finder's fee and Benevolent dictator need Pro Team (bought on `/pricing`, SBP S4); a team below Pro is paid as Co-op and a departed finder gets 0 (DB20, #579) |
| MW-39 | Transfer ownership | Team admin, Business member | `/api/workspace/transfer-ownership` | ✅ | High | UAT | — (atomic; the owner gives a fresh code first: MFA2, #729) |
| MW-40 | Archive or restore a team | Team admin | Settings, `/api/workspace/update` | ✅ | High | UAT | — (ARC1, `580a4a89`: wallet, clearing and withdrawal blockers; the vault read-only while archived) |
| MW-41 | Team verification, analytics, Standing modules | Team admin | `/teams/:h/{verification,analytics,standing}` | ✅ | Normal | PROD | — (#713: Standing is a section of Analytics, Verification a section of Settings, and their segments 308 there; PRD-A3, `438f63bf`) |

### Businesses & enterprise

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| MW-42 | Create a business | Any | `/businesses/create`, `/api/workspace/create` | ✅ | Critical | MVP | — |
| MW-43 | Business KYB (Connect onboarding) | Business member | `/businesses/:h/verification`, `/api/finance/verify/kyb` | ✅ | Critical | MVP | Needs the FINANCE flag |
| MW-44 | Business setup and publish | Business member | `/businesses/:h` | ✅ | High | MVP | — (#248) |
| MW-45 | Business settings (visibility, archive, restore) | Business member | `/businesses/:h/settings` | 🟡 | High | UAT | Settings unbuilt (#244 (d), #261 (c)); a published business stays invite-only, so its page never opens |
| MW-46 | Co-owner and billing grants | Business member | Members | ✅ | High | UAT | — (#238, #249) |
| MW-47 | Business finance head and pooled wallet | Business member | `/businesses/:h/finance` | ✅ | Critical | MVP | — (#248) |
| MW-48 | Talent bench and re-hire | Business member | `/businesses/:h/talent`, `/api/workspace/bench` | ✅ | Normal | UAT | — |
| MW-49 | Business analytics, Standing, Projects modules | Business member | `analytics`, `standing`, `projects` | ❌ | Normal | PROD | Placeholders; Projects only links to `/projects` |
| MW-50 | Departmental isolation and project "Sets" | Business member, Enterprise owner | — | ❌ | Normal | PROD | No departments model or access scoping |
| MW-51 | Enterprise sign-up | Enterprise owner | `/join` (enterprise) | ✅ | High | UAT | — (OWN1, OWN2) |
| MW-52 | Enterprise console and departmental controls | Enterprise owner | `/api/context/{enterprises,switch}` only | ❌ | High | PROD | No enterprise console route |
| MW-53 | Enterprise KYB and vault money | Enterprise owner | — | ❌ | High | PROD | `fn_kyb_missing` refuses enterprise vault moves until KYB, yet nothing can verify an enterprise |
| MW-54 | Cross-department invoicing; negotiated-rate contracts | Enterprise owner, Operator | — | ❌ | Normal | PROD | `finance-model.md` §16 "not built yet"; nothing writes `finance.negotiated_rates` |

### Legal, IP & compliance

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| MW-55 | Legal workspace: IP chain of title, audit packs | Client, Freelancer | `/legal/workspace`, `/audit-packs` | ✅ | Normal | PROD | Built (LG4, #643; LG5, #646): `/legal/workspace` explains the transfer record, shows the latest and how to check one; `/legal/workspace/transfers` lists every record the viewer is party to, with its PDF and signed JSON; `/legal/workspace/audit-packs` requests a project's audit pack, the client's or a payee's, shows its status and downloads it for 7 days, its manifest signed and every file's hash listed. Walked on the local stack: a client's and a team member's packs requested on the page, built, downloaded and verified |
| MW-56 | A deed of transfer issued on escrow release | Client, Freelancer | `/legal/workspace/transfers` | 🟡 | High | PROD | Built (LG4, #643): issued once the escrow's money has finally cleared, the files hashed on the server, signed (Ed25519), checkable at `/legal/verify`. Left: the deed's text pending counsel (PRD-M1), and your signing key in each hosted environment |
| MW-57 | Tax documents (invoice tax, 1099 / W-9, VAT reverse charge) | Freelancer, Business member | — | 🟡 | High | PROD | Payout side built (LG6, `6e7487ea`, #527): a seller's private residence certificate shown to one client, Stripe Express pointed to, and the operator's reporting CSV; 1099 / W-9 not built (no Stripe path for this account). Invoice tax lines and reverse charge built with checkout tax, off pending counsel (CK4, #544; A9, PRD-M5)|
| MW-58 | AML monitoring | Operator | `/admin/ledger` (AML signals) | ✅ | Normal | PROD | Built (LG7, #529): round trips and rapid churn are recorded at the money doors and an operator reads them, with their facts, on `/admin/ledger` (a member gets 404); the Safety Hold is built and off (⚖️). Seen 2026-11-30 (LG7's rest, db47ac37): rosalindqvist reads a seeded signal of each kind at 1440 and 390 px and a member gets 404. The reporting programme stays dormant by ruling (Identity X2; PRD-M6) |

Request to Sell and shared IP are MK-46.

### Operator

| ID | Flow | Persona | Entry | Status | Crit | Gate | What's missing |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| MW-59 | Dispute desk queue and rulings | Operator | `/admin/disputes`, `/api/finance/disputes/[id]/{resolve,escalate}` | 🟡 | Critical | UAT | Release, refund and split rulings work; release refuses an open dispute (DB3); no deadline on `under_review` (#212 (c)); freeze unbuilt (DB6); parties told in-app only |
| MW-60 | Contact request triage | Operator | — | ❌ | High | UAT | Intake works (#276); no operator inbox; nothing calls `ops.set_contact_request_status` (PRD-A7) |
| MW-61 | Moderation queue, reports, penalties | Operator | — | ❌ | Critical | PROD | R1–R5 not started (PRD-D9) |
| MW-62 | Reconciliation and conservation views | Operator | `/admin/ledger` | ✅ | Critical | PROD | `/admin/ledger` (#483) shows an operator the conservation identity per currency, its last 30 nightly checks and the open wallet drift, and its Alerts section what was raised and sent (#507); its Stripe section (#600, MR5, `fabb52fe`) what the platform's Stripe balance holds against the ledger per balance currency, every line no ledger fact explains resolved with a note |
| MW-63 | Operator metrics and provisioning | Operator | — | ❌ | Normal | PROD | No operator dashboard; `ops.admin_users` filled by seed or SQL only |

---

## Merged rows

Flows that two inventories both described are kept once: the 2026-11-18 sources' "become a partner"
(ID-33), public pricing (ID-04), enterprise SSO (ID-23), screen-sharing mode (ID-45), notification
preferences (ID-42), order refunds (MK-31), FX pay-in (MK-27), Request to Sell (MK-46), availability
editing (MK-48), session cancel and attendance (MK-52, MK-53) and the operator's dispute ruling
(MW-59).
