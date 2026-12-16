# Visualizers, budget, assets and open flags

The demos, the performance budget, the asset list and what still waits on the owner.

Part of [`LANDING.md`](../LANDING.md). Section numbers never change, so cite `LANDING.md §<n>`.

## 6. Visualizers (§2.3 re-verified)

Every demo is a pure simulation over typed fixtures (Zod-validated against the real
`@projective/types` shapes) with no network calls and no writes; money in integer minor units; the
fee schedule passed in from the server. Demo modules live **outside** `islands/` (e.g.
`features/landing/core/demos/`) because every file under an `islands/` folder is registered as an
island and evaluated by the server snapshot at boot (`vite.config.ts:43, 62-95`, at the repo root);
DemoHost is the only island and `import()`s the active one (#284 flag).

| id | name | status | where it appears | sim facts it must mirror | must not show | reduced-motion version |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| V1 | Work board | Shipped (board, work-start gate, Chain Reaction) | Hero theatre (passive, inert loop) · stage tab `board` (default) · `/features` Run the work | Lanes New · Ready · In Progress · Review · Completed (claimed + in_progress fold into In Progress; anything else in New). Funding tags Draft · Needs funding · Processing · Funded · In progress · In review · Released (shown as "Team paid", #283 (b)) · Failed · Refunded; `canStart` only when Funded. Lock = not personal ∧ target ∈ {claimed, in_progress, in_review} ∧ source ∉ that set ∧ claimed ∧ ¬canStart. Client drop of an unclaimed card → "A freelancer starts this task by claiming it." Freelancer drop = claim → hold from the client's live wallet; refusal leaves it Ready + Needs funding. Hold = exact price; fee = floor(amount × bp / 10000); payout pending 7 days. Chain Reaction on a non-final stage → same task, next stage, held from live balance (or Needs funding / Draft when off); final stage → Completed. Keyboard: Space · Arrows · Enter · Escape, `aria-live` moves and reasons | A "Needs payment" or "Done" column; "the next card" funded; a client starting an unclaimed card; a fee on top; instant withdrawal; presence dots; the demo's "Move to…" menu presented as the product's | Six labelled frames with Previous/Next; the hero theatre is a static poster |
| V2 | Payment protection | Shipped flow (#165, #187, #191, #194, #197, #198, #202); the demo is a simulation | Stage tab `payments` · `/features` Money | £5,000 in stages 150000 / 200000 / 150000. Hold: wallet −= stage exactly; tag Funded; only open/assigned/in_progress fundable. Release per escrow: fee floor, payout pending → Available after 7 days. Chain Reaction or Needs funding when short. Withdraw: Available only, min 1000 (£10), verified payout account. Fair Exit tiers 25/50/75 chosen by the client; share floor; fee on the share; refund immediate, fee-free; stage → Cancelled; an unclaimed prepaid escrow refunded whole | The client paying +5%; a fee on refunds or the unearned share; Fair Exit by elapsed time or by the freelancer; withdrawing before 7 days or spending pending money; instant payouts; refunds to the card; deadline bonuses; card fees passed through; an FX lock; a dispute button on project work | Frames |
| V3 | Timeline | Partial (zoom, lanes, links shipped; stage drag false) | `/features` Run the work only | px/day clamp [0.6, 2400], default 44, wheel ×1.12; tier ladder year/quarter → day/hour; stage start = fixed start ?? predecessor end + max(0, lag); one date → milestone; Overdue in warning tone; ticket due-date drag only on a project with deadline terms, client only | Dragging a stage bar; re-flow; a deadline bonus or "+10%"; a timeline on a Task; negative-delay overlaps | Static frames at three zoom tiers with Previous/Next |
| V4 | Booking | Shipped (slots across zones, reschedule rounds, add-to-calendar); sync ❌ | Stage tab `booking` · `/features` Run the work | ≤ 2 attendees incl. host → the other party confirms; > 2 → vote. Eligible = roster minus host; quorum floor(e/2)+1; ≥ 2 ballot slots, ≤ 12; deadline min(earliest slot − 12h, start − 12h) or all voted; no majority → lapsed; 12h lockout; slots absolute instants, days in the viewer's zone, provider zone named | Calendar sync or busy import; auto-created meeting links; the host voting; a majority among answerers only; moves inside 12h; a plurality winner | Frames |
| V5 | Team pay | Shipped (co_op stakes + vault); finder's fee / all-to-vault SQL-only | Stage tab `splits` · `/features` Money · static still in For freelancers | fee = floor(amount × bp / 10000) on the amount only; payout = amount + bonus − fee; finder first; vault = floor(rest × vault_bp / 10000); each active member floor(pool × bp / 10000), ordered bp desc then id; dust → vault; Σ = payout. Even split floor(10000/n) with the spare bp to the owner. Examples: 200000 → 190000; vault 19000; 57011 / 56994 / 56994 + dust 1 | Instant payout; a tax pot; a "Lead-heavy" template; all-to-vault described as lead-heavy; dust to the lead; a fee on the bonus; a fee on top; a template picker or Pro upgrade button; a vault-share control; an even split presented as the default | Frames |
| V6 | Team room | Partial (chat, attachments, masking; presence ❌) | `/features` Run the work | `maskPii` pass order email → payment link → `$handle` → phone (8+ chars); tokens `[email hidden]` / `[link hidden]` / `[handle hidden]` / `[phone hidden]`; only while the project is protected; 8,000-character cap | Presence or typing; a pre-send warning; masking edits; masking after the handover; embeds; AI detection | Frames |
| V7 | Files & sharing | Shipped ("virus-checked" ❌) | `/features` Trust | pending_upload → scanning (byte sniff) → uploaded / error; programs refused; share = one file or folder, link or public, expiry none/24h/7d/30d, limit 1–100,000, revoke terminal, every failure the same not-found | "Virus-checked"; editing through a link; a different "expired" page; quotas; Drive/Dropbox | Frames |
| V8 | Search as you type | Shipped | **Hero search** (live, read-only) · `/features` Find & hire row, with no poster (#302 (C)); the page's own live search is its final call to action (`#get-started`) | `SuggestQuerySchema` (q ≤ 80, scope); 200ms debounce, abort, sequence guard; caps (2 hits per type, 6 isolated, 5 terms, 4 handles, 6 trending); teams fold into `freelancers` | Invented results; a ⌘K hint | Typewriter off; static placeholder; suggestions still work without motion |
| V9 | Ways to work | Partial (Task / One-off / Pipeline creatable; sessions bookable) | `/features` Run the work; its line ("See how … each run") leans on its help article, with no visualizer (#302 FLAG (h)) | Type hints (`setup.ts:973-984`); lock triggers (One-off/Task at stage start, Pipeline at claim, Session at booking); rooms per type | A session as a client-created project; buying a one-off listing at checkout; a timeline on a Task | Frames |
| V10 | Your currency | **Held** (#281) | Nowhere | — | "Locked at funding"; live rates | n/a |
| V11 | Team builder | **Held** (#302 (B)): no team-builder demo built yet | Nowhere until its demo exists (then `/features` Find & hire) | Seat cap Team 4 / Pro Team 15 (owner counts); apply needs published + ≥ 2 members + verified shareholders; link `/explore?category=teams&skill=…&q=…` | Prices as quotes; > 4 free seats; the `members` facet (renders, never applied); automatic assembly; a one-member team applying | Frames |
| V12 | Fair Exit & no-shows | Partial (Fair Exit; disputes for sessions only) | `/features` Money (and V2's toggle) | Fair Exit as V2. Sessions: claim after start → audit: provider absent (15 min) on a tracked room → refund; both ≥ 80% → dismissed; else 48h response → under review → operator rules release / refund / split | An automatic split by time; a freelancer-started exit; project disputes; a Refund Offer; an Evidence Vault; automatic rulings after the 72h SLA; reputation strikes; a fee on the refund | Frames |
| V13 | Services & sessions | Partial (sessions and tickets payable; one-off listings refused; downloads ❌) | `/features` Find & hire | Session lines "Session booked · payment held" / block per sitting / cohort seat; add-to-calendar; product fee seller-deducted, pending 7 days | A download button; a buyer library; "Join call"; an 8–20% commission; calendar sync; buying a one-off service listing; the app's "escrow held" wording (never the word "escrow" in demo copy, #283) | Frames |
| V14 | Sell your best work | Not shipped | `/features` Coming soon (static) | None | A royalty %, a founding-partner payout, "Request to sell", a minted link, the word "Blueprint" | Static by design |
| V15 | Connected tools | Not shipped | `/features` Coming soon (static, no brand names) | None | Toggles that appear to connect | Static by design |
| V16 | Verification | Shipped | `/features` Trust | Identity states Not verified · In review · Verified · Needs another try · Expired; payout account Not set up · Pending · Ready · Needs attention · Unavailable; payout-ready = both; ≤ 5 sessions/24h; never regresses | Projective storing ID or bank details; a phone rung; client verification; instant approval | Frames |
| — | Tax pot | Not shipped | `/features` Coming soon (static) | None | Any skim | Static by design |

**Dev Context Switcher axes** (root `CLAUDE.md` §5; each lands with `DevOverrides` + `DEV_DEFAULTS`,
a `DevOption` list, a `DevContextPanel` control and `reflect()` set **and** delete in
`apps/web/features/devtools/`, seam `apps/web/utils/dev-seam.ts`):

- `landingBackground` — Auto · Static only · Force spotlight. Forces LandingBackground's path; the
  page reflects `data-lp-bg="spotlight|static"` and `data-lp-bg-reason` on `.lp-root` (§3.6). Built
  in L1; its WebGL value went with the constellation (#288).
- `landingMetrics` — Auto · All hidden · All shown. Forces the numbers section's threshold result so
  both the omitted section and every tile can be seen without real data. Built in L4's review (#301
  (I)): the `pj.dev.landing-metrics` cookie, honoured by `routes/(public)/index.tsx` in a
  development build only (`core/metrics-sim.ts`); the fee is never simulated and a failed read stays
  failed; the panel reloads `/` to apply it.

---

## 7. Performance budget

From the §2.0 addendum, verbatim numbers (mobile mid-tier):

- **LCP < 2.5s, INP < 200ms, CLS < 0.05.**
- **Initial JS ≤ 60 KB gzip**, excluding the lazily loaded WebGL/demo chunks.
- **WebGL starts only after first paint and on idle, only when visible, and never under reduced
  motion or Save-Data or with `deviceMemory < 4`.**
- **It pauses when offscreen or when the tab is hidden.**

#288 retired the landing's only WebGL (the constellation): no canvas loop runs on `/`, and the
spotlight (one coalesced custom-property write per frame) keeps the same pauses. The WebGL rules
above bind any future one.

Prompt-level budgets carried with it: the hero island ≤ 20 KB gzip (L2); each demo chunk ≤ 35 KB
gzip, only the active one loaded (L3); WebGL `devicePixelRatio` capped at 1.5 (L1, moot since #288);
`/features` initial JS ≤ the landing budget, demo chunks on "Try it" (L5).

**What the 60 KB counts (Decision #286 (A), ruled 2026-10-18: strip + defer + rescope).** The
addendum's 60 KB is **landing-owned** initial JS: every chunk a landing island reaches beyond the
app baseline — `LandingShell`'s header and the page's own islands (hero, theatre, background,
demos), whether or not the footer or a layout host shares the chunk. It fails over 60 KB. The **app
baseline** (the client entry and the `_app.tsx` islands, loaded by every page of the app) is tracked
apart and held to its **pin**, main's measured size, committed as
`features/landing/core/js-budget-baseline.json` (`{ bytes, measuredAt, mainSha }`) and re-pinned
after each main merge (Decision #289 (A), which replaces #286 (A) / #287 (A)(12)'s "the pin only
goes down"): **134,834 bytes** (134.8 KB), re-pinned 2026-12-16 at main `30759819`, the first pin
measured on Node.js (#768; before it 110,956 bytes at main `7be5b9f4`). The layout
hosts and the footer islands are reported as what each adds beyond those two groups, and the page
totals for a guest and for a signed-in visitor are reported and never fail. The hero island keeps
its ≤ 20 KB own weight, and every lazy chunk the landing owns (its source under `features/landing/`,
or loaded by `import()` from a landing-owned chunk) its ≤ 35 KB. Two hosts left the landing's
initial JS to get there: `/` and `/features` strip `?tkv=` on the server with a `303`
(`features/landing/core/strip-tkv.ts`; `ROUTING.md`) instead of mounting `TicketDeepLinkHost`, and a
signed-in visitor gets `LazyChatHost`, which loads `ChatPopoutHost` only once a floating chat is
open in the tab.

**Re-pinning the app baseline (Decision #289 (A), owner ruling 2026-10-19: "Re-pin on each main
merge").** Each run compares `git merge-base HEAD main` with the pin's `mainSha`:

- **Held** — they match (no main merge since the pin): one byte over the pin fails, so landing
  commits cannot grow the baseline. A smaller baseline may lower the pin at any time.
- **Main moved** — they differ (main was merged into the branch since): the baseline is reported
  against the pin as "main moved, re-pin" and never fails. Main's growth is main's.
- **Unresolved** — the checkout has neither `main` nor `origin/main`: held.

After every merge of main into the landing branch, in the merge commit or the one right after it,
run `npm run build && npm run budget:landing -- --repin` and commit `js-budget-baseline.json`.
`--repin` writes the measured baseline with the new merge base and the build's time. It refuses
(exit 1) to raise the pin while main has not been merged since (that growth is the branch's own),
and (exit 2) a working tree with uncommitted changes under `apps`, `packages`, `vite.config.ts`,
`tsconfig.json`, `package.json` or `package-lock.json` (re-pin a committed tree only: a lazy landing chunk can move bytes into
the shared baseline chunks, so uncommitted work would be pinned as main's; #298 (G)), a build older
than HEAD, the baseline's sources or any watched landing source, or a checkout without main.
`npm run budget:landing -- --help` prints the same procedure.

**The build id is measured as a constant (Decision #302 (E), FLAG for the owner).** The build writes the
commit checked out at build time into the client entry as a 40-hex string, and gzip of 40 random hex
characters varies by up to about 11 bytes from one commit to the next (9,671–9,682 over 200 random
ids on the L5 client entry), so a held pin with no headroom passed or failed on the commit's hash:
the L5 tree read 110,847 built at HEAD `48304ff2` and 110,841 with `19b9ea0a`'s id. The script now
gzips the client entry with that id replaced by one fixed stand-in (`BUILD_ID_STANDIN`,
`core/js-budget.ts`): `1d90ea0b`'s, the id the pin's own build carried — 110,845 is exactly the
client entry gzipped with it plus the other baseline chunks, unchanged since — so every reading is
measured as the pin was. Other chunk bytes are measured as built.

**L3 review, 2026-10-19 (#298 (G)).** The build that held the whole of L3 read the app baseline at
110,891 bytes, 49 over the pin with no main merge since: the lazy demos' `platformFeeFor` import
kept that function in the shared baseline chunk that carries `packages/types/finance/checkout.ts`.
The fee moved to the leaf `packages/types/finance/fee.ts` (`@projective/types/finance/fee`,
re-exported by `checkout.ts`), which the landing imports; the baseline is back at the pin (110.8 kB,
held) with no re-pin, landing-owned 24.9 / 60 kB, DemoHost 7.3 / 8 kB own weight, every lazy demo ≤
32.5 / 35 kB.

**L4, 2026-10-19 (#301 (J)).** The build that holds L4 and its review reads landing-owned 29.2 / 60
kB — 1.1 kB of it `@projective/ui`'s MoneyView island, now counted on `/`: its island module
default-exports the same function How it works and the demo posters render, the build registers an
island by that identity, and `island-graph.ts` follows the binding (`islandBindingsOf`), so the
page's declared islands match what it ships — PricingCalculator 2.5 / 6 kB own weight, RailScroll
1.3 / 4 kB, HeroSearch 19.3 / 20 kB, DemoHost 7.3 / 8 kB; the app baseline 110.8 kB held at the pin
(main `20c36095`, no main merge since); page totals 149.7 kB for everyone and 153.8 kB signed in,
reported. The figures How it works and the demo posters print still hydrate as MoneyView roots; a
non-island rendering for those static figures is a follow-up.

**L5, 2026-10-20 (#302 (E), (G)).** The build that holds L5 and its review reads, the client entry
measured with the build-id stand-in: the app baseline 110,845 / 110,845 bytes on `/` and
`/features`, held at the pin (main `20c36095`, no main merge since; 110,847 as built at HEAD
`48304ff2` — the hash, not the code). `/features`: landing-owned 24.2 / 60 kB; HeroSearch 19.3 / 20
kB own weight; FeatureDemoDialog 20.4 / 22 kB own weight — its closure beyond the client entry, of
which ~16 kB is the Dialog family the baseline already loads for OfflineBridge; it adds 4.1 kB
exclusive (its chunk 2.7 kB, and the demos' loader shared with `DemoHost`, 1.4 kB). No work order
sets that cap: 22 kB is L5's reading with headroom, flagged for the owner with an exclusive-weight
cap as the alternative (§9 row 43). Its lazy demos are the stage's own chunks, each loaded only for
the pressed row: Board 14.9, Payments 4.6, Booking 32.5, Team pay 8.5 / 35 kB. Page totals 144.7 kB
for everyone and 148.8 kB signed in, reported. `/` after the shared loader: landing-owned 29.7 / 60
kB, DemoHost 7.6 / 8 kB own weight, page totals 150.1 / 154.3 kB.

**L6, 2026-10-20 (#303).** The fix pass's build reads, with the build-id stand-in: the app baseline
110,956 / 110,956 bytes on `/` and `/features`, held at the pin (main `91948f22`, no main merge
since); `/` landing-owned 29.7 / 60 kB (HeroSearch 19.3 / 20, DemoHost 7.6 / 8, HeroTheatre 3.9 /
12, PricingCalculator 2.5 / 6, RailScroll 1.3 / 4, MoneyFlow 1.0 / 8 kB own weight), page totals
150.2 / 154.4 kB; `/features` landing-owned 24.2 / 60 kB, FeatureDemoDialog 20.4 / 22 kB own weight,
page totals 144.7 / 148.9 kB; every lazy chunk ≤ 32.5 / 35 kB. Within budget. **LCP fails on the
phone, and not on the landing's bytes** (#303 FLAG (a)): measured by the method below on
`npm run serve` (which compresses nothing), `/` reads 3,548 ms median (3,796 worst, n = 15) and
`/features` 2,812 ms (n = 5), FCP equal to LCP, waiting on 170 kB of HTML and 291 kB of CSS
identity-encoded; the same build behind gzip reads 1,944 ms and 1,860 ms. INP (p98 120 / 128 ms
median) and CLS (0.00002 / 0) pass. Desktop passes either way. The final re-run on a fresh build of
the fixed tree (§10) reads the same budget (`/` landing-owned 29,671 bytes, `/features` 24,196; the
baseline 110,956 at the pin) and, on the phone as served, `/` 3,496 ms median (3,912 worst, n = 5)
and `/features` 2,688 ms; behind gzip 1,864 ms and 1,760 ms. INP (112 / 120 ms) and CLS (0.00002
/ 0) pass.

**Compression in the app, 2026-12-11 (#735, PRD-A8).** #303 FLAG (a) is fixed: the owner ruled
"compress in the app", and `compression()` (`apps/web/utils/compression.ts`, the first middleware in
`apps/web/server.ts`; `SYSTEM_ARCHITECTURE.md` §Transport compression) gzips every page and every
built asset. Measured by the method below on a production build of main `462650a8` plus #735, served
by `deno serve -A --unstable-kv` of `_fresh/server.js` on a local port, five runs of each page with
the two codings alternated run by run: as served (gzip) the throttled phone reads `/` 4,648 ms
median (5,580 worst) and `/features` 3,280 ms (3,708 worst); the same build with the browser asking
for identity reads 5,376 and 4,004 ms. **Over the budget, and not a clean reading.** The host was
saturated for the whole run (CPU at 100% in every sample, 0.8 GB of RAM free, 37 `deno` and Chrome
processes from concurrent sessions), and the identity figures run about 1.5× L6's identity readings
of the same pages by the same method (3,496 and 2,688 ms), so the ×4 CPU throttle stacked on a
starved CPU. What compression changes is measured: `/`'s HTML finishes at 0.4–1.1 s instead of
3.7–5.1 s; the page's wire bytes fall from 2.04 MB to 1.02 MB (`/`) and from 1.23 MB to 0.42 MB
(`/features`); LCP equals FCP on every run (`/`: `h1.ex-hero__title`, `/features`: `h1.lp-display`),
so what is left after the HTML is render work under the throttle. `/` is no longer the page L6
measured: since #349 it is the Explore Home with the landing's head copy, 313.0 kB of HTML
identity-encoded against L6's 170 kB. The budget must be read again on a quiet host, or on the
hosted target once there is one, before LCP counts as passed.

| Metric | Method |
| :-- | :-- |
| Initial JS | `npm run build && npm run budget:landing` (`scripts/landing-budget.ts` over `features/landing/core/js-budget.ts` and `core/island-graph.ts`, unit-tested by `js-budget.test.ts` and `island-graph.test.ts`): it reads `apps/web/_fresh/client/.vite/manifest.json`, warns on a build older than the landing's sources, walks the client entry plus every island each landing page renders for a guest and for a signed-in visitor, gzips each chunk with `CompressionStream`, puts each initial chunk in a group by the mount of the islands that reach it (app baseline · landing-owned · layout host · footer), reports each island's added and exclusive weight, and exits 1 when a failing line is over: the landing-owned 60 kB, the app baseline's pin while held (#289 (A); after a main merge it is reported until `--repin`), an island's own-weight cap (the hero's 20 kB), a landing-owned lazy chunk's 35 kB. Dev-server sizes are meaningless (unbundled). **L1, 2026-10-18, before the ruling: OVER** — 171.8 kB guest / 394.4 kB signed in against an all-in 60 kB: client entry 23.0, the `_app` islands 86.7 (CurrencyBridge 44.7, OfflineBridge 20.6, DesignSystemRoot 14.2, WebVitalsBridge 3.0, ImageFallbackBridge 2.0, ExploreHistoryTracker 1.9, ServiceWorkerBridge 0.3), `TicketDeepLinkHost` 47.2 (46.6 exclusive), the landing's islands 11.7, the footer's 3.1, `ChatPopoutHost` 222.6 signed in (§9 row 29). **L2, 2026-10-18, as ruled: within budget** — app baseline 109.8 / 110 kB (0.2 kB of headroom); landing-owned 24.3 / 60 kB (HeroSearch 10.9, LandingBackground 7.9, LandingHeader 4.1, HeroTheatre 1.0, SchemaInjector 0.4); own weight HeroSearch 18.2 / 20 kB, HeroTheatre 3.4 / 12 kB; lazy, each ≤ 35: the hero's `ExploreService.ts` 31.7 and `search-history.ts` 0.7, `constellation-gl.ts` 4.5, `theatre-player.ts` 1.4, `CategorySheet.tsx` 1.0. Reported: `LazyChatHost` 4.1 signed in, the footer 3.4, page totals 137.5 guest / 141.6 signed in, and `ChatPopoutHost` 259.7 (+55 lazy behind it), fetched only once a chat is open. **#289 re-pin, 2026-10-19:** app baseline 110,842 bytes (110.8 kB) at main `dee9a336`, after main's live-fix merge (`968a8605`; the last reading before it was 111.2 kB); landing-owned 19.8 / 60 kB; HeroSearch 19.3 / 20 kB own weight; within budget. |
| LCP / INP / CLS | Playwright (`npm:playwright-core@1.56.1`, the `npm run test:e2e` harness) against `npm run start`, Chromium with CDP CPU throttling ×4 and a Slow-4G network profile, cold cache, five runs, median reported; `WebVitalsBridge` already reports CLS/LCP/INP to `/api/logs/vitals` and is read back |
| Background gate | The same harness with `prefers-reduced-motion`, `data-motion="reduced"`, a coarse pointer, Save-Data and `deviceMemory` 2: assert the spotlight never follows (`data-lp-bg="static"`); #288 retired the WebGL gates |
| Pause rules | Scroll the hero offscreen and toggle `document.visibilityState`; assert the rAF loop stops |

Security stays as is: CSP needs no change (`script-src 'self'`, no `unsafe-eval`; `img-src https:`
admits placehold.co; `font-src 'self' data:`; `connect-src` blocks fetching external textures, so
none are fetched).

---

## 8. Assets

No stock photography; every image has width/height or an `aspect-ratio`.

| Use | Source | Notes |
| :-- | :-- | :-- |
| How it works art (6) | none: the section is the sticky money-flow stage, real components over its fixture (§2.2 note 7, §4.3; #298 (B)) | The six placeholder illustrations are retired |
| Ways to work art (3) | none: three inline SVG schematics drawn in `WaysToWorkView` (`WayMark`: a job in milestones, tasks across stages, a booked slot), decorative (`aria-hidden`) — L4 replaced the placeholder art (#301 FLAG (g)) | 120×32, drawn in the page's line and ink tones |
| Demo posters (4, SSR) | Server-rendered stills of each demo's opening picture, drawn by the demo's own parts (`BoardPicture`, `PaymentsPoster`, `BookingPoster`, `TeamPayPoster`) | No files; `role="img"`, `inert`, named per §4.4 (#298) |
| Board fixture covers (if any) | `https://placehold.co/320x180?text=Homepage+design` · `Logo+v2` | Labelled, per L3 |
| `/features` chapter stills (3; L5 — the 13 tile posters went with the bento, #288) | Find & hire: the Booking demo's opening picture (`BookingPoster`); Run the work: the Work board's real kanban held still (`BoardPicture`); Money: the Payment protection demo's opening picture (`PaymentsPoster`) | Real components only (#302 (C) retired the two `placehold.co` stills, Find & hire's and Trust's); Trust prints its rows bare until a real capture of the verification flow exists (§9 row 37); Coming soon has no still |
| Demo fixture avatars | `/test_images/profile_2.webp`, `profile_3.jpg` … `profile_6.jpg` copied from the root `/test_images/` into `apps/web/static/test_images/` (same filenames; P0 does this) | Seeded profile URLs from the payload win when available |
| Fallback avatar | `DEFAULT_AVATAR_URL` `/avatars/profile.png` (already static, #714) | Suggestions; a rail card never prints it — with no cover and only the default avatar it shows the owner's initials, and a picture that fails to load gives way to them (L4, `RailScroll`) |
| Rail covers, owner avatars, suggestion thumbnails | Payload / suggest URLs (`publicObjectUrl`, seeded from `/test_images` by the seed pipeline) | Never a second hard-coded copy; a project (brief) card has no picture (projects carry no media) |
| Money-flow diagram, grain | Inline SVG / data-URI SVG authored in `features/landing` | No file assets |
| og:image | none yet | Owner follow-up (§9); no placehold.co in social cards |
| `platform/marketing/hero.webp` (`LandingPayload.heroImage`) | seeded | Unused by this direction; L1 may drop it from the payload |

---

## 9. Open flags and owner follow-ups

Each is also a FLAG in the decision row named; none is resolved silently.

| # | Item | Needs | Row |
| :-- | :-- | :-- | :-- |
| 3 | Board mock tokens: keep app tokens (matches the product, inherits #183 (e) 3.57:1) vs L3's `.lp-demo` bridge. **L3 kept the app tokens** (#298 (F)) and measured them: the in-app high-contrast channel widens them (`--text-secondary` 9.58:1 light HC, 12.52:1 dark HC on the viewport ground; §3.3 "viewport" rows), and Booking's status text moved to the audited `--lp-ok-*` / `--lp-refuse-*` inks. Still open: the ruling itself, and the app-wide defect that the OS channel alone never widens the app's tokens (`applyConfig` writes the normal scheme inline) | Owner ruling | #280 (c) |
| 4 | Fonts: system stacks today; a self-hosted OFL serif/sans | Owner approval if wanted | #280 (f) |
| 7 | "Flat 5%" vs admin-negotiated rates — "flat" is out of every page sentence until confirmed | Legal / owner confirmation | #281 (j) |
| 8 | Legal review of the payment-protection copy (§4.6, FAQ) and of P1's escrow terms before the terms link renders | Lawyer | #281 |
| 10 | Disputes on project work promised in `PRODUCT_MANAGEMENT.md` / PRODUCT_SPEC vs sessions-only code | Doc fix or build | #281 (e) |
| 11 | Deadline bonus promised in setup copy ("an extra 10%") and never paid | Product fix (out of landing scope) | #281 (g) |
| 12 | V10 currency view held until a live rate feed exists and the FX snapshot claim is fixed (L5: catalogued as held in `core/features-catalogue.ts`, never printed) | Owner | #281 (c) |
| 13 | One-off service listings cannot be paid at checkout; the "single job" tile now posts a job (`/projects?create=1`) instead of browsing them | Owner may revert to browse once one-off checkout ships | #281 (q) |
| 15 | SoftwareApplication `offers {price:"0"}` — **removed in L1** with the old `landingJsonLd`; it returns only if the owner confirms "free to join" as a claim | Owner | #281, #286 |
| 16 | og:image for `/` and `/features` (no placeholder in social cards) | Asset | #284 |
| 17 | Hero animation cap: typewriter and board loop alternate on one timeline, with a visible "Pause the example" toggle from `--bp-md` and a 5-second typewriter cap below it (WCAG 2.2.2) | Owner OK | #284 (a) |
| 18 | V1 twice (hero theatre + default stage tab) — kept: passive vs hands-on | Owner may veto (default the stage to `payments`) | #284 (b) |
| 19 | Theme control in the pill (and the menu sheet), not in L1's pill spec | Owner OK | #284 (c) |
| 20 | The hero picker's "Businesses" option vs `SEARCH_SCOPES` (People & businesses, Articles) site-wide; "Products" is left out until W2 ships | Owner: follow L2 (as specced) or `SEARCH_SCOPES` | #284 (d) |
| 23 | Founder / about data, testimonials, customer logos: none on the landing until real (P4 owns the manifesto) | Owner supplies real data later | #281 |
| 24 | `.lp-portal` widens the owner's "scoped to `.lp-root`" for panels the overlay layer moves to `<body>` | Owner may veto | #280 (g) |
| 25 | "Open app" replaces "Get started" as well as "Sign in" for a signed-in visitor | Owner may veto | #284 (n) |
| 26 | The theatre is a static poster below `--bp-md` (the V1 loop plays from `--bp-md` only) | Owner may veto | #284 (o) |
| 27 | A direct INSERT of a ticket already in a work state skips the work-start gate (AFTER UPDATE only); needs a BEFORE INSERT guard | Product fix (out of landing scope) | #281 (w) |
| 30 | **L2 board model vs the product (FLAGS #287 (B), (C)).** (B) §5 K2 and the V1 frame-1 draft say a described, priced, unbought ticket's tag reads Draft; the product's card reads Needs funding (`fundingTagState`), and the board model's own header count already counted it. The model now tags it the product's way. (C) §4.1 drew "Homepage design (Funded)" in In Progress; the product's card shows no tag in a work lane and #283 (B) keeps the tags verbatim ("In progress"). The model now leaves the work lanes untagged, as the card does. Either can be reversed by the owner before L3 builds V1 on the model. **RULED #298 (A)** (amending #288 (G)): the tag is `fundingTagState`'s from the start — #288 (G)'s "Draft, then Needs funding after a refused start" parenthetical is withdrawn; §4.4 frame 1, K2, K3, §5.1 and the §2.1 reduced-motion frame follow. Owner to confirm | Ruled by #298 (A); owner to confirm | #287 (B), (C) |
| 31 | **The amber family in the first viewport (§2.8).** The overhaul's acceptance list said "no amber anywhere in the first viewport"; the board's Needs funding tag (the product's `--warning` lifecycle status, about `rgb(149 99 9)` in light) sits in the first viewport from 768 to 1600. It is kept as the product draws it (#288 (G), §B.11.3) — no `--lp-amber` renders — until the owner rules whether lifecycle statuses are exempt from that line | Owner ruling | #288 (G) |
| 33 | **Payment protection terms link: two gates (#301 (B)).** §4.6 renders "Read the payment protection terms" once P1 lands; row 8 above holds it until a lawyer has reviewed P1's escrow terms. P1 has landed and both versions are drafts (`reviewedAt: null`), so L4's review follows the stricter gate (the link renders once the version in effect has a `reviewedAt`) | Owner ruling | #301 (B) |
| 34 | **"Popular services" vs the data contract (#301 (C)).** §4.5 / U4 title the first rail "Popular services"; its data is `home.recommended.services`, ranked by the quality score (review volume damped, capacity-capped sellers lowered, Discovery Boost for new talent), whose contract says the surface must not imply otherwise. The rail reads "Services" until the owner picks: keep "Services", use Explore's "Recommended services", or fill a popularity-worded rail from `home.trending` only when `kind === "trending"` | Owner ruling | #301 (C) |
| 35 | **A converted protected total on `/about` (#301 (A)).** `totalValueProtected.converted` now marks a multi-currency total; the landing hides it, `/about` still prints it without disclosure (#277 flag (c)) | Owner ruling for `/about` | #277 (c) · #301 (A) |
| 36 | **L4 copy and spec departures awaiting a ruling (#301 FLAGS (e)–(k)).** The no-fee FAQ question "Who pays the fee?"; "At least" for the protected total where #277 (i) suggested "over"; the median rounded up where `/about` rounds to the nearest hour; inline SVG schematics in place of §8's placeholder art; the rails in the marketplace's recommended order with paid placements left out; the `final` background variant and the live header links; For freelancers and teams leading with its figure and a four-up grid where the §2.3 frame draws the points beside the figure; and (k) the build's smaller departures — the rails' price line by Explore's starting-price rule in the listing's own currency where §4.5 / U4 drew "from £###", text-only project cards, initials where a card has no picture, the numbers' labels in the body register with the footnote "Approved and paid out.", the "Pricing" section header, the calculator's "Try:" label and stepper names, a price over £10,000,000 read as invalid, the calculator's own text field in place of `@projective/ui`'s NumberInput, and the hero's grain faded at its foot | Owner ruling | #301 |
| 37 | **`/features` stills (L5; #302 (C)).** Every still is a real component: Find & hire the Booking demo's opening picture (beside "Services & sessions"), Run the work the board, Money the payments picture. Trust prints its rows bare until a real capture of the verification flow exists; the two `placehold.co` stills are retired (a grey slab in a product window read as a wireframe mock, brief Part 1 #5). §6's "`/features` poster linking to the hero" for V8 is not built: the Search row has no poster and no control, the page's own live search being its final call to action | A real capture of the verification flow; owner: a V8 poster or link, or none | §8 · #302 (C) |
| 38 | **`/features` rows with no help article yet (L5).** Search as you type, Timeline, Booking and Files & sharing have no "Learn more": the help centre has no article on them, and a row never links a guessed slug or the hub in its place | Help articles (P2 content) | §4.12 |
| 39 | **V11 Team builder held (#302 (B)).** Its claim W1 is "Shipped (demo)" and §6 "Shipped as a demo", but no team-builder demo exists, so the row described something a visitor could do nowhere, and its "Learn more" (the hiring article) never mentions building a team. It is catalogued as held like V10 and never printed; its line returns with its demo. Also flagged (h): V9's line "See how a task, a job, ongoing work and a session each run." is a visualizer's caption with no visualizer — its "Learn more" (Task, One-off or Pipeline) shows three of the four. L6 (#303): still open; L4's sentence column now carries the as-built line | Owner: build the V11 demo or keep it held; V9's wording or a V9 visualizer | #302 (B), (h) |
| 40 | **"Try it"'s name (#302 (A)).** §4.12 bound `aria-label` "Try {title}", which does not contain the visible "Try it" (WCAG 2.5.3 Label in Name — the rule #298 (D) applied to "Start again"). The name is now the visible words, then the title visually hidden: "Try it: Work board" | Owner confirms the amendment | #302 (A) |
| 42 | **The phone dialog is a bottom sheet sized to the demo (#302 (D)).** §2.5 frame 8 and §2.6 note 8 draw a full-height sheet at 375; the build sizes the sheet to the demo's 3 / 4 window, up to the screen's height (about 106px of scrim above it at 812px), so nothing sits empty under the demo | Owner: keep, or a full-height sheet | #302 (D) |
| 43 | **The budget's measurement and the dialog's cap (#302 (E), (G)).** The app baseline is measured with the client entry's embedded build id replaced by a fixed stand-in (§7): without it the held pin passed or failed on the commit's hash (the L5 tree read 110,847 at `48304ff2`, 2 over). FeatureDemoDialog's own-weight cap is 22 kB, set by L5 over its 19.4 kB reading (no work order sets one; 16 kB of it is the Dialog family the baseline already loads) | Owner: confirm the stand-in (or a byte tolerance); the cap, or an exclusive-weight cap | #289 (A) · #302 (E), (G) |
| 44 | **The dialog's description (#302 (F)).** The app's `Dialog` describes itself by its whole body, which here holds the demo's every control (about 500 characters read on opening); the island points `aria-describedby` at its intro instead. A `describedBy` prop on `@projective/ui`'s `Dialog` is the cleaner fix, but `Dialog` ships in the held app baseline, so it waits for main | A `Dialog` `describedBy` prop on main, then the island uses it | #302 (F) |
| 48 | **The footer and the claims gate (#303 FLAG (d)).** #289 (B) fixed the footer's words site-wide; the §5 gate holds every sentence on `/` and `/features`. The landing pages pass `claimsGate` (§5.2), so they print plain legal names, "Ready-made teams" and no unsubscribe promise, and with `products={false}` no "Sell your products". Every other page keeps #289 (B)'s words: "IP Transfer Deed", "Escrow Terms", "Trending teams" over a directory nothing orders by trend, and "Unsubscribe any time." with no unsubscribe path | Owner: keep the §5.2 rows, rule `PublicFooter` outside the gate, or give every page the gate's words | #289 (B) · #303 (d) |

Closed rows (done or ruled, removed from the table): 1, 2, 5, 6, 9, 14, 21, 22, 28, 29, 32, 41, 45, 46, 47.
