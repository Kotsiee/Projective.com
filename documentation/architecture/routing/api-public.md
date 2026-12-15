# API routes: public and community

Help, newsletter, feedback, public metrics and reviews.

Part of [`ROUTING.md`](../ROUTING.md). Section names never change, so cite `ROUTING.md §<section>`.

## Help centre API (P2)

Thin routes over the editorial and community help services; both are guest-reachable and answer the
flat `serviceResponse` envelope. The page itself is the `[...path]` row above.

| Route | Methods | Behaviour |
| :-- | :-- | :-- |
| `/api/help/search` | `GET` `?q=` | `HelpCentreSearchQuerySchema` (trimmed, ≤ 120 characters, empty allowed) → `HelpBackendService.search` → `{ query, results: [{ slug, title, category, categoryTitle, href, snippet, highlights: { title, snippet } }] }` (≤ 20, best first; highlights are `[start, end)` runs). The in-memory index is built from the `editorial.help_*` rows (or the content source with `EDITORIAL_BACKEND_LIVE` off) and cached 5 minutes. `cache-control: public, max-age=60`. 503 when the help tables cannot be read. |
| `/api/help/feedback` | `POST` `{ slug, helpful, comment? }` · or the form `slug, helpful=yes\|no, comment, back` | `HelpFeedbackInputSchema` (a comment only with `helpful: false`, ≤ 280) → `HelpFeedbackBackendService.submit` → `community.submit_help_feedback` as the caller (their JWT when signed in, anon otherwise). JSON: `{ slug, helpful }` · 422 · 404 (an article nobody can read) · 429 (per process: 10 per signed-in voter per 10 minutes, 20 per guest address a minute; or the writer's `PH429`; `Retry-After` set) · 503. A form post answers **303** to `back` — only ever a `/help` path — with `?helpful=thanks\|error#was-this-helpful`. |

## Newsletter API (PRD-E11, Decision #480)

Thin routes over `NewsletterBackendService`. The two `GET`s write nothing (a mail scanner opens
every link): they `303` to the matching page with the same query. Every answer on the link's path is
`noindex`, `no-store` and `no-referrer`.

| Route | Methods | Behaviour |
| :-- | :-- | :-- |
| `/api/newsletter/subscribe` | `POST` `{ email, source?, topic?, captchaToken? }` | `NewsletterSubscribeSchema` → the Turnstile check (action `newsletter`; 400 `CAPTCHA_REFUSAL`, 503 when the check cannot run) → `community.subscribe_newsletter` → the confirmation mail when due, after the write commits. One answer for every accepted address, `{ email, topic }` and one message, whatever it held or was mailed (no enumeration) · 422 · 429 (5 per address in 10 minutes, `Retry-After`) · 503. |
| `/api/newsletter/confirm` | `GET` | Writes nothing: `303` to `/newsletter/confirm` with the same query. |
| `/api/newsletter/confirm` | `POST` form `token` · or JSON `{ token }` | The confirm page's press: origin-guarded (a form body allowed), throttled per client (10 in 10 minutes) → `community.confirm_newsletter`. A form post **303**s back to the page (`&notice=throttled` when throttled). JSON: 200 (confirmed or already) · 410 expired · 409 unsubscribed · 404 · 429 · 503. |
| `/api/newsletter/unsubscribe` | `GET` | Writes nothing: `303` to `/newsletter/unsubscribe` with the same query. |
| `/api/newsletter/unsubscribe` | `POST` `?token=` + `List-Unsubscribe=One-Click` | RFC 8058 one-click, from a mail provider's servers: **no Origin check** (`utils/csrf.ts` `ONE_CLICK_ROUTES`; a form body or none only, else 415), the token is the credential → `community.unsubscribe_newsletter(…, 'one_click')` → 200 `text/plain` · 404. |
| `/api/newsletter/unsubscribe` | `POST` form `token` | The unsubscribe page's button → `unsubscribe_newsletter(…, 'link')` → **303** back to the page. Idempotent; nothing is deleted. |
| `/api/newsletter/cron/sync` | `POST` (`?limit=`, 1–200, default 50) | The scheduler's door to `NewsletterProviderSync.run` (job `newsletter-provider-sync`, every 5 minutes; CD1 step 5, Decision #480 Q1 A): pushes each send-eligible address and its topics to the Resend segment and deletes the contact of each address that left (`community.newsletter_sync_batch` → `record_newsletter_sync`). Bearer `COMMS_DISPATCH_SECRET` (≥ 32 chars, constant-time), the dispatcher's own; anything else **404**. Answers counts only, never an address; does nothing while `newsletter.provider_sync` is off. The provider's own contact events come back on `POST /api/comms/webhooks/resend`, not here. |

## Feedback board (Decision #272)

`/feedback` (`routes/(public)/feedback.tsx` → `features/feedback/routes/FeedbackPage.tsx`) is the
board's own page — public, indexable, and the canonical address of every idea's section of it. The
same board opens over ANY public, profile or dashboard page as a drawer, owned by ONE host,
`features/feedback/islands/FeedbackHost.island.tsx`, mounted in the `(public)`, `[handle]` and
`(dashboard)` layouts (the drawer's code is imported the first time it is asked for).
`features/feedback/core/feedback-url.ts` is the contract:

- **`?feedback=open`** on any page but `/feedback` opens the drawer; the URL is the source of truth
  (arriving with it opens it). Opening from the account menu's **Feedback & roadmap**, the footer's
  Feedback entry (Decision #279) or the `g` `f` shortcut PUSHES an entry, so Back closes the
  drawer; moving inside it and closing it (`replaceState`) never add one. On `/feedback` the
  parameter is dropped — the page is the board.
- **`idea=<fbk-slug>`** opens one idea (in either mode); **`compose=1`** opens the suggestion form.
- **`status=under_review|planned|in_progress|shipped`** and **`sort=top|new`** filter the board. On
  `/feedback` they are written back as the reader changes tabs; in the drawer they are read on
  arrival and never written, because a host page owns those names (`/projects?status=`, Explore, the
  wallet). The drawer's own parameters are removed on close and every other parameter is kept
  byte for byte.
- Every entry is stamped `fClientNav: false` and the page's own entry is re-stamped before a push
  (the `?tkv=` recipe, Decision #95). An idea under review answers `/feedback?idea=…` with a "not on the
  board" notice and a way back to anyone but its author and operators.
- On `/feedback` only a move OFF the board pushes (board → idea); an idea opened from another idea
  or from the suggestion dialog replaces the entry it is on, so Back — and **All ideas**, which steps
  back over the one pushed entry — always returns to the board.
- Every view's canonical is `/feedback` (`noindex` on an idea under review, a refused idea and a
  board that could not be read); the JSON-LD `ItemList` names each public idea by its row's anchor,
  `/feedback#<fbk-slug>` (Decision #272 (H)).

| Path | Method / body | Delegates to |
| :-- | :-- | :-- |
| `/api/feedback/ideas` | `GET` `?status=&sort=&q=&limit=` | `FeedbackBackendService.board` — the board as the reader may see it (RLS: the public states; the reader's own ideas under review; everything for an operator) with every tab's count (`community.feedback_status_counts`); `q` is the composer's title search. `private, no-store`. |
| `/api/feedback/ideas` | `POST` `{ title, category, impact, body? }` | `.submit` → `community.submit_feedback_idea` — 201 with the idea (Under review); 401 guest; 422 field errors (a contact detail in any field is refused here, Decision #147); 429 + `Retry-After` past five a day. |
| `/api/feedback/ideas/[id]` | `GET` | `.idea` — the idea (by `fbk-` slug), its status history and up to three related ideas. 404 for a non-slug, and for an idea the reader may not see. |
| `/api/feedback/ideas/[id]/vote` | `POST` · `DELETE` | `.vote` → `community.vote_feedback_idea` / `unvote_feedback_idea` — idempotent `{ voted, voteCount }`; 401 guest; 404 unseen; 409 voting closed (Shipped); 429 past 120 an hour. |
| `/api/feedback/ideas/[id]/status` | `POST` `{ status?, note?, response? }` | `.moderate` → `community.moderate_feedback_idea` (the status move, then the response, in one transaction) — operators only (403 otherwise; there is no operator UI yet, #272 flag (a)); 409 for an illegal move. A move notifies the author and every voter. |

Live behind `COMMUNITY_BACKEND_LIVE`; with it off every route answers from the per-process fixture
store (the seed's sixteen ideas), which mirrors each door's rules.

## Public metrics API (Decision #277)

| Route | Method | Behaviour |
| :-- | :-- | :-- |
| `/api/public/metrics` | `GET` · `HEAD` · `OPTIONS` | The public site's live figures — `PublicMetricsService.get()` in the flat `{ ok, …PublicMetrics }` envelope (`@projective/types/marketing`): `asOf`, `minN`, `platformFeeBp`, `totalValueProtected` (`{ amountMinor, currency, converted }` — `converted` is `true` when several currencies were summed at reference rates, and the landing then hides it; Decision #301 (A)), `stagesDelivered`, `medianFundingToApprovalHours`; a `null` figure is below the threshold and its tile is hidden. `testMoney: true` marks a server that counts no money at all (no live Stripe key, Decision #733): every counted figure is `null` and `/about` says why. No parameters, no session. `defineReadRoute` with the `public-metadata` cache policy and a strong `ETag`; a failure (503 / 502) is `no-store`. `/about` reads the same service server-side and never fetches this from the browser. |

## Reviews API (Decision #487)

Thin routes over `ReviewsBackendService` (`@server/services/reviews/`) and the doors in `00001670`;
every body is a `@projective/types/reviews` schema, every refusal the database's own sentence with the
status its SQLSTATE maps to (PT404 → 404, PT403 / PM403 / 42501 → 403, PT409 → 409, PT410 → 410,
PT422 / 22023 → 422, PT501 → 501, PT428 → 428).

| Route | Methods & body | What it does |
| :-- | :-- | :-- |
| `/api/reviews` | `POST` `SubmitReviewInputSchema` | Signed in (401), age gate (403), Zod (422) → `.submit` → `reviews.submit_review` — the caller's review of a target on an anchor they completed; 201 with its id. |
| `/api/reviews/[id]` | `PATCH` `EditReviewInputSchema` | Signed in, age gate, Zod → `.edit` → `reviews.edit_review` — the author's edit while the window is open and before the reply. A path that is not a uuid is 404. |
| `/api/reviews/[id]/withdraw` | `POST` | Signed in → `.withdraw` → `reviews.withdraw_review` — the author withdraws it (kept, hidden). |
| `/api/reviews/[id]/reply` | `POST` · `PATCH` `ReviewReplyInputSchema` | Signed in, Zod → `.reply` / `.editReply` → `reviews.reply_to_review` / `reviews.edit_reply` — the reviewed side's one reply, editable for 7 days. |
| `/api/reviews/client-trust` | `GET ?project=prj-…` · `POST` `ClientTrustQuerySchema` | Signed in (401), Zod (422) → `.clientTrustWarning` / `.acknowledgeClientTrust` → `reviews.get_client_trust_warning` / `reviews.acknowledge_client_trust` — whether the project's client is warned (Client Trust Score below 3.00 from 3 reviews) and the caller's Informed Consent, logged once per project (Decision #486 (C)). The proposal, invite-link and hire doors answer 428 (`errors.<field> = "client_trust_consent"`) until it is logged. |

The reads are server-side, never an API: the Overview reads `reviews.get_reviewables`, and `/view/:slug`,
`/:handle/view/:id` and `/:handle/reviews` join `reviews.get_review_actions` onto their review lists per
request (the page itself is the shared anonymous read), so Reply, Edit reply and Edit review render only
for whoever may use them. Each review also carries **Report** for a signed-in viewer who did not write it (`canReport`, from
`get_review_actions`' `can_withdraw`; T&S R2, #635). An operator's `reviews.hide_review` has no route
yet: the report desk resolves a reported review without hiding it (#635 (b)).

`/view/:slug` and `/:handle/view/:id` join the item's Report entry per request the same way
(`reportTargetFor` → `ReportsBackendService.viewTarget`): the item's row is read by its slug under the
viewer's own JWT (a `svc-` blueprint, a `prd-` product's listing, a `prj-` project), and only its
subject comes back, never for the viewer's own item. No URL or query state.
