# Landing — `/` and `/features` (L0 spec)

> **Status: L0 DELIVERED, 2026-10-17. L1 DELIVERED, 2026-10-17, review applied 2026-10-18 (§0 "L1
> delivered"). L2 DELIVERED, 2026-10-18, review applied 2026-10-18 (§0 "L2 delivered"). L3
> DELIVERED, 2026-10-19 (Decision #298). L4 DELIVERED, 2026-10-19, review applied 2026-10-19 (§0 "L4
> delivered", Decision #301). L5 DELIVERED, 2026-10-20 (§0 "L5 delivered"; `/features` is the
> editorial chapter index #288 asks for, not the work order's bento). L6 DELIVERED, 2026-10-20 (§10,
> the launch gate: NOT CLEARED, blocked on #303 FLAGS (a)–(c) and the legal review).** This is the
> landing track's spec: the direction the product owner chose, the wireframes, the `--lp-*` token
> sheet, the copy deck, the **claims table** (the honesty gate L6 walks), the visualizer list, the
> performance budget and the asset list. Business rules are not restated here; each claim links to
> the code or decision that proves it, and [`PRODUCT_SPEC.md`](../business/PRODUCT_SPEC.md) stays
> the source of truth for what the product does.

> **SUPERSEDED IN PART — Decision #349 (2026-10-31, owner brief).** `/` is no longer a landing page:
> a guest is served the **Explore Home** there (the `/explore` controller, in the guest shell) and a
> signed-in visitor is sent to `/explore` with a `303`. `/features` is the one landing page left in
> `LandingShell`. What became of `/`'s sections: the **demo stage** (§4.4, `?demo=` now on
> `/features`), **Payment protection** (§4.6, its anchor renamed `#protection`, since the Money
> chapter's row already owns `#payment-protection`), **Pricing** (§4.9) and **Common questions**
> (§4.10, its FAQPage now in `/features`' graph) follow the chapter index on `/features`, before the
> final call to action. **Retired:** the hero and its theatre (§2.8, §4.1 — the hero search survives
> only as the final call to action's), Why it's different (§4.2), How it works / the money flow
> (§4.3), Ways to work and its rails (§4.5), The numbers so far (§4.7, and the Dev Context Switcher's
> `landingMetrics` axis), For freelancers and teams (§4.8), and the B7 grid background with its
> spotlight (§3.6, `lp-background.css`, the `landingBackground` axis) — no surface draws a grid. The
> §2.1–§2.4 wireframes and the §7 budget rows for `/` are history; read them as such.

---

## 0. Status & links

| Item            | Where                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| :-------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Work order      | `PUBLIC_ROUTES_BUILD_PROMPTS.md` §0.1 (decisions g–k), §2 (the landing reference pack), L0–L6: all landed, file retired, read at `f2e25929` ([`build-prompts.md`](../reference/build-prompts.md) §4)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Decisions       | [#280](../reference/decisions/decisions-122-126.md) exemption (g) · #281 claims (h) · #282 shortcut (i) · #283 vocabulary (j) · #284 direction · #285 L1 build rulings · #286 L1 review rulings and the initial-JS budget ruling · #287 L2 build and review rulings (FLAGS (B), (C) for the owner) — index in [`decisions/README.md`](../reference/decisions/README.md). #288 is the owner's landing visual brief (the hero overhaul, §2.8); #298 the L3 review rulings; #301 the L4 review rulings (FLAGS (a)–(k) for the owner); #302 the L5 review rulings (FLAGS (a)–(h) for the owner); #303 the L6 launch-gate fix pass (FLAGS (a)–(f) for the owner). |
| Owner answers   | L0 STEP 0, all eight questions answered 2026-10-17 (§1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Off-system note | [`DESIGN_SYSTEM.md`](../design-system/DESIGN_SYSTEM.md) Part E "Off-system surfaces" · [`PRODUCT_SPEC.md`](../business/PRODUCT_SPEC.md) §Visual Identity                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| L1 delivered    | 2026-10-17 — the shell, the scoped theme and the background; listed below the table                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| L2 delivered    | 2026-10-18 — the hero search, chips, calls to action and theatre; listed below the table                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Hero overhaul   | 2026-10-19 — the Precision hero won #288 (D)'s comparison of three variants and is the hero (§2.8)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| L4 delivered    | 2026-10-19 — Why it's different, Ways to work and the rails, Payment protection, the numbers, For freelancers and teams, Pricing and its calculator, the questions and the final call to action; listed below the table; the review fixes and their FLAGS are Decision #301 (§7 has the budget reading)                                                                                                                                                                                                                                                                                                                                                      |
| L5 delivered    | 2026-10-20 — `/features`, the editorial chapter index (#288 supersedes the work order's bento), its "Try it" dialog over L3's demos, and the integration links (header, demo stage, footer, sitemap, `/about`); listed below the table; the review fixes and their FLAGS are Decision #302 (§7 has the budget reading)                                                                                                                                                                                                                                                                                                                                       |
| L6 delivered    | 2026-10-20 — the launch gate (§10): the audit of the production build, the #303 fix pass, and the final re-run on a fresh build of the fixed tree. Verdict NOT CLEARED: blocked on #303 FLAGS (a) transport compression and (b) head placement (both app-wide and pre-existing, with patches ready), (c) Y4, and the lawyer's review (§9 row 8). Re-gated 2026-12-11 (#735, PRD-A8): (a) and (b) are fixed, compression in the app and the head placement, and (c) Y4 is closed by #733 (PRD-A9); §7's phone LCP, re-run on a saturated host, still reads over the budget and must be measured again on a quiet one (§7; §10, after the verdict); still not cleared on that reading and the lawyer's review |
| Search retired  | 2026-11-01 — Decision #358: `/features`' final call to action mounts the shared hero `SearchBar` (the bar of `/`, `/explore` and `/explore?q=`). The `HeroSearch` island, `HeroSearchForm`, `CategorySheet`, `lp-search.css`, the hero motion timeline (`hero-motion.ts`) and `ExploreBackendService.landingHero` are deleted, so §4.1's search, typewriter and "Try:" chips and §2.7's turn-taking describe nothing that ships. `hero-search.ts` keeps only the viewer facts and `heroCtas`. |
| Next prompt     | None left in the track. Launch waits on the lawyer (§9 row 8) and §7's phone LCP measured on a quiet host against the 2.5 s budget; #303 (a) and (b) are fixed by #735 (2026-12-11), and (c), Y4, is closed by #733 (PRD-A9). Before launch the shared database must still take the regenerated help seed (`00005071`)                                                                                                                                                                                                                                                                                                                                       |

**L1 delivered (2026-10-17).**

- **Shell.** `/` and `/features` render in `LandingShell` for guests and signed-in visitors
  (`routes/(public)/_layout.tsx` `LANDING_PATHS`; `ROUTING.md`): the `.lp-root` canvas, the skip
  link to `#main-content`, the `LandingHeader` pill and its menu sheet, and `PublicFooter` outside
  `.lp-root`. Without JavaScript every header link works and the pill wears its glass; below
  `--bp-md` the menu button renders once hydrated (until then "Get started" stays in the pill; since
  the 2026-10-19 review the server renders it and `@media (scripting: enabled)` shows it from the
  first paint, §2.8), and from `--bp-lg` the pill sheds its glass at the top only over measured
  quiet zones, which include its own band (#286 (B)).
- **Theme.** `lp-theme.css` carries every §3 token (light, dark, both high-contrast channels,
  dyslexic, both reduced-motion channels); `lp-shell.css` the pill, buttons, sheet, hero skeleton
  and the §3.4 registers.
- **Hero.** `#hero` renders the §4.1 option 1 eyebrow, h1 and subline over `LandingBackground`; L2
  adds the search, the chips, the calls to action and the theatre ("L2 delivered" below). The #288
  overhaul keeps the h1 and subline and drops the eyebrow (§2.8).
- **Background.** `LandingBackground` paints the static B7 grid, B10 grain and SVG constellation on
  the server and upgrades to the B1 WebGL2 constellation only behind the §3.6 gate; it reflects
  `data-lp-bg`, `data-lp-bg-reason` and `data-lp-bg-paused` on `.lp-root`. The canvas starts from,
  and settles back onto, the SVG's own picture (one 64-node reference layout, its two resting
  teams). **Retired by #288:** the constellation, WebGL2 and SVG alike, is deleted; the background
  is the B7 spotlight grid and B10 grain on a solid canvas (§2.8, §3.6).
- **Head.** The §4.0 title, meta description and Open Graph copy; Organization + WebSite
  (SearchAction) JSON-LD. The old landing's `LANDING_META` and `landingJsonLd` are deleted from
  `seo.ts`, with their SoftwareApplication offer and FAQ answers (§9 row 15).
- **Gates.** `core/lp-leak.test.ts` gates the namespace (the #285 (B) allowlist, held to the seven
  footer files); `core/lp-theme.contrast.test.ts` recomputes §3.3 from `lp-theme.css` and fails a
  cell below its floor or a published cell that drifts. The old marketing landing is deleted, with
  the leftovers it alone used (`freelancerFloor`, the `data-magnetic` hooks).
- **Held.** The pill lists only Explore until `#how-it-works`, `#pricing` (L4) and `/features` (L5)
  exist. With L2's hero search in place Explore shows from `--bp-lg` (§2.2 note 1), and while it is
  the only link the pill's nav is not drawn below `--bp-lg`, so no empty "Main" landmark shows
  (#287). The FAQPage JSON-LD joins with the FAQ (L4).
- **Budget — RULED 2026-10-18: strip + defer + rescope (§7, §9 row 29, #286 (A)).** L1 measured `/`
  at 171.8 kB gzip initial JS for a guest and 394.4 kB signed in against an all-in 60 kB. `/` and
  `/features` now strip `?tkv=` with a server 303 instead of mounting `TicketDeepLinkHost`, a
  signed-in visitor's `ChatPopoutHost` loads only once a chat is open (`LazyChatHost`), and the 60
  kB counts landing-owned JS while the app baseline is held at its measured size (109,799 bytes,
  pinned by #287). With L2's hero the budget script reports landing-owned 25.2 kB, the baseline at
  its 109.8 kB cap, the hero search's own weight 19.1 kB of 20, and page totals of 138.5 kB guest /
  142.5 kB signed in.

**L2 delivered (2026-10-18; review applied the same day, Decision #287).**

- **Search.** `HeroSearch` over `HeroSearchForm`: a real `GET /explore` form (`q`, a native
  `category` select named "Search in" over the five categories), the input an ARIA combobox on
  Explore's headless `createSuggestController` (200ms debounce, abort, sequence guard) grouped
  People & teams · Services · Projects, recent searches (each with a named remove button; Delete, or
  Backspace on an empty field), Trending, "Search Explore for “q”" and the no-match row; the active
  row kept in sight; forced-colours selection. Enter and the submit land on
  `explorePath(category, q)`, and do so even when the history chunk fails. `/` focuses the field;
  `aria-keyshortcuts` and the "/ to search" hint appear once the key is bound, the hint only from
  `--bp-md` with a fine pointer (#289 (C)). Below `--bp-md` an icon button the select's width opens
  `CategorySheet` (arrows move the choice inside it; Escape keeps the old one).
- **Terms and chips.** `ExploreBackendService.landingHero()` derives them from one catalogue load:
  the §4.1 curated terms, each kept only on a typeahead hit, then, only while fewer than four
  survive, generic phrases read off the recommended titles (names and acronyms cut out, none
  repeating a kept term) up to four (#289 (D)); the chips are the trending terms, else the
  typewriter's. The route is thin: one call, passed through.
- **Motion.** One hero timeline (`core/hero-motion.ts`): typewriter and board take turns; a
  typewriter turn lasts as long as its longest example needs; a board turn the theatre cannot play
  yet is owed, not lost; hovering or focusing the field holds the timeline (the B9 ring may turn),
  using the search ends it; the ring rests while the suggestions are open; Save-Data and either
  reduced-motion channel keep the board a still poster, which goes back to its first frame whenever
  reduced motion turns on. (#288 retired the ring; hovering or focusing the field still holds the
  timeline.)
- **Theatre.** `HeroTheatre` renders real kanban columns over the board model, whose tags read the
  way the product's card reads them (FLAGS #287 (B), (C)); "Try it yourself" waits for L3's `#demo`.
- **Tests.** `core/hero-search.test.ts`, `core/hero-motion.test.ts`,
  `components/landing-hero.test.tsx`, `core/landing-routes.test.ts` (every `LANDING_PATHS` route
  strips `?tkv=` first), `core/demos/board-model.test.ts`,
  `packages/backend/services/explore/landing-hero.test.ts`, and the browser suite
  `apps/web/tests/e2e/landing-hero.spec.ts` (deleted in `21309eeb`; `deno task test:e2e` runs `landing.spec.ts`).

**L4 delivered (2026-10-19; review applied the same day, Decision #301).**

- **Composition.** `routes/LandingPage.tsx` builds the island-bearing parts and hands them to
  `components/LandingPageView.tsx`, which writes the §2 order: the hero, Why it's different, How it
  works, the demo stage, Ways to work, Payment protection, the numbers so far, For freelancers and
  teams, Pricing, the questions and the final call to action. Every section after the hero is a
  server component in `components/` labelled by its one h2. The thin route
  (`routes/(public)/index.tsx`) reads `ExploreBackendService.landing()`, `landingHero()` and
  `PublicMetricsService.get()` together and hands the metrics through whole; `landingFeeBp` takes
  the one fee every fee figure on the page uses (`platform_fee_bp`, through `platformFeeFor`, which
  truncates like SQL). With no fee every fee clause drops and neither the calculator nor the
  team-pay figure is drawn (§4).
- **Sections.** `WhyDifferent` — a real `<table>` on the opening run's one neutral step
  (`--lp-step-bg`). `WaysToWork` — three columns of text, each with a decorative schematic and one
  link, never cards, then the live rails (`LandingRail` over `core/rails.ts` `sliceRails`, the
  `RailScroll` island for the scroll buttons and failed pictures). `PaymentProtection` — the first
  warm band, the serif display at `--fw-medium`, the eight points as a ledger beside the money's
  rail and the Fair Exit example. `LiveNumbers` — up to three P4 figures, omitted when none is
  published. `ForTeams` — the team-pay figure first, the points as a grid, one tier-2 "Offer your
  skills". `Pricing` with the `PricingCalculator` island. `Faq` — native `<details>`, no island.
  `FinalCta` — the second `HeroSearch` (`-final`) over `LandingBackground variant="final"`. No amber
  fill renders: nothing in these sections moves money. Nothing after the demo moves on its own
  (§2.7).
- **Stylesheets.** A server component's own import reaches no page, so each section's stylesheet
  rides an island that `/` always mounts: `lp-sections.css` through `lp-shell.css`, and `lp-faq.css`
  and `lp-final.css`, all in `LandingHeader`; `lp-ways.css` in `RailScroll` (mounted even when no
  rail renders); `lp-pricing.css` and `lp-numbers.css` in `PricingCalculator` (mounted, drawing
  nothing, when the fee is unavailable).
- **Head and header.** `core/landing-seo.ts` builds the §4.0 head and the graph — Organization,
  WebSite with Explore's `SearchAction`, and the FAQPage from the strings the FAQ prints
  (`core/faq.ts`). "How it works" and "Pricing" join the header and the menu sheet now their anchors
  exist (`core/header.ts`); "Features" waits for L5.
- **Data.** P4 is on this branch: the numbers read `PublicMetricsService`, the converted-total
  marker (`totalValueProtected.converted`) is #301 (A), and the Dev Context Switcher's
  `landingMetrics` axis forces the threshold result in development (§6). The terms link follows P1's
  review state (`core/protection-terms.ts`, #301 (B)).
- **Tests.**
  `components/{editorial-sections,ways-to-work,live-numbers,pricing,landing-page}.test.tsx`,
  `core/{rails,pricing-calc,protection-terms}.test.ts`, `core/metrics-sim.test.tsx`, the devtools
  `dev-context.test.ts` and P4's `PublicMetricsService.test.ts` / `public-metrics-model.test.ts`;
  `landing-page.test.tsx` holds one h1, the §2 order, unique ids across the two searches, the header
  anchors, and the JSON-LD's FAQ against the visible one with and without a fee.
- **Held.** "Features" in the header (L5); og:image (§9 row 16); the static figures How it works and
  the demo posters print still hydrate as MoneyView roots (#301 FLAG (d), §7); #301's FLAGS (a)–(k)
  for the owner (§9 rows 33–36).

**L5 delivered (2026-10-20; review applied the same day, Decision #302).**

- **The page.** `/features` (`routes/(public)/features.tsx`, thin: the `?tkv=` 303 first, then the
  §4.12 head, the fee from `PublicMetricsService`, the final search's terms and `?section=`) renders
  `routes/FeaturesPage.tsx` over `components/FeaturesPageView.tsx`: the WebPage + ItemList JSON-LD
  of the printed rows, the page head (the section header "Features", the one h1 "Everything
  Projective does", the `[P9]` subline, on the static B7 grid), the chapter index, then the final
  call to action with the page's only search, which takes `/` (#282 FLAG (a); §9 row 22). The
  document title is §4.12's meta title word for word, the brand once (`featuresPageMeta`; the
  marketing `documentTitle` would have appended a second " · Projective").
- **An editorial chapter index, not a bento (#288).** The work order's bento of boxed tiles is
  superseded: static content is never boxed. `components/FeatureIndex.tsx` prints the chapter
  navigation (numbered in-page links; `?section=` marks its chapter `aria-current="location"`, and
  the page lands on it once, focusing its h2; from then on the marker follows the chapter the reader
  is in, and clears above the first chapter and past the last), then Find & hire · Run the work ·
  Money · Trust · Coming soon (`#find-and-hire`, `#run-the-work`, `#money`, `#trust`,
  `#coming-soon`), each a section with its section-header number and display h2 (weight 500; Money
  and Trust in the serif on the warm band, their number in the warm ink), and each feature a row of
  plain text on one hairline — its h3, its §4.12 line word for word, its controls. The catalogue is
  `core/features-catalogue.ts`: V10 and V11 are catalogued as held and never printed (V11 by #302
  (B): its claim W1 ships only as a demo, and no team-builder demo exists); the three Coming soon
  rows (V14, V15, the tax pot) are static text led by "Coming soon:", with no control.
- **"Try it" and "Learn more".** "Try it" (tier 4 outlined) renders only on the four rows L3 built a
  demo for — Work board (V1), Booking (V4), Payment protection (V2), Team pay (V5); V12 has none,
  since the payments demo cannot open with Fair Exit already on. Its name is its visible words, then
  the title visually hidden — "Try it: Work board" (#302 (A), amending §4.12's "Try {title}"). With
  no JavaScript it is a link to the landing's stage on that demo (`/?demo=…#demo`); hydrated, the
  `FeatureDemoDialog` island opens the demo in the app's `Dialog` (#171), loading only that demo's
  chunk, on the press (a plain pointer-down starts it a beat early; focus never does), through the
  demos' one loader (`components/demos/demo-modules.ts`, shared with the stage's `DemoHost`), so a
  chunk that fails, even mid-import, sends the press to the link's address. The dialog is described
  by its intro alone (the line and the stage note), and below `--bp-md` it is a bottom sheet sized
  to the demo (#302 (D)). "Learn more" renders only where the help centre has the article, each slug
  checked against the help content and its seed (`features-catalogue.test.ts`): Services & sessions,
  Work board, Ways to work, Team room, Payment protection, Team pay, Fair Exit & no-shows and
  Verification have one; Search as you type, Timeline, Booking and Files & sharing do not yet. Two
  of the linked articles state absolutes §5.1 removed from the landing (§9 row 41).
- **Stills.** Real components only, one per chapter that has one, in the demo stage's own window
  beside its rows: Find & hire the Booking demo's opening picture (`BookingPoster`, beside "Services
  & sessions"), Run the work the Work board's real kanban held still (`BoardPicture`), Money the
  Payment protection demo's opening picture (`PaymentsPoster`). Trust (no capture of the
  verification flow yet) and Coming soon print their rows beside their head; #302 (C) retired the
  two `placehold.co` stills. Nothing on the page moves while browsing (§2.7).
- **The integration links.** The header bar and its menu sheet list "Features" (`core/header.ts`),
  which carries `aria-current="page"` on `/features` (`isCurrentNavLink`; drawn in the stronger ink
  over a teal underline; under the dyslexic face the bar's links tighten between `--bp-md` and
  `--bp-lg`, so "Features" never meets the theme control); the demo stage's "See everything
  Projective does →" renders on `/` (the page controller hands `DemoStage` `features`); the footer's
  "Explore & learn" stack leads with "Features" (`footer-links.ts`, on every public page); the
  sitemap lists `/features` after `/` (`STATIC_SITEMAP_PATHS`); `/about`'s walkthrough band ends
  with the plain link "See everything Projective does" (`ABOUT_TOUR_COPY.more`).
- **Tests.** `components/features-page.test.tsx`, `core/features-catalogue.test.ts`,
  `core/feature-dialog.test.ts` (with the press that falls back after a failed warm-up, and the
  chapter marker), `core/features-seo.test.ts` (the title word for word),
  `core/demos/demo-loader.test.ts`, `core/js-budget.test.ts` (the normalised build id),
  `core/header.test.ts` (the bar's order, a route behind every page link, the current link),
  `components/demo-stage.test.tsx` (the link where the page asks, and `/` asking),
  `marketing/core/footer-links.test.ts` (Features → `/features` resolves to its route and leads the
  stack), `marketing/core/sitemap.test.ts` and the `/about` view and content tests.
- **Held.** og:image for `/` and `/features` (§9 row 16); a real capture for the Trust still (§9 row
  37); V11 until its demo exists (§9 row 39); #301's FLAGS (§9 rows 33–36) and #302's (§9 rows
  39–44).

**Peer dependencies.** P0–P8 are merged into this branch (from main at `5494eafb`). Each landing
surface that needed one was hidden until it landed; it never renders a placeholder, a zero or a 404.

| Peer                      | What the landing needs from it                                                                                                                                                                                                                                                                                       | Until it lands                                                                                                                                                                                                                                                                                                             |
| :------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0 (editorial foundation) | `seo.ts` `pageMeta` + JSON-LD builders; reserved handles incl. `features`; `/test_images/profile_2-6` copied to `apps/web/static/test_images/`                                                                                                                                                                       | **Landed** (merged at `48b09a3d`): L1 consumes `pageMeta` / `applyPageMeta`, `JsonLd` + `jsonLdGraph`, `organizationJsonLd` / `webSiteJsonLd` and the `--chrome-pinned-h` hook; `features` is already reserved (`RESERVED_HANDLES`, `org.fn_is_reserved_handle`) and `profile_2`–`6` are in `apps/web/static/test_images/` |
| P1 (legal hub)            | `/legal/escrow-terms`                                                                                                                                                                                                                                                                                                | **Landed** (main `73550174`, here at `5494eafb`): `/legal/escrow-terms` renders; "Read the payment protection terms" waits for a lawyer-reviewed version of the terms in effect (`core/protection-terms.ts`; #301 (B), §9 rows 8 and 33)                                                                                   |
| P2 (help centre)          | `/help/<article>` for each "Learn more"                                                                                                                                                                                                                                                                              | **Landed**: `/` links the help centre itself ("Get help with payments", "More answers in Help"); the per-article "Learn more" links are `/features`' (L5: one per row whose article exists)                                                                                                                                |
| P4 (about + metrics)      | `PublicMetricsService.get(): ServiceResult<PublicMetrics>` at `@server/services/marketing/PublicMetricsService.ts` (`asOf`, `minN`, `platformFeeBp`, `totalValueProtected {amountMinor, currency, converted} \| null`, `stagesDelivered \| null`, `medianFundingToApprovalHours \| null`); `GET /api/public/metrics` | **Landed**: the route hands `PublicMetricsService.get()` through whole; the numbers print each figure P4 publishes (at or above `minN`) and omit the section when none is; every fee figure reads `platformFeeBp` (`security.platform_params.platform_fee_bp`), never a literal; #301 (A) adds `converted`                 |
| P8 (integration sweep)    | Sitemap with `/` and `/features`; footer/megamenu link fixes                                                                                                                                                                                                                                                         | **Landed** (main `73550174`); L5 adds `/features` to the sitemap and the footer; L6 checks the sitemap and the links against `/`                                                                                                                                                                                           |

---

## 1. Direction (owner answers, 2026-10-17)

| #  | Question                 | Answer                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| :- | :----------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1  | Layout                   | **A** search-first + **D** product theatre (a tilted live board mock built from real `@projective/ui` components playing the V1 board demo) + **F** live marketplace rails from `ExploreBackendService.landing()` under Ways to work                                                                                                                                                                                                                    |
| 2  | Style                    | **#1 Dark precision** base (near-black, hairlines, mono metadata, 1–2 glowing accents) + **#3 Warm fintech editorial** (serif display) for the trust and payments sections; **light mode is #8 light-airy** (pale gradients, soft shadows), not an inversion of dark                                                                                                                                                                                    |
| 3  | Background               | **B7** grid + cursor spotlight, **B9** glow border on the search bar and **B10** subtle grain now (the static SSR paint is the LCP-safe paint); **B1** constellation (freelancers gather into a team) as a lazy WebGL2 upgrade on capable devices; static SVG constellation as its fallback — **retired by #288 (2026-10-18):** B1 and B9 are gone; the background is B7 + B10 on a solid canvas, and the search field wears a plain 1px contour (§2.8) |
| 4  | Demo stage               | Tabs **V1** Live board · **V2** Payment protection · **V4** Booking · **V5** Team pay (`?demo=board\|payments\|booking\|splits`, default `board`); **V8** matchmaker lives in the hero search; everything else goes to `/features` only                                                                                                                                                                                                                 |
| 5  | Exemption (g)            | Scoped: `features/landing/**`, the `/` route and the `/features` route only; `lp-` classes and `--lp-*` tokens scoped to `.lp-root`; a leak unit test. **Not exempt:** accessibility, both reduced-motion channels, islands never touch the DB, thin routes / fat services, security, SEO, the performance budget. **Raw WebGL2, zero new dependencies** (`three` is not used on the landing) — Decision #280                                           |
| 6  | Shortcut (i)             | Show `/` only (focuses the hero search via `isFocusSearchShortcut`); `Cmd+K` stays reserved; no command palette in this track — Decision #282                                                                                                                                                                                                                                                                                                           |
| 7  | Cool accent              | **Teal `#288690`** (tints and shades per pairing for contrast) paired with brand **amber `#D98216`** (Decision #157)                                                                                                                                                                                                                                                                                                                                    |
| 8  | Signed-in visitor at `/` | Show the landing page in its LandingShell with an **"Open app"** button in place of "Sign in"; never redirect; `/home` untouched                                                                                                                                                                                                                                                                                                                        |

Claims rule (h) and vocabulary (j) were not STEP 0 questions; they are recorded as #281 and #283 on
the work order's terms, with the corrections the claim research forced (§5, §9).

---

## 2. Wireframes

All copy in the frames is placeholder; §4 (copy deck) and §5 (claims table) own every sentence. `#`
digits are live values, `<…>` payload rows. Vertical spacing is not to scale.

**Legend**

```text
[[ Label ]]  the region's one filled primary            [ Label ]   outlined button (tier 4)
Label ->     text link                                  ( chip )    chip / link pill
[x]          icon button ([=] menu, [*] theme, [#v] category picker, [..] card menu)
[/]          kbd hint: "/" focuses the hero search (#282; never a Cmd+K hint)
.:  :.       fade edge on a horizontal scroller         <| |>       prev/next (pointer: fine only)
~1~ ~2~      animated now; counts toward the cap of two in view at once (§2.7)
voice P      #1 dark precision, mono metadata           voice E     #3 warm editorial, serif titles
+- band      a solid region-tone change (never translucent)
=== fold     the first-viewport fold (375x812 · 768x1024 · 1280x800 · 1600x900)
(n)          annotation number, listed under the block
```

Light mode (#8) keeps every layout. The near-black field becomes the pale solid canvas (#288 retired
the wash and the constellation), shadows stay soft and the grid drops to low contrast. Under either
reduced-motion channel every `~n~` item renders its static state (§2.7).

### 2.1 `/` at 375 (mobile)

**Hero to How it works** · 1 char ≈ 9.4px · 17px gutter

```text
+- / · 375 · guest · dark ---------------+
|                                        |
| (P) Projective            Sign in  [=] | (1)
|                                 .  :  .|
| Hire a                         .  :  . | (2)
| ready-made team.                       |
| Pay one stage                          |
| at a time.                             |
|                                        |
| Search for a team that's already       | (3)
| formed. Work starts only once it's     |
| paid for. They're paid when you        |
| approve.                               |
|                                        |
| +------------------------------------+ |
| | [#v] | Try "brand identity"  [[>]] | | (4) ~2~
| +------------------------------------+ |
| Try: UX · Design systems · Figma       | (5)
|                                        |
| [ Hire a team ]   Offer your skills -> | (6)
|                                        |
|.-------------------------------------.:| (7)
|| Website refresh · Work board        .:|
|| 1 task needs £400 to start [Fund all]:|
||-------------------------------------.:|
|| Ready             1   In Progress   .:|
|| .------------------.  .-----------  .:|
|| | Logo v2          |  | Homepage    .:|
|| | Design           |  | design      .:|
|| | NEEDS FUNDING £400  | Design £2,0 .:|
|============= fold @ 812px =============|
|| '------------------'  '-----------  .:|
|'-------------------------------------.:|
| Try it yourself ->  (after L3)         |
|                                        |
|  WHY IT'S DIFFERENT                    | (8)
|  One team, not five strangers.         |
|                                        |
|  WHO YOU HIRE                          |
|  Before  Five freelancers, hired one   |
|          by one                        |
|  Now     One ready-made team. They     |
|          apply, work and get paid      |
|          together                      |
|  ------------------------------------  |
|  HOW IT'S PRICED                       |
|  Before  Open-ended hourly billing     |
|  Now     A fixed price, agreed before  |
|          work starts                   |
|  ------------------------------------  |
|  WHEN MONEY MOVES                      |
|  Before  Pay up front for the whole    |
|          job                           |
|  Now     Pay one stage at a time       |
|  ------------------------------------  |
|  (+ Keeping track · Team pay rows)     |
|                                        |
|  HOW IT WORKS                          | (9)
|  From search to payday in six steps.   |
|                                        |
|  01 o  Find your team                  |
|     |  Search for a ready-made team,   |
|     |  or post your own project.       |
|     |                                  |
|  02 o  Pay for the first stage         |
|     |  Your money is held safely.      |
|     |  [ still: Your wallet £3,000 ->  |
|     |    Held safely £2,000 ]          |
|     |                                  |
|  03 o  The team gets to work           |
|     |  Each task moves across the      |
|     |  board, from Ready to Review.    |
|     |                                  |
|  04 o  Review the work                 |
|     |  Not quite right? Ask for        |
|     |  changes.                        |
|     |                                  |
|  05 o  Approve and pay                 |
|     |  The team is paid, minus the     |
|     |  5% fee.                         |
|     |                                  |
|  06 o  The team withdraws              |
|        Their money clears in 7 days.   |
|        [ still: Team paid (passed) ->  |
|          Their bank £1,900 ]           |
|  (each step has its own still: the     |
|   board crop or the money rail)        |
|                                        |
+----------------------------------------+
```

The hero is the Precision hero, chosen by #288 (D)'s comparison (§2.8). Fold positions are the
measured ones (375 × 812).

1. **Header bar** — LandingShell's own full-width bar (3.5rem), not SiteHeader: transparent at the
   top once hydrated, glass on `::before` with one bottom hairline once scrolled. A skip link to
   `#main-content` comes before it (the app's `PAGE_CANVAS_MAIN_ID`, not the work order's `#main`;
   #284 flag). Below `--bp-md`: mark + wordmark, "Sign in" (ghost, → `/login`) and a menu button for
   the menu sheet (§2.1 overlays). A signed-in visitor sees "Open app" (tier 2, → `/home`) instead;
   the page never redirects. No search in the bar; the hero owns search.
2. **h1** — the page's only h1, SSR text, left-aligned at y 80: 40px at `--fw-medium`, −0.035em,
   leading 1.02, hung by the capital's side bearing so its stem lands on the text edge. Each
   sentence is its own line; one that does not fit breaks between its phrases ("Hire a / ready-made
   team. / Pay one stage / at a time."), and a phrase wider than the column wraps inside itself
   (320px reflow, text spacing), so no line carries a full stop mid-line and nothing clips. The
   blur-fade reveal plays once at first paint (§3.6); at this width the subline, painted at first
   paint, is the LCP element. The B7 grid keeps to the corner beside "Hire a".
3. **Subline** — body register, 17px at 1.7, balanced, `--lp-text-2`; 16px under the h1 and 24px
   above the search. Eyebrow: none (§2.8).
4. **Search** — `<form role="search" action="/explore" method="get">` with `q` and `category`, so it
   works with no JS. Full width, 56px (`--lp-field-h`), a 12px radius: the hero's one full contour,
   at y 370.
   - The picker collapses into the leading **[#v]** icon button (current category glyph), opening
     the category sheet; the hidden select still carries the value.
   - Its typewriter placeholder is the hero's `~2~`, capped at 5 seconds below `--bp-md` (§2.7).
   - Submit **[[>]]** is icon-only (`aria-label="Search"`), tier 3 brand teal, the region's one
     fill; press `scale(var(--lp-press-scale))`.
   - No `/` hint on `pointer: coarse`.
5. **"Try:"** — three terms as underlined links on one meta line, separated by middots (SSR from
   `ExploreBackendService.suggest({q:"",scope:"all"}).trending`, each → `explorePath('all', term)`;
   §2.8 superseded #287's chip row). The suggestions panel overlays it rather than pushes it. Never
   labelled "Popular": on a quiet platform the list falls back to the most-listed terms (§4.1).
6. **CTAs** — neither filled (the submit owns the region's one fill): "Hire a team" (tier 4
   outlined, → `explorePath('teams')`) and "Offer your skills" as a text link per the §4.1 viewer
   mapping, on one row 24px under the Try line.
7. **Board poster** — the SSR `@projective/ui` kanban over fixtures, `inert`, `role="img"`, in a
   straight-on window outdented by its own 8px padding so the board's frame lands on the text edge.
   Static (no loop, no JS below `--bp-md`): the board scrolled to its Ready lane, about 1.7 lanes so
   a card's funding tag and price hold one line, with a trailing fade; the money line ("1 task needs
   £400 to start", then Fund all) takes its own line under the board's name. The Ready card's tag
   sits above the 812px fold. Once L3 renders `#demo` the whole block is one link, "Try it yourself"
   → `/?demo=board#demo` (the same label at every width).
8. **Why it's different** (voice P) — Before/Now pairs stacked; labels mono caps; "Before" in
   `--lp-text-2`. Compares ways of working, never named companies (#281). **As built (L4):** a real
   `<table>` (column and row headers, its roles stated) whose rows stack below `--bp-md`, each row
   under its label in the section-header register and each way beside its own cue ("The old way",
   "With Projective"; hidden from assistive technology, which has the column header). It sits on the
   opening run's one solid step, `--lp-step-bg` (#301 (H)), and nothing reveals.
9. **How it works** (`id="how-it-works"`, the anchor the megamenu already targets) — a numbered
   vertical spine; under each step's text, its own still of the one money flow at that step (the
   board crop or the money rail, whichever the step is about), server-rendered and static, on the
   flow's own project and task, "Shop relaunch · Product pages" (#288 (F), #298 (B)). Nothing
   reveals on scroll and no placeholder art is drawn; the sticky stage is from `--bp-md` (§2.2).

**Background at 375.** B7 grid and B10 grain are static: no fine pointer, so the spotlight rests in
the top-right corner and its lit grid is not drawn. The grid keeps to that corner, beside "Hire a",
and never crosses the words (§3.6). #288 retired the B1 constellation.

**Demo stage to Real numbers**

```text
+- / · 375 · continued ------------------+
|                                        |
|  SEE IT WORK  #demo                    | (10)
|  See a project run, step by step.      |
|  Example only. No real money moves.    |
|                                        |
|  [Work board] Payment protection Bo.:  | (11)
|                                        |
| +------------------------------------+ |
| | READY               < 2 of 5 >     | | (12)
| | .-------------------------------.  | |
| | | Homepage design               |  | |
| | | £2,500 · Needs funding        |  | |
| | '-------------------------------'  | |
| | [[ Pay for this stage ]]  [..]     | |
| |                                    | |
| |                                    | |
| |                                    | |
| |                                    | |
| | freelancer's start: refused        | |
| | Needs funding. Pay for this stage  | |
| | before work starts.  ~1~           | |
| |                                    | |
| | aspect-ratio 3 / 4, reserved       | |
| +------------------------------------+ |
|  Work only starts once it's paid for.  | (13)
|  Approve, and it moves on.             |
|  [ Start again ]                       |
|  See everything Projective does ->     |
|                                        |
|  WAYS TO WORK  #ways-to-work           | (14)
|  Work the way you want.                |
|                                        |
| +------------------------------------+ |
| | A single job                   ->  | |
| | One clear piece of work, in        | |
| | milestones, each paid for as it    | |
| | starts.                            | |
| +------------------------------------+ |
| | An ongoing workflow            ->  | |
| | Task by task, across several       | |
| | stages.                            | |
| +------------------------------------+ |
| | A live session                 ->  | |
| | One session, a block, or a seat    | |
| | in a group.                        | |
| +------------------------------------+ |
|                                        |
|  Services           See all services ->| (15)
|  .-------------------------.  .------.:|
|  | [cover 16:9]            |  | [cov .:|
|  |                         |  |      .:|
|  | <Service title>         |  | <Ser .:|
|  | by <owner name>         |  | by < .:|
|  | from £###               |  | from .:|
|  '-------------------------'  '------.:|
|                                        |
|  Open projects · Ready-made teams ·    |
|  Freelancers (same rail; each hidden   |
|  under 4 items)                        |
|                                        |
+- band · voice E · solid --lp-warm-bg --+
|                                        |
|  PAYMENT PROTECTION #payment-protection| (16)
|  Money held safely, stage by stage.    |
|                                        |
|  This is payment protection (escrow):  |
|  when you pay for a stage, the money   |
|  is held safely before any work        |
|  starts.                               |
|                                        |
|  HELD BEFORE WORK STARTS               |
|  Until then, the task can't move into  |
|  work.                                 |
|  ------------------------------------  |
|  PAID WHEN YOU APPROVE                 |
|  The team is paid when you accept      |
|  their work or approve the stage.      |
|  ------------------------------------  |
|  A FAIR WAY OUT                        |
|  If work stops, end the stage with     |
|  Fair Exit. The work done sets a       |
|  floor; you can pick more.             |
|  ------------------------------------  |
|  (+ 5 more: missed sessions · checked  |
|  before they take on project work ·    |
|  clears in 7 days · refunds without    |
|  fees · every penny on record)         |
|                                        |
|  .-----------------------------------. | (17)
|  | You                               | |
|  |  |  pay for the stage             | |
|  |  v                                | |
|  | Held safely                       | |
|  |  |  you approve                   | |
|  |  v                                | |
|  | Team paid, minus the 5% fee       | |
|  |  |  clears in 7 days              | |
|  |  v                                | |
|  | Ready to withdraw                 | |
|  '-----------------------------------' |
|  Get help with payments ->             |
|  Read the payment protection terms ->  |
|                                        |
|  THE NUMBERS SO FAR  #numbers          | (18)
|  Counted from real payments on         |
|  Projective, as of 17 Oct 2026.        |
|                                        |
|  £#,###,###                            |
|  Money protected so far                |
|  ------------------------------------  |
|  #,###                                 |
|  Stages delivered                      |
|  ------------------------------------  |
|  ## hours                              |
|  Half of approved stages were approved |
|  within this time of being paid for.   |
|                                        |
+- band ends ----------------------------+
```

10. **Demo stage** (`#demo`) — the SSR panel holds a descriptive paragraph and a poster per demo
    (crawlable). DemoHost hydrates when the stage scrolls into view; only the active demo's chunk
    loads (≤ 35 KB gzip).
11. **Tablist** — "Work board · Payment protection · Booking · Team pay"; one sideways-scrolling row
    with a trailing fade (lifted at its end), the active tab scrolled into view by the host (with no
    JavaScript, `scroll-initial-target` where supported). Server-rendered, every tab is a link and
    its own tab stop; once DemoHost hydrates, a roving tabindex: arrows move focus, Enter/Space
    activate (manual activation, so arrowing never loads chunks; #298). URL `?demo=…` via
    `replaceState`, no scroll jump; the thin `/` controller reads `demo` so the server renders the
    right tab.
12. **Viewport** — reserved `aspect-ratio`: 3/4 below `--bp-sm`, 4/3 from it, 16/9 from `--bp-lg`,
    2/1 from 1280px; swapping demos never shifts the page, and a demo that outgrows it scrolls
    inside with the swipe chaining to the page (#298). Each tab's poster is a server-rendered still
    of its demo's opening picture (§4.4, §8).
    - V1 on a phone shows one lane at a time with a "< 2 of 5 >" pager (a drag inside a scroller
      fights page scroll).
    - The card's [..] "Move to…" menu is the **demo's own** touch path, drawn only where a card
      cannot be dragged (below `--bp-md`, a coarse pointer, a zoomed window): a disclosure whose
      lanes are buttons, so arrowing never moves a card (#298 (C)). Where a card can be dragged, the
      keyboard path is the real kanban's Space · Arrows · Enter · Escape
      (`packages/ui/kanban/components/KanbanCard.tsx`). The menu is never presented as a product
      feature (#284 flag).
    - A refused move gets an over-damped shake (no bounce) and a live-region message.
    - The demo counts as `~1~` only while an interaction plays.
13. **Below the viewport** — the caption (< 15 words, per tab), "Start again" (tier 4 outlined,
    restores the fixture) and "See everything Projective does ->" → `/features`.
14. **Ways to work** — three full-width tiles (cards are allowed under #280). "A single job" posts a
    job: "Post a single job" → `/projects?create=1` (the Quick-Init modal; a guest signs in first
    and returns through `redirectTo`), because one-off service listings cannot be paid for at
    checkout (#281 flag q). The other two link to Explore's real services "Delivery model" facet
    (`filter-config.ts:153`, honoured at `query.ts:204-209`), built with `serializeExploreParams`
    (`explorePath` cannot emit facets): `/explore?category=services&model=Pipeline` and
    `…&model=Session&model=Group+Session` (byte-identical to the Explore Home "Sessions" chip).
    Projects have no archetype facet, so no tile links to `category=projects` filtered by type. **As
    built (L4):** never cards — static content is not boxed (the owner's brief): three columns of
    text, stacked here, each under one hairline, with a small decorative inline SVG schematic in
    place of §8's placeholder art (#301 FLAG (g)), its title, what it is, then when the money moves
    one register quieter (the §4.5 words, split in two), and its one text link.
15. **Rails (layout F)** — from `LandingPayload.home`, sliced on the server (never the whole payload
    as island props). Each rail hides below 4 items; the block hides when the payload is null.
    ~260px cards with a peek, scroll-snap, trailing fade, no autoplay. "See all" →
    `explorePath(category)`. Images are payload URLs with width/height and `loading="lazy"`; avatars
    fall back to `DEFAULT_AVATAR_URL` (`/avatars/profile.png`, #714). No products rail (file
    delivery is not shipped, #281). **As built (L4):** the first rail is "Services" (#301 (C)); the
    items are `home.recommended.*` in the marketplace's own order, cut to eight, paid placements
    left out (no "Promoted" disclosure exists here; #301 FLAG (h)). Each card is one link with its
    details as inline meta text, never pills. A card with no picture shows its owner's avatar, or
    their initials when only the default avatar exists, and a picture that fails to load gives way
    the same way (`RailScroll`), so no broken-image icon shows; a project (brief) card is
    text-forward — its title, who posted it, its description, its stages and its budget — since
    projects carry no media. Prices follow Explore's starting-price rule (#301 FLAG (k)). The scroll
    buttons show for any fine pointer, at every width, once wired and while the rail overflows (#301
    (F)).
16. **Payment protection** (voice E) — a solid `--lp-warm-bg` band, serif display h2, sans body.
    "Payment protection (escrow)" appears once, here (#283). Every point is a claims-table row. **As
    built (L4):** the eight points are one ledger column, one hairline each (#301 (D)).
17. **Money-flow diagram** — a static inline SVG (vertical on phones) with `<title>` and `<desc>`.
    "Get help with payments" → `/help`. "Read the payment protection terms" → `/legal/escrow-terms`,
    rendered only once P1 has merged. **As built (L4):** the figure is real text, not an SVG — a
    captioned `<figure>` whose five stops are an ordered list on one spine (down the page here):
    Held safely · before any work starts → You approve → Team paid · minus the {platformFee} fee →
    Clears in 7 days → Withdraw to bank (the payment protection demo's own labels), then "Fair Exit
    on a £2,000 stage" with its 50% split under a hairline; the stop names in the body sans with
    lining figures (#301 (D)). The terms link waits for a lawyer-reviewed version (#301 (B)).
18. **The numbers so far** — P4's `PublicMetricsService`. A figure renders only when non-null (at or
    above `minN`); the section disappears when all three are null or the result is not ok. Figures
    `tabular-nums`, no count-up; "as of" from `asOf`. The median's label follows P4's definition.
    **As built (L4):** on the same warm band, unboxed; the h2 in the section-header register, the
    figures in the display register and their labels in sentence case in the body register (tile 3's
    label is a sentence); "At least" before the protected total, which is hidden when P4 converted
    it (#301 (A)); "Approved and paid out." under Stages delivered; the median rounded up to the
    hour (#301 FLAG (e)). On the dev seed every figure is below `minN`, so the section is omitted
    there (the `landingMetrics` dev axis shows it, §6).

**For freelancers and teams to footer**

```text
+- / · 375 · continued ------------------+
|                                        |
|  FOR FREELANCERS AND TEAMS             | (19)
|  Earn together. Get paid together.     |
|                                        |
|  PAY THAT SPLITS ITSELF                |
|  When a stage is approved, the team's  |
|  payment splits into each member's     |
|  agreed share.                         |
|  ------------------------------------  |
|  CLEARS IN 7 DAYS                      |
|  Then each member can withdraw it to   |
|  their bank.                           |
|  ------------------------------------  |
|  AGREE WHO OWNS THE WORK               |
|  Every project states up front who     |
|  owns the finished work.               |
|  ------------------------------------  |
|  (+ 5 more rows, §4)                   |
|                                        |
|  .-----------------------------------. | (20)
|  | EXAMPLE · a £2,000 stage          | |
|  | [########|########|########|#]    | |
|  | Owner £570.11 · Designer £569.94  | |
|  | Developer £569.94 · Vault £190.01 | |
|  '-----------------------------------' |
|                                        |
|  [[       Offer your skills        ]]  |
|          Find open projects ->         |
|                                        |
+- band · voice E · solid --lp-warm-bg --+
|                                        |
|  PRICING  #pricing                     | (21)
|  A 5% fee.                             |
|  You pay the price you see.            |
|                                        |
|  The fee comes out of the team's       |
|  payment when it's paid out.           |
|  You pay the stage price, with         |
|  nothing on top.                       |
|                                        |
|  .-----------------------------------. | (22)
|  | Stage price                       | |
|  | +------------------------------+  | |
|  | | £ | 2,000            [-] [+] |  | |
|  | +------------------------------+  | |
|  | ( £500 ) ( £2,000 ) ( £5,000 )    | |
|  | --------------------------------  | |
|  | You pay                £2,000.00  | |
|  | From the team's payment:          | |
|  | Projective fee (5%)     -£100.00  | |
|  | The team receives      £1,900.00  | |
|  | --------------------------------  | |
|  | Example only · the fee is read    | |
|  | live                              | |
|  '-----------------------------------' |
|                                        |
+- band ends ----------------------------+
|                                        |
|  FAQ  #faq                             | (23)
|  Common questions.                     |
|                                        |
|  Is my money safe? (How escrow      -  |
|  works)                                |
|  Projective uses payment protection    |
|  (escrow). ...                         |
|  ------------------------------------  |
|  Who pays the 5% fee?               +  |
|  ------------------------------------  |
|  What if the work stops halfway?    +  |
|  ------------------------------------  |
|  When does the team get paid?       +  |
|  ------------------------------------  |
|  Where do refunds go?               +  |
|  ------------------------------------  |
|  Do I need to show ID to hire?      +  |
|  ------------------------------------  |
|  How do ready-made teams work?      +  |
|  ------------------------------------  |
|  What if a live session doesn't     +  |
|  happen?                               |
|  ------------------------------------  |
|  More answers in Help ->               |
|                                        |
|            Find your team.             | (24)
|                                        |
| +------------------------------------+ |
| | [#v] | Search teams, servi  [[>]]  | |
| +------------------------------------+ |
|  [           Hire a team            ]  |
|          Offer your skills ->          |
|                                        |
+- PublicFooter (existing) --------------+
|  (P) Projective                        | (25)
|  <tagline>                             |
|  [in] [x] [dr] [gh]                    |
|  ------------------------------------  |
|  For helpers                        +  |
|  For clients                        +  |
|  Explore & learn                    +  |
|  ------------------------------------  |
|  Stay updated                          |
|  [ newsletter form, existing island ]  |
|  ------------------------------------  |
|  © 2026 Projective                     |
|  Privacy · Terms · Help                |
+----------------------------------------+
```

19. **For freelancers and teams** (voice P) — rows rest on `fn_team_split_plan`, the 7-day window,
    capacity and the stored IP mode (§5). Never "your work stays yours" (#281). **As built (L4):**
    the section leads with its figure (#301 (D), FLAG (j)): the head, then the figure, then the
    eight points, each an h3 and its body on one hairline, then the small print and the calls to
    action — "Offer your skills" by the hero's per-viewer mapping as the region's one tier-2 fill,
    and "Find open projects". A freelancer, whom the mapping sends to open projects already ("Find
    work"), and a 13–17 account, whom it offers nothing, get the link alone. Static: no reveal (#301
    (G)).
20. **Static split strip** — one still frame of V5's fixture (even split, 10% vault), labelled
    "Example". It does not animate. **As built (L4):** "Example · a £2,000 stage", V5's frames 1 and
    2 (the fee, then the vault's 10% first), a bar drawn from the amounts, the rows in amounts only
    (no percentage column, which printed shares on two bases), then frame 4's spare penny (#301
    (D)). Not drawn without the fee.
21. **Pricing** (voice E) — "5%" is formatted from `platform_fee_bp` through the service, never
    hard-coded; with no fee value every fee clause drops and the calculator hides. No
    card-processing line: Projective absorbs processing fees (#531 (A), ruled 2026-11-23). **As built
    (L4):** the band's section header reads "Pricing"; the label is `/about`'s `formatFeePercent`,
    computed on the server.
22. **Calculator** (`PricingCalculator.island`) — NumberInput with a £ prefix and steppers, three
    quick picks; outputs `tabular-nums` in a polite live region, recomputed instantly. The fee is
    `platformFeeFor()` (truncates like SQL), unit-tested against `fn_escrow_fee_bp` examples. With
    no JS the server renders the £2,000 worked example as text and the input appears on hydration
    (gate 11). Below `--bp-md` the panel stacks. **As built (L4):** the field is the landing's own
    text input (`inputmode="decimal"`, reformatted on blur) with its "£" prefix and the two steppers
    inside one contour, not `@projective/ui`'s NumberInput; the quick picks are underlined text
    buttons after "Try:", like the hero's line, never chips. With no JavaScript the controls' cell
    reads "Stage price £2,000" as text and the controls take the same cell on hydration (no dead
    control, no shift; #301 (E)). The rows and the panel's two columns follow the panel's own width
    (an inline-size container from 36rem), so here they stack.
23. **FAQ** — native `<details>`, no island; the FAQPage JSON-LD carries the same text, "escrow"
    included. The first item may be open by default. **As built (L4):** the first item is open; one
    hairline between items; "More answers in Help" follows the list (#301 (F)).
24. **Final CTA** — a second HeroSearch instance (id suffix `-final`), static placeholder, no
    typewriter, no `/` hint, no chips; the same two CTAs. **As built (L4):** one centred column; its
    search landmark is named by the h2 (the hero's is "Search Projective", #301 (F)); the search's
    submit is the region's one fill; here "Hire a team" takes the full width.
25. **PublicFooter** — reused unchanged (Decision #13). Its `lp-footer*` classes collide with the
    namespace (#280 flag a) and its copy with the vocabulary (#283 flag).

**375 overlays and variants**

```text
+- category sheet · tap [#v] ------------+
| page behind: scrim + blur on ::before  |
|                                        |
| +------------------------------------+ |
| |              ----                  | |
| | Search in                      [x] | |
| |                                    | |
| | (o) All                            | |
| | ( ) Freelancers & teams            | |
| | ( ) Services                       | |
| | ( ) Projects                       | |
| | ( ) Businesses                     | |
| +------------------------------------+ |
+----------------------------------------+
```

```text
+- suggestions open · typing "brand" ----+
| +------------------------------------+ |
| | [#v] | brand|               [[>]]  | |
| +------------------------------------+ |
| | PEOPLE & TEAMS                     | |
| | (o) <Team name>   · Team           | |
| | (o) <Person name> · Freelancer     | |
| | SERVICES                           | |
| | [=] <Service title>                | |
| | PROJECTS                           | |
| | [=] <Project title>                | |
| | ---------------------------------- | |
| | Search Explore for "brand" ->      | |
| +------------------------------------+ |
|  overlays Try + CTAs; ends above the   |
|  keyboard and scrolls, the "Search     |
|  Explore for" row pinned at its foot   |
+----------------------------------------+
```

```text
+- menu sheet · tap [=] -----------------+
| +------------------------------------+ |
| | (P) Projective                 [x] | |
| |                                    | |
| | How it works                       | |
| | Explore                            | |
| | Pricing                            | |
| | Features                           | |
| | ---------------------------------- | |
| | Theme                 [*] System   | |
| | [ Sign in ]   [[ Get started ]]    | |
| +------------------------------------+ |
|                                        |
|  signed in: the bar reads              |
| (P) Projective      [[ Open app ]] [=] |
+----------------------------------------+
```

```text
+- demo stage · reduced motion ----------+
| +------------------------------------+ |
| | STEP 1 OF 6                        | |
| | "Homepage design" waits in Ready.  | |
| | Its tag says Needs funding.        | |
| |                                    | |
| | [ static frame: the board with     | |
| |   Homepage design in Ready ]       | |
| +------------------------------------+ |
|  [ Previous step ]   [ Next step ]     |
|  Same states as the live demo, as a    |
|  labelled sequence. No autoplay.       |
+----------------------------------------+
```

- **Category sheet** — a bottom sheet from the overlay family (Decision #171), styled `lp-`; glass
  is allowed (a floating mobile sheet). A radio group: choosing closes the sheet, updates the [#v]
  glyph and returns focus to the input. Values follow L2 minus `products`: `all`, `freelancers`,
  `services`, `projects`, `businesses` (the mismatch with `SEARCH_SCOPES` is a #284 flag).
  **Products** stays out of the picker and the suggestions until digital-product delivery ships (W2;
  #281 flag k).
- **Suggestions** — `role="combobox"` with `aria-activedescendant`, rows grouped by kind (a wrapper
  over the headless `suggest-controller`; the existing `SearchSuggest` sections are not grouped by
  entity). Enter submits, Esc closes; recent searches when empty; "No matches — search anyway";
  200ms debounce, superseded requests aborted.
- **Menu sheet** — a top sheet: the four links, the theme control, "Sign in" (tier 4 outlined) and
  "Get started" (tier 2, the one fill). Closes on Esc, a link or the scrim. "Features" is hidden
  until L5 ships.
- **Signed in** — "Open app" (tier 2 structural, the bar's one fill) replaces "Sign in" and "Get
  started"; never a redirect.
- **Reduced motion** — every demo becomes a labelled frame sequence with Previous/Next; the board
  mock is its poster; the typewriter shows the static placeholder; the background is the still grid
  and grain (the spotlight at rest in its corner, no lit grid); nothing reveals on scroll.

### 2.2 `/` at 768 (tablet)

**Hero to How it works** · 1 char ≈ 12px · 31px gutter

```text
+- / · 768 · guest · dark ---------------------------------------+
|                                                                |
| (P) Projective                [*]  Sign in  (( Get started ))  | (1)
|                                               .  :  .  :  .  : |
| Hire a ready-made team.                       .  :  .  :  .    |
| Pay one stage at a time.                        .  :  .        |
|                                                                |
| Search for a team that's already formed. Work starts           |
| only once it's paid for. They're paid when you approve.        |
|                                                                |
| +-------------------------------------------------+            |
| | All v | Try "landing page"     [/] [[ Search ]] |            | (2) ~2~
| +-------------------------------------------------+            |
| Try: UX · Design systems · Figma · Prototyping · Branding      | (3)
|                                                                |
| [ Hire a team ]   Offer your skills ->                         | (4)
|                                                                |
|.-------------------------------------------------------------.:| (5) ~2~
|| Website refresh · Work board  1 task needs £400 [Fund all]  .:|
|| New          1   Ready          1   In Progress     1    R  .:|
|| .------------.   .-------------.   .---------------.    .-  .:|
|| |Launch      |   |Logo v2      |   |Homepage       |    |C  .:|
|| |emails      |   |Design       |   |design         |    |s  .:|
|| |Launch DRAFT|   |NEEDS FUNDING|   |Design  £2,000 |    |D  .:|
|| '------------'   |£400         |   '---------------'    '-  .:|
||                  '-------------'                            .:|
|'-------------------------------------------------------------':|
| [ || Pause the example ]                                       |
|======================== fold @ 1024px =========================|
|                                                                |
|   WHY IT'S DIFFERENT                                           | (8)
|   One team, not five strangers.                                |
|                                                                |
|                   THE OLD WAY           WITH PROJECTIVE        |
|   -----------------------------------------------------------  |
|   WHO YOU HIRE    Five freelancers,     One ready-made team.   |
|                   hired one by one      They apply, work and   |
|                                         get paid together      |
|   -----------------------------------------------------------  |
|   HOW IT'S        Open-ended hourly     A fixed price, agreed  |
|   PRICED          billing               before work starts     |
|   -----------------------------------------------------------  |
|   WHEN MONEY      Pay up front for      Pay one stage at a     |
|   MOVES           the whole job         time                   |
|   -----------------------------------------------------------  |
|   KEEPING TRACK   Chase updates across  Every task on one      |
|                   email and chat        board                  |
|   -----------------------------------------------------------  |
|   TEAM PAY        Work out who gets     Splits automatically   |
|                   what by hand          into agreed shares     |
|   -----------------------------------------------------------  |
|                                                                |
|   HOW IT WORKS  #how-it-works                                  | (9)
|   From search to payday in six steps.                          |
|                                                                |
|   01 o Find your team.    .------------------------------.     |
|   |  Search for a ready-  | Shop relaunch · Work board   |     |
|   |  made team, or post   | 1 task needs £2,000 to start |     |
|   |  your own project.    |------------------------------|     |
|   02 o Pay for the first  | Ready 1                      |     |
|   |  stage. ...           | [ Product pages            ] |     |
|   03 o The team gets to   | [ Design · Needs funding   ] |     |
|   |  work. ...            |------------------------------|     |
|   04 o Review the work.   | o------o------o------o       |     |
|   05 o Approve and pay.   | YOUR   HELD   TEAM   THEIR   |     |
|   06 o The team           | WALLET SAFELY PAID   BANK    |     |
|   |  withdraws. ...       | £5,000 —      —      —       |     |
|                           '------------------------------'     |
|   sticky window: its data-step follows the reading line        |
|                                                                |
+----------------------------------------------------------------+
```

What changes from 375:

1. **Bar** — 4rem; the nav sits at the leading edge beside the brand ("Explore" joins at `--bp-lg`,
   where the hero is no longer the only search in view; How it works, Pricing and Features as they
   ship, #286 (B)). Right: theme [*], "Sign in" (ghost), "Get started" (tier 2, the bar's one fill).
   No menu button.
2. **h1 and search on one measure** — the h1 sets as its two sentences, one per line, at 53px. From
   here `.lp-hero__top` is a grid whose first column is exactly as wide as the longer sentence
   (`fit-content`), so the 60px field ends where "team." ends (549px at 768). The inline picker
   returns: a native `<select>` that reads "All v", named "Search in" (it announces its own value),
   which is also the no-JavaScript picker and needs no portal (#287). The "/ to search" hint shows
   for `pointer: fine` once the key is bound; the submit reads "Search".
3. **Try:** — all five terms on one line.
4. **CTAs** — under the Try line, left-aligned on the text edge (beside the field only from 1280).
5. **Board** from `--bp-md` — a straight-on window (#288: no tilt, no glow), about 3.35 lanes with a
   fade inside the window; the whole board and **Pause the example** sit above the 1024px fold. The
   V1 loop plays as `~2~`, alternating with the typewriter on one hero timeline (§2.7); paused when
   < 50% visible or the tab is hidden — a turn it misses is owed and plays once it is visible
   (#287); the static board under reduced motion. `role="img"` with a label describing the loop,
   inside `inert`; "Try it yourself" → `/?demo=board#demo` once L3 renders `#demo` (until then the
   theatre has no link, #287). The **Pause the example** toggle (ghost, meta size, `aria-pressed`,
   outside the inert figure) sits under the window's leading edge and stops both the typewriter and
   the board loop (WCAG 2.2.2, §2.7).
6. **Why** becomes a three-column table (label · old way · Projective), hairline rows. **As built
   (L4):** the old way in the quieter ink, Projective's in the stronger one, its column marked only
   by a teal rule under its header; the rows' text on a shared baseline.
7. **How it works** — the six steps on the spine at the leading edge and, beside them, ONE sticky
   window (#288 (F)): the board crop (the real kanban's Ready · In Progress · Review lanes) over the
   money rail (Your wallet · Held safely · Team paid · Their bank, each a MoneyView figure and the
   product's Tag). The MoneyFlow island moves the window's `data-step` as each step's top reaches
   the reading line; where scroll-driven animations exist the coins, fills and seven clearing days
   follow the scroll itself. The page scrolls natively; under either reduced-motion channel the
   window changes instantly. With no JavaScript each step keeps its own still beside its text, and a
   still whose step needs no money line draws none. Below 36rem of window the team's and the bank's
   columns take the room their status needs, so a status never wraps inside its pill, and a card's
   tag never slides under its price (#298 (B)).

**Demo stage to Real numbers**

```text
+- / · 768 · continued ------------------------------------------+
|                                                                |
|   SEE IT WORK  #demo                                           | (10)
|   See a project run, step by step.                             |
|   Example only. No real money moves.                           |
|                                                                |
|   [ Work board ]  Payment protection  Booking  Team pay        | (11)
|                                                                |
|   +---------------------------------------------------------+  |
|   | New          Ready         In Progress   Review      .: |  | (12) ~1~
|   | .----------. .----------.  .----------.  .----------..: |  |
|   | |Launch    | |Homepage  |  |Logo v2   |  |Case      |.: |  |
|   | |emails    | |design    |  |£400      |  |study     |.: |  |
|   | |Draft [..]| |£2,500    |  |        ..|  |£250      |.: |  |
|   | '----------' |Needs     |  '----------'  |[Approve] |.: |  |
|   |              |funding   |                '----------'.: |  |
|   |              |[[ Pay ]] |                            .: |  |
|   |              '----------'                            .: |  |
|   | refused drag: shake + "Needs funding. Pay for this      |  |
|   | stage before work starts."                              |  |
|   | aspect-ratio 4 / 3, reserved                            |  |
|   +---------------------------------------------------------+  |
|   Work only starts once it's paid for.   [ Start again ]       | (13)
|                               See everything Projective does ->|
|                                                                |
|   WAYS TO WORK  #ways-to-work                                  | (14)
|   Work the way you want.                                       |
|                                                                |
|   +----------------+ +------------------+ +-----------------+  |
|   | A single job   | | An ongoing       | | A live session  |  |
|   |                | | workflow         | |                 |  |
|   | Milestones,    | | Task by task,    | | One session, a  |  |
|   | each paid for  | | each paid for    | | block, or a     |  |
|   | as it starts.  | | when picked up.  | | seat in a group.|  |
|   |                | |                  | |                 |  |
|   | Post a single  | | Browse ongoing   | | Browse live     |  |
|   | job ->         | | work ->          | | sessions ->     |  |
|   +----------------+ +------------------+ +-----------------+  |
|                                                                |
|   Services                                  See all services ->| (15)
|   .-----------------.  .------------------.  .---------------.:|
|   | [cover 16:9]    |  | [cover 16:9]     |  | [cover        .:|
|   | <Service title> |  | <Service title>  |  | <Servi        .:|
|   | by <owner>      |  | by <owner>       |  | by <ow        .:|
|   | from £###       |  | from £###        |  | from          .:|
|   '-----------------'  '------------------'  '---------------.:|
|   Open projects · Ready-made teams · Freelancers (same shape)  |
|                                                                |
+- band · voice E · solid --lp-warm-bg --------------------------+
|                                                                |
|   PAYMENT PROTECTION  #payment-protection                      | (16)
|   Money held safely, stage by stage.                           |
|                                                                |
|   This is payment protection (escrow): when you pay for a      |
|   stage, the money is held safely before any work starts.      |
|                                                                |
|   HELD BEFORE WORK STARTS       PAID WHEN YOU APPROVE          |
|   Until then, the task can't    The team is paid when you      |
|   move into work.               accept their work.             |
|                                                                |
|   A FAIR WAY OUT                MISSED SESSIONS                |
|   If work stops, end the stage  Report a no-show, and a        |
|   with Fair Exit.               Projective reviewer decides.   |
|                                                                |
|   (+ 4 more points in two columns, §4.6)                       |
|                                                                |
|   .---------------------------------------------------------.  | (17)
|   | You ---pay---> Held safely ---approve---> Team paid     |  |
|   |                                           (minus 5% fee)|  |
|   |                              clears in 7 days  |        |  |
|   |                                                v        |  |
|   |                                       Ready to withdraw |  |
|   '---------------------------------------------------------'  |
|   Get help with payments ->                                    |
|   Read the payment protection terms ->                         |
|                                                                |
|   THE NUMBERS SO FAR  #numbers                                 | (18)
|   Counted from real payments on Projective, as of 17 Oct 2026. |
|                                                                |
|   £#,###,###        |  #,###             |  ## hours           |
|   Money protected   |  Stages delivered  |  Half of approved   |
|   so far            |                    |  stages were        |
|                     |                    |  approved within    |
|                     |                    |  this time of being |
|                     |                    |  paid for.          |
|                                                                |
+- band ends ----------------------------------------------------+
```

11. **Tabs** fit on one row from `--bp-md`; "See everything" moves under the viewport,
    right-aligned.
12. **Viewport** 4/3; the real kanban scrolls sideways inside it (five lanes, ~3.5 visible, fade).
    Drag for `pointer: fine`; the demo's "Move to…" menu only where a card cannot be dragged (`[..]`
    on a coarse pointer). One fill on the board: Pay, while the followed task waits for it; Case
    study's Approve is outlined until it is next (#298 (C)).
13. **Tiles** in a row of three. **As built (L4):** three unboxed columns of text (§2.1 note 14).
14. **Rails** show ~2.6 cards; no prev/next on touch. **As built (L4):** the buttons show for any
    fine pointer at this width too (#301 (F)); never on touch.
15. **The eight points** sit in two columns. **As built (L4):** one ledger column instead, the h3 a
    label beside its body from `--bp-md` (#301 (D)); the two-column grid is For freelancers and
    teams' shape, not this one's.
16. **Diagram** runs horizontally. **As built (L4):** the rail of stops runs across the page from
    `--bp-md` to 1279px, under the ledger.
17. **Figures** in a row of three with hairline dividers; a hidden figure collapses its column (grid
    auto-fit), never a gap.

**For freelancers and teams to footer**

```text
+- / · 768 · continued ------------------------------------------+
|                                                                |
|   FOR FREELANCERS AND TEAMS                                    | (19)
|   Earn together. Get paid together.                            |
|                                                                |
|   PAY THAT SPLITS ITSELF        .---------------------------.  | (20)
|   The team's payment splits     | EXAMPLE · a £2,000 stage  |  |
|   into each agreed share.       | [#########|######|#####|#]|  |
|                                 | Owner £570.11             |  |
|   CLEARS IN 7 DAYS              | Designer £569.94          |  |
|   Then each member can          | Developer £569.94         |  |
|   withdraw it.                  | Team vault £190.01        |  |
|                                 '---------------------------'  |
|   AGREE WHO OWNS THE WORK                                      |
|   Every project states up front who owns the finished work.    |
|                                                                |
|   [[ Offer your skills ]]     Find open projects ->            |
|                                                                |
+- band · voice E · solid --lp-warm-bg --------------------------+
|                                                                |
|   PRICING  #pricing                                            | (21)
|   A 5% fee. You pay the price you see.                         |
|                                                                |
|   The fee comes out of the team's payment when it's paid out.  |
|   You pay the stage price, with nothing on top.                |
|                                                                |
|   .---------------------------------------------------------.  | (22)
|   | Stage price                    You pay        £2,000.00 |  |
|   | +-----------------------+      From the team's payment: |  |
|   | | £ | 2,000     [-] [+] |      Projective fee  -£100.00 |  |
|   | +-----------------------+      ------------------------ |  |
|   | ( £500 ) ( £2,000 ) ( £5,000 ) Team receives  £1,900.00 |  |
|   |                                Example · fee read live  |  |
|   '---------------------------------------------------------'  |
|                                                                |
+- band ends ----------------------------------------------------+
|                                                                |
|   FAQ  #faq                                                    | (23)
|   Common questions.                                            |
|                                                                |
|   Is my money safe? (How escrow works)                     -   |
|   Projective uses payment protection (escrow). When you pay    |
|   for a stage, the money is held safely ...                    |
|   -----------------------------------------------------------  |
|   Who pays the 5% fee?                                     +   |
|   -----------------------------------------------------------  |
|   What if the work stops halfway?                          +   |
|   -----------------------------------------------------------  |
|   (5 more rows · 8 in all)                                 +   |
|   -----------------------------------------------------------  |
|   More answers in Help ->                                      |
|                                                                |
|                         Find your team.                        | (24)
|                                                                |
|     +----------------------------------------------------+     |
|     | All v | Search teams, services and…   [[ Search ]] |     |
|     +----------------------------------------------------+     |
|            [ Hire a team ]     Offer your skills ->            |
|                                                                |
+- PublicFooter (existing) --------------------------------------+
|   (P) Projective      For helpers         For clients          | (25)
|   <tagline>           <links>             <links>              |
|   [in] [x] [dr] [gh]                                           |
|                       Explore & learn     Stay updated         |
|                       <links>             [ newsletter form ]  |
|   -----------------------------------------------------------  |
|   © 2026 Projective                   Privacy · Terms · Help   |
+----------------------------------------------------------------+
```

20. **Split strip** beside the copy from `--bp-md`. **As built (L4):** the figure sits under the
    head until `--bp-lg` and beside it from there; the points sit two across from `--bp-md` (#301
    (D)).
21. **Calculator** — input and quick picks left, results right; the quick picks wrap under the
    input. **As built (L4):** the copy and the panel stack until `--bp-lg`; the panel splits into
    controls and rows once it is 36rem wide (its own container), as it is here.
22. **Final CTA** — inline picker, static placeholder, no `/` hint (only the hero instance takes the
    shortcut, #282). **As built (L4):** the two calls to action sit on one centred row from
    `--bp-md`.

### 2.3 `/` at 1280 (desktop)

**Hero to How it works** · 1 char ≈ 13.6px · container `--lp-maxw` (76rem)

```text
+- / · 1280 x 800 · guest · dark ------------------------------------------------------------+
|   (P) Projective   Explore                                [*]   Sign in   (( Get started ))| (1)
|                                                         .   :   .   :   .   :   .   :   .  |
|   Hire a ready-made team.                                 .   :   .   :   .   :   .   :    | (2)
|   Pay one stage at a time.                                  .   :   .   :   .   :          |
|                                                               (B7 grid corner, fading)     |
|   Search for a team that's already formed. Work starts                                     |
|   only once it's paid for. They're paid when you approve.                                  |
|                                                                                            |
|   +------------------------------------------------+                                       |
|   | All v | Try "design system"   [/] [[ Search ]] |  [ Hire a team ]  Offer your skills ->| (3) ~2~ (4)
|   +------------------------------------------------+                                       |
|   Try: UX · Design systems · Figma · Prototyping · Branding                                |
|                                                                                            |
|  .---------------------------------------------------------------------------------------. | (5) ~2~
|  | Website refresh · Work board                    1 task needs £400 to start [Fund all] | |
|  | New        1   Ready      1   In Progress 1   Review     1   Completed   1            | |
|  | .----------.   .----------.   .-----------.   .----------.   .-----------.            | |
|  | |Launch    |   |Logo v2   |   |Homepage   |   |Case study|   |Brand      |            | |
|  | |emails    |   |Design    |   |design     |   |Design    |   |colours    |            | |
|  | |Launch    |   |NEEDS     |   |Design     |   |£250      |   |TEAM PAID  |            | |
|  | |DRAFT     |   |FUNDING   |   |£2,000     |   |[Approve  |   |£300       |            | |
|  | '----------'   |£400      |   '-----------'   | and pay] |   '-----------'            | |
|======================================= fold @ 800px =======================================|
|  |                '----------'                   '----------'                            | |
|  | ~2~ loop: approve Case study -> Team paid -> it moves to its next stage, funded       | |
|  '---------------------------------------------------------------------------------------' |
|   [ || Pause the example ]                                 (Try it yourself -> after L3)   |
|                                                                                            |
|    WHY IT'S DIFFERENT                                                           voice P    | (8)
|    One team, not five strangers.                                                           |
|    Team-as-a-service, made simple.                                                         |
|                                                                                            |
|                         THE OLD WAY                     WITH PROJECTIVE                    |
|    -------------------------------------------------------------------------------------   |
|    WHO YOU HIRE         Five freelancers, hired one     One ready-made team. They apply,   |
|                         by one                          work and get paid together         |
|    -------------------------------------------------------------------------------------   |
|    HOW IT'S PRICED      Open-ended hourly billing       A fixed price, agreed before       |
|                                                         work starts                        |
|    -------------------------------------------------------------------------------------   |
|    WHEN MONEY MOVES     Pay up front for the whole job  Pay one stage at a time. The team  |
|                                                         is paid when you approve it.       |
|    -------------------------------------------------------------------------------------   |
|    KEEPING TRACK        Chase updates across email      See every task on one board, from  |
|                         and chat                        New to Completed                   |
|    -------------------------------------------------------------------------------------   |
|    TEAM PAY             Work out who gets what by hand  Team pay splits automatically into |
|                                                         each agreed share                  |
|    -------------------------------------------------------------------------------------   |
|                                                                                            |
|    HOW IT WORKS  #how-it-works                                                  voice P    | (9)
|    From search to payday in six steps.                                                     |
|                                                                                            |
|    01 o Find your team.            .----------------------------------------------.        |
|    |  Search for a ready-made       | Shop relaunch · Work board                   |       |
|    |  team, or post your own        |              1 task needs £2,000 to start    |       |
|    |  project.                      |----------------------------------------------|       |
|    02 o Pay for the first stage.    | Ready 1         In Progress 0    Review 0    |       |
|    |  Your money is held safely.    | [Product pages              ]                |       |
|    |  Work only starts once it's    | [Design · Needs funding · £3,500 · (av)]     |       |
|    |  paid for.                     |----------------------------------------------|       |
|    03 o The team gets to work. ...  | o---------o---------o---------o              |       |
|    04 o Review the work. ...        | YOUR      HELD      TEAM      THEIR          |       |
|    05 o Approve and pay. ...        | WALLET    SAFELY    PAID      BANK           |       |
|    06 o The team withdraws. ...     | £5,000    —         —         —              |       |
|                                     '----------------------------------------------'       |
|    See it work ->                   sticky: step 1 of 6, one money flow                    |
|                                                                                            |
+--------------------------------------------------------------------------------------------+
```

Measured fold positions at 1280 × 800: h1 144–290, subline 314–380, field 429–489 with the calls to
action beside it, Try 501–529, window from 569.

1. **Bar** — full width (4rem), its content on `--lp-maxw`: the brand and the nav at the leading
   edge (How it works → `/#how-it-works`, Explore → `/explore`, Pricing → `/#pricing` and Features →
   `/features`, all live since L5; the anchors are written from `/`, so they land from `/features`
   too, where Features carries `aria-current="page"`); theme [*], "Sign in" (ghost) and "Get
   started" (tier 2 monochrome pill, the bar's one fill) at the trailing edge. Transparent at the
   top once hydrated, glass on `::before` with one bottom hairline once scrolled (§3.3 "transparent
   bar" row).
2. **h1 and subline** — 72px on two lines, one sentence each, hung by the capital's side bearing so
   its stem shares the text edge with the subline, the field and the board's frame. On desktop its
   largest word is the LCP element, counted once its reveal ends (§2.8). The subline sets at 19.5px
   in two balanced lines, 48px above the search. The B7 grid and the resting spotlight keep to the
   top-right corner the headline leaves; no grid line crosses the words.
3. **Search** — exactly as wide as "Hire a ready-made team." (739px; a `fit-content` column), 60px
   tall, inline picker, `/` hint, tier 3 Search. The typewriter alternates with the board loop
   (§2.7). The Try line (five terms) sits under it. The suggestions panel opens beneath at the
   field's width, overlays the window (the loop holds), and ends above the viewport's foot,
   scrolling with "Search Explore for …" pinned.
4. **CTAs** — beside the field, 32px after it and centred on its height (`--lp-field-h`): "Hire a
   team" (tier 4) then "Offer your skills" (link). The trailing edge belongs to the bar's Get
   started alone. Focus order is unchanged: search → Try links → CTAs. Below 1280 they sit under the
   Try line.
5. **Product theatre** — a straight-on window (#288: no tilt, no glow, no ring) on the container,
   outdented by its 8px padding so the board's frame lands on the text edge; 40px under the Try
   line, all five lanes, its first card row above the 800px fold while the lanes' empty lower part
   crops, as Linear's window does. `role="img"`, `inert` inside. The loop shows Chain Reaction as
   the product does it (#210): approving "Case study" pays the team and moves **the same task** to
   its next stage, funded from the wallet — never "the next card". The header line mirrors the app's
   "{n} tickets need {total} to start" in landing words. Pauses below 50% visibility and when the
   tab is hidden; a board turn it misses is owed and plays once at least half of it is visible
   (#287). "Try it yourself" → `/?demo=board#demo` once L3 renders `#demo`; the **Pause the
   example** toggle sits under the window's leading edge (§2.2 note 5).
6. **Why** — one shared three-column grid; the H2 subtitle is the only place "team-as-a-service" may
   appear (#283). **As built (L4):** the table of §2.2 note 6 on the `--lp-step-bg` step, its h2
   capped at `--lp-measure-title` like every precision-voice h2 (#301 (H)).
7. **How it works** — the 768 arrangement at full width (§2.2 note 7): the steps on their hairline
   spine, the sticky window beside them, one money flow on "Shop relaunch · Product pages" (Design
   £2,000, then Build £1,500; a £5,000 wallet) advancing as each step reaches the reading line —
   held safely, the team at work, review, approval paying the team after the fee and Chain Reaction
   holding the same task's next stage, seven days of clearing, then the withdrawal: at step 6 the
   team's place is passed through (a check, no balance) and the bank holds the net, one sum moving
   (`finance.begin_payout` debits Available as the withdrawal starts; #298 (B)). The window is the
   section's one elevated object; no placeholder art.

**Demo stage to Real numbers**

```text
+- / · 1280 · continued ---------------------------------------------------------------------+
|                                                                                            |
|    SEE IT WORK  #demo                                                           voice P    | (10)
|    See a project run, step by step. Example only. No real money moves.                     |
|                                                                                            |
|    [ Work board ]  Payment protection  Booking  Team pay  See everything Projective does ->|
|    +-----------------------------------------------------------------------------------+   |
|    | New             Ready           In Progress     Review          Completed         |   | (12)
|    | .------------.  .------------.  .------------.  .------------.  .------------.    |   |
|    | |Launch      |  |Homepage    |  |Logo v2     |  |Case study  |  |Brand       |    |   |
|    | |emails      |  |design      |  |£400        |  |£250        |  |colours     |    |   |
|    | |Draft       |  |£2,500      |  |            |  |[ Approve ] |  |£300        |    |   |
|    | '------------'  |Needs       |  '------------'  '------------'  |Team paid   |    |   |
|    |                 |funding     |                                  '------------'    |   |
|    |                 |[[ Pay ]]   |                                                    |   |
|    |                 '------------'                                                    |   |
|    |             +--------------------------------------------------------+            |   |
|    |             | Needs funding. Pay for this stage before work starts.  |            |   |
|    |             +--------------------------------------------------------+            |   |
|    | refused drop: over-damped shake (no bounce) + live-region message  ~1~            |   |
|    | 2 / 1 from 1280 (16 / 9 from 1024), reserved · one fill: [[ Pay ]] (#298 (C))     |   |
|    +-----------------------------------------------------------------------------------+   |
|    Work only starts once it's paid for. Approve, and it moves on.        [ Start again ]   | (13)
|                                                                                            |
|    WAYS TO WORK  #ways-to-work                                                  voice P    | (14)
|    Work the way you want.                                                                  |
|    Pick a single job, an ongoing workflow or a live session.                               |
|                                                                                            |
|    +-------------------------+ +--------------------------+ +--------------------------+   |
|    | [ill 96x96]             | | [ill 96x96]              | | [ill 96x96]              |   |
|    | A single job            | | An ongoing workflow      | | A live session           |   |
|    | One clear piece of work,| | Ongoing work, task by    | | Book time with an expert:|   |
|    | delivered in milestones.| | task, across several     | | one session, a block, or |   |
|    | Each milestone is paid  | | stages.                  | | a seat in a group.       |   |
|    | for as it starts.       | |                          | |                          |   |
|    | Post a single job ->    | | Browse ongoing work ->   | | Browse live sessions ->  |   |
|    +-------------------------+ +--------------------------+ +--------------------------+   |
|    Need just one thing done? Start with a single task: one deliverable, one price.         |
|                                                                                            |
|    Services                                                 <|  |>   See all services ->   | (15)
|    .-----------------.  .-----------------.  .-----------------.  .-----------------.  .:  |
|    | [cover 16:9]    |  | [cover 16:9]    |  | [cover 16:9]    |  | [cover 16:9]    |  .:  |
|    |                 |  |                 |  |                 |  |                 |  .:  |
|    | <Service title> |  | <Service title> |  | <Service title> |  | <Service title> |  .:  |
|    | by <owner>      |  | by <owner>      |  | by <owner>      |  | by <owner>      |  .:  |
|    | from £###       |  | from £###       |  | from £###       |  | from £###       |  .:  |
|    '-----------------'  '-----------------'  '-----------------'  '-----------------'  .:  |
|    Open projects · Ready-made teams · Freelancers  (same rail shape; each hidden < 4)      |
|                                                                                            |
+- band · voice E · solid --lp-warm-bg · serif display h2 -----------------------------------+
|                                                                                            |
|    PAYMENT PROTECTION  #payment-protection                                      voice E    | (16)
|    Money held safely,                                                                      |
|    stage by stage.                              .--------------------------------------.   | (17)
|                                                 |                                      |   |
|    This is payment protection (escrow): when    |  You                                 |   |
|    you pay for a stage, the money is held       |   |  pay for the stage               |   |
|    safely before any work starts.               |   v                                  |   |
|                                                 |  Held safely                         |   |
|    HELD BEFORE WORK STARTS                      |   |  you approve                     |   |
|    Work only starts once the stage is paid      |   v                                  |   |
|    for. Until then, the task can't move into    |  Team paid, minus the 5% fee         |   |
|    work.                                        |   |  clears in 7 days                |   |
|    -----------------------------------------    |   v                                  |   |
|    PAID WHEN YOU APPROVE                        |  Ready to withdraw                   |   |
|    The team is paid when you accept their       |                                      |   |
|    work or approve the stage.                   |  - - - - - - - - - - - - - - - - -   |   |
|    -----------------------------------------    |  Fair Exit at 50% on £2,000: the     |   |
|    A FAIR WAY OUT                               |  team gets £950, you get £1,000      |   |
|    If work stops, end the stage with Fair       |  back, fee-free, when the 48-hour    |   |
|    Exit. The work done sets a floor; you        |  contest window closes               |   |
|    can pick more: 0%, 25%, 50%, 75% or 100%.    '--------------------------------------'   |
|    -----------------------------------------                                               |
|    MISSED SESSIONS · CHECKED BEFORE THEY TAKE ON PROJECT WORK · CLEARS IN 7 DAYS ·         |
|    REFUNDS WITHOUT FEES · EVERY PENNY ON RECORD  (same shape, §4.6)                        |
|                                                                                            |
|    Get help with payments ->    Read the payment protection terms ->                       |
|                                                                                            |
|    THE NUMBERS SO FAR  #numbers                                                 voice E    | (18)
|    Counted from real payments on Projective, as of 17 Oct 2026.                            |
|                                                                                            |
|    £#,###,###                 |  #,###                     |  ## hours                     |
|    Money protected so far     |  Stages delivered          |  Half of approved stages were |
|                               |                            |  approved within this time    |
|                               |                            |  of being paid for.           |
|                                                                                            |
+- band ends --------------------------------------------------------------------------------+
```

11. **Tabs** left, "See everything Projective does" right on the same row; a `?demo=` deep link
    opens the right tab in the server render.
12. **Viewport** 16/9 at the container width; all five lanes visible; drag is the main input; the
    refusal toast sits inside the viewport, never over the page.
13. **Tiles** — three equal cards: "Post a single job" → `/projects?create=1`, the other two to a
    `model=` facet (§2.1 note 14). **As built (L4):** three equal columns of text, not cards, each
    under its schematic mark (`[ill 96x96]` above is a 120×32 inline SVG, §8).
14. **Rails** — four cards and a peek, <| |> for `pointer: fine`; each scroller supports scroll-snap
    and the keyboard, `aria-roledescription="carousel"`. **As built (L4):** a button that has
    reached its end stays focusable; scrolling is instant under either reduced-motion channel.
15. **Text** capped at `--lp-measure`; the diagram column is a static SVG. **As built (L4):** the
    head and the ledger on the left, the rail of stops (real text, §2.1 note 17) beside them, sticky
    while the rows pass, never scroll-linked.
16. **The Fair Exit line** is static and its figures mirror `fn_fair_exit_split` (fee on the earned
    share only); the interactive version lives in V2 and on `/features`.

**For freelancers and teams to footer**

```text
+- / · 1280 · continued ---------------------------------------------------------------------+
|                                                                                            |
|    FOR FREELANCERS AND TEAMS                                                    voice P    | (19)
|    Earn together. Get paid together.                                                       |
|    Join a team or start one. Apply for work as one unit.                                   |
|                                                                                            |
|    PAY THAT SPLITS ITSELF                       .--------------------------------------.   | (20)
|    When a stage is approved, the team's         | EXAMPLE · a £2,000 stage             |   |
|    payment splits into each agreed share.       |                                      |   |
|    -----------------------------------------    | [###########|#########|#########|##] |   |
|    SEE EACH SHARE FIRST · EVERY PENNY ADDS UP   | Owner £570.11    Designer £569.94    |   |
|    -----------------------------------------    | Developer £569.94  Team vault £190.01|   |
|    CLEARS IN 7 DAYS · WORKLOAD LIMITS           |                                      |   |
|    -----------------------------------------    | a still frame of the Team pay demo   |   |
|    AGREE WHO OWNS THE WORK · FREE TO SPLIT ·    '--------------------------------------'   |
|    VERIFIED BY STRIPE  (rows per §4.8)                                                     |
|                                                                                            |
|    Buying, selling and joining teams unlock at 18.                                         |
|    [[ Offer your skills ]]     Find open projects ->                                       |
|                                                                                            |
+- band · voice E · solid --lp-warm-bg ------------------------------------------------------+
|                                                                                            |
|    PRICING  #pricing                                                            voice E    | (21)
|    A 5% fee.                                  .----------------------------------------.   | (22)
|    You pay the price you see.                 | Stage price                            |   |
|                                               | +-----------------------------------+  |   |
|    The fee comes out of the team's payment    | | £ | 2,000                 [-] [+] |  |   |
|    when it's paid out. You pay the stage      | +-----------------------------------+  |   |
|    price, with nothing on top.                | ( £500 )  ( £2,000 )  ( £5,000 )       |   |
|    There's no fee on refunds.                 | -------------------------------------  |   |
|                                               | You pay                     £2,000.00  |   |
|    On a £10.50 stage, the fee is 52p and      | From the team's payment:               |   |
|    the team receives £9.98.                   | Projective fee (5%)          -£100.00  |   |
|                                               | The team receives           £1,900.00  |   |
|                                               | -------------------------------------  |   |
|                                               | Clears in 7 days, then they can        |   |
|                                               | withdraw it. Example only.             |   |
|                                               '----------------------------------------'   |
|                                                                                            |
+- band ends --------------------------------------------------------------------------------+
|                                                                                            |
|    FAQ  #faq                                                                    voice P    | (23)
|    Common                       Is my money safe? (How escrow works)                  -    |
|    questions.                   Projective uses payment protection (escrow). When you pay  |
|                                 for a stage, the money is held safely ...                  |
|    More answers in Help ->      -------------------------------------------------------    |
|                                 Who pays the 5% fee?                                  +    |
|                                 -------------------------------------------------------    |
|                                 What if the work stops halfway?                       +    |
|                                 -------------------------------------------------------    |
|                                 When does the team get paid?                          +    |
|                                 -------------------------------------------------------    |
|                                 Where do refunds go?                                  +    |
|                                 -------------------------------------------------------    |
|                                 Do I need to show ID to hire?                         +    |
|                                 -------------------------------------------------------    |
|                                 How do ready-made teams work?                         +    |
|                                 -------------------------------------------------------    |
|                                 What if a live session doesn't happen?                +    |
|                                                                                            |
|                                      Find your team.                                       | (24)
|                                                                                            |
|                 +--------------------------------------------------------+                 |
|                 | All v | Search teams, services and pro…   [[ Search ]] |                 |
|                 +--------------------------------------------------------+                 |
|                          [ Hire a team ]     Offer your skills ->                          |
|                                                                                            |
+- PublicFooter (existing, unchanged) -------------------------------------------------------+
|    (P) Projective           For helpers       For clients       Explore & learn            | (25)
|    <tagline>                <4 links>         <4 links>         <5 links>                  |
|    [in] [x] [dr] [gh]                                                                      |
|                                                                                            |
|    Stay updated   [ newsletter form, existing island ]          Get set up                 |
|                                                                 <5 links>                  |
|    -------------------------------------------------------------------------------------   |
|    © 2026 Projective. All rights reserved.                      Privacy · Terms · Help     |
+--------------------------------------------------------------------------------------------+
```

19. **For freelancers** — copy left, still frame right; "Offer your skills" is this region's one
    filled primary. **As built (L4):** the head left and the still frame right on one row, then the
    eight points four across under both, then the small print and the calls to action (#301 (D),
    FLAG (j): the frame above draws the points beside the figure). "Offer your skills" is tier 2,
    monochrome — never amber.
20. **The calculator panel** is the one raised object in the pricing band; the results column is
    right-aligned `tabular-nums`. **As built (L4):** the copy and the panel side by side from
    `--bp-lg`; the panel's notes end "Example only." (#301 (E)).
21. **FAQ** — h2 in a narrow left column, the `<details>` list right; answers at `--lp-measure`.
    **As built (L4):** from `--bp-lg`; "More answers in Help" sits under the questions, not in the
    left column as drawn above, so the page's order and the tab order agree (#301 (F)).
22. **Final CTA** — the B7 spotlight over the grid follows a fine pointer (`~1~`), the only motion
    (§2.7); the search keeps its one static contour (#288 retired the B9 glow). **As built (L4):**
    `LandingBackground variant="final"` — its grid rises from the region's foot and its state sits
    on its own host (§3.6, §3.7; #301 FLAG (i)).

**1280 variants and the demo tabs**

```text
+- header bar · signed-in visitor at / (shown the page, never redirected) -------------------+
|   (P) Projective   How it works  Explore  Pricing  Features          [*]   [[ Open app ]]  |
+--------------------------------------------------------------------------------------------+
```

```text
+- hero · suggestions open (typing "brand") -------------------------------------------------+
|                 +--------------------------------------------------------+                 |
|                 | All v | brand|                       [/]  [[ Search ]] |                 |
|                 +--------------------------------------------------------+                 |
|                 | PEOPLE & TEAMS                                         |                 |
|                 | > (o) <Team name>             Team                     |                 |
|                 |   (o) <Person name>           Freelancer               |                 |
|                 | SERVICES                                               |                 |
|                 |   [=] <Service title>         <owner>                  |                 |
|                 | PROJECTS                                               |                 |
|                 |   [=] <Project title>         <owner>                  |                 |
|                 | ------------------------------------------------------ |                 |
|                 | Search Explore for "brand" ->                   Enter  |                 |
|                 +--------------------------------------------------------+                 |
|                 overlays chips, CTAs and the board mock; nothing below moves               |
+--------------------------------------------------------------------------------------------+
```

```text
+- demo viewport · ?demo=payments (V2 Payment protection) · 16:9 ----------------------------+
|    +-----------------------------------------------------------------------------------+   |
|    | A £5,000 project in 3 stages      Try Fair Exit: [ off ] ( 50% ) ( 75% ) ( 100% ) |   |
|    |                                                                                   |   |
|    |    Stage 1 · £1,500          Stage 2 · £2,000           Stage 3 · £1,500          |   |
|    |    Team paid                 Funded                     Needs funding             |   |
|    |                                                                                   |   |
|    |    Held safely -- You approve -- Team paid -- Clears in 7 days -- Withdraw        |   |
|    |    o==============o==============o-------------------o-----------o                |   |
|    |                      ^ scrubber: a slider; arrow keys step it                     |   |
|    |                                                                                   |   |
|    |    Stage 1: the team receives £1,425.00 after the 5% fee. Clearing · 7 days.      |   |
|    +-----------------------------------------------------------------------------------+   |
|    Your money is held safely. The team is paid when you approve.        [ Start again ]    |
+--------------------------------------------------------------------------------------------+
```

```text
+- demo viewport · ?demo=booking (V4 Booking) · 16:9 ----------------------------------------+
|    +-----------------------------------------------------------------------------------+   |
|    | You · London                            The freelancer · New York                 |   |
|    | Tue 21 Oct                              Tue 21 Oct                                |   |
|    |   09:00   [ ]                             04:00   [ ]                             |   |
|    |   15:00   [x] picked                      10:00   [x]                             |   |
|    |   17:00   [ ] taken                       12:00   [ ]                             |   |
|    | --------------------------------------------------------------------------------- |   |
|    | Group session · [ Propose a new time ]   Votes: (o) Thu  (o) Thu  (o) waiting     |   |
|    |                 2 of 3 votes · needs 2 · moves when voting closes                 |   |
|    +-----------------------------------------------------------------------------------+   |
|    Pick a time in your time zone. Moving a group session? Attendees vote. [ Start again ]  |
+--------------------------------------------------------------------------------------------+
```

```text
+- demo viewport · ?demo=splits (V5 Team pay) · 16:9 ----------------------------------------+
|    +-----------------------------------------------------------------------------------+   |
|    | A £2,000 stage is approved: £1,900.00 after the 5% fee                            |   |
|    | (o) Example even split  ( ) Custom split · This team keeps 10% in its vault.      |   |
|    |                                                                                   |   |
|    | [##################|##################|##################|####]                   |   |
|    |  Owner £570.11      Designer £569.94   Developer £569.94  Team vault £190.01      |   |
|    |                                                                                   |   |
|    | Coming soon with Pro Team: a finder's fee, or paying everything into the          |   |
|    | team vault.  (static text)                                                        |   |
|    +-----------------------------------------------------------------------------------+   |
|    Approve a stage and the team's pay splits into each agreed share.    [ Start again ]    |
+--------------------------------------------------------------------------------------------+
```

- **Signed-in bar** — "Open app" (tier 2 structural, the bar's one fill) replaces "Sign in" and "Get
  started". `/home` is untouched.
- **Suggestions** — absolutely positioned under the bar at the same width; `>` marks the
  `aria-activedescendant` row; thumbnails from payload or suggest URLs, falling back to
  `DEFAULT_AVATAR_URL` (`/avatars/profile.png`).
- **V2** — three stages plus a scrubber and a Fair Exit toggle with three tiers, those at or above
  Stage 2's 50% floor (50%, 75%, 100%). The fee comes from the bp the server passes in; the Fair
  Exit split mirrors `fn_fair_exit_split` / `fn_fair_exit_release`.
- **V4** — two time zones (London BST / New York EDT on 21 Oct 2026: five hours apart), one picked
  slot, then a group reschedule round: the host offers ≥ 2 times and never votes; quorum is
  `floor(eligible / 2) + 1` against everyone entitled. External calendar sync is not shown.
- **V5** — "Example even split" / "Custom split" (co_op stakes) through a pure, unit-tested function
  that mirrors `fn_team_split_plan`. The vault rate is a fixed fixture line ("This team keeps 10% in
  its vault."), never a control: the product's payout screen shows it read-only and saves stakes
  only (`PayoutPolicyScreen.island.tsx:121-124, 199-209`). Finder's fee and all-to-the-vault appear
  only as static "Coming soon" text, never as controls; no tax pot.
- **Below `--bp-md`** every demo stacks inside its 4/5 viewport.

### 2.4 `/` at 1600 (wide)

1 char ≈ 16px · content capped at `--lp-maxw` (76rem); the theatre at `--lp-maxw-wide` (90rem)

```text
+- / · 1600 x 900 · guest · dark ------------------------------------------------------------------+
|         (P) Projective   Explore                              [*]   Sign in   (( Get started ))  |
|                                                                .  :  .  :  .  :  .  :  .  :  .   |
|         Hire a ready-made team.                                 .  :  .  :  .  :  .  :  .  :     |
|         Pay one stage at a time.                                  .  :  .  :  .  :  .  :         |
|                                         grid corner and grain run full-bleed  .  :  .  :         |
|         Search for a team that's already formed. Work starts                                     |
|         only once it's paid for. They're paid when you approve.                                  |
|                                                                                                  |
|         +------------------------------------------------+                                       |
|         | All v | Try "motion design"   [/] [[ Search ]] |  [ Hire a team ]  Offer your skills ->|
|         +------------------------------------------------+                                       |
|         Try: UX · Design systems · Figma · Prototyping · Branding                                |
|                                                                                                  |
|        .--------------------------------------------------------------------------------.  ~2~   |
|        | Website refresh · Work board             1 task needs £400 to start [Fund all] |        |
|        | New       1   Ready     1   In Progress 1   Review    1   Completed  1         |        |
|        | .---------.   .---------.   .-----------.   .---------.   .----------.         |        |
|        | |Launch   |   |Logo v2  |   |Homepage   |   |Case     |   |Brand     |         |        |
|        | |emails   |   |Design   |   |design     |   |study    |   |colours   |         |        |
|        | |DRAFT    |   |NEEDS    |   |£2,000     |   |£250     |   |TEAM PAID |         |        |
|        | '---------'   |FUNDING  |   '-----------'   |[Approve |   |£300      |         |        |
|        |               |£400     |                   | and pay]|   '----------'         |        |
|        |               '---------'                   '---------'                        |        |
|        '--------------------------------------------------------------------------------'        |
|         [ || Pause the example ]                          (Try it yourself -> after L3)          |
|========================================== fold @ 900px ==========================================|
|                                                                                                  |
|         WHY IT'S DIFFERENT · HOW IT WORKS · SEE IT WORK (16/9 stage at --lp-maxw)                |
|         as at 1280; text columns keep their 1280 measures                                        |
|                                                                                                  |
|         WAYS TO WORK  #ways-to-work                                              voice P         |
|         +------------------------+ +------------------------+ +------------------------+         |
|         | A single job           | | An ongoing workflow    | | A live session         |         |
|         | Post a single job ->   | | Browse ongoing work -> | | Browse live sessions ->|         |
|         +------------------------+ +------------------------+ +------------------------+         |
|                                                                                                  |
|         Services                                                <|  |>  See all services ->      |
|         .-------------.  .-------------.  .-------------.  .-------------.  .----------.  .:     |
|         | [cover]     |  | [cover]     |  | [cover]     |  | [cover]     |  | [cover]  |  .:     |
|         | <Service>   |  | <Service>   |  | <Service>   |  | <Service>   |  | <Service>|  .:     |
|         | from £###   |  | from £###   |  | from £###   |  | from £###   |  | from £###|  .:     |
|         '-------------'  '-------------'  '-------------'  '-------------'  '----------'  .:     |
|                                                                                                  |
+- band · voice E · solid --lp-warm-bg runs full-bleed; its content stays in the container --------+
|                                                                                                  |
|         PAYMENT PROTECTION · THE NUMBERS SO FAR — as at 1280, text at --lp-measure               |
|                                                                                                  |
+- band ends --------------------------------------------------------------------------------------+
|         FOR FREELANCERS AND TEAMS — as at 1280                                                   |
+- band · voice E · solid --lp-warm-bg ------------------------------------------------------------+
|         PRICING — as at 1280                                                                     |
+- band ends --------------------------------------------------------------------------------------+
|         FAQ · FIND YOUR TEAM (final search) — as at 1280                                         |
+- PublicFooter (existing; its own container) -----------------------------------------------------+
+--------------------------------------------------------------------------------------------------+
```

What changes from 1280:

- **Only the frame grows.** Content caps at `--lp-maxw`: the h1 stays at 72px, the field at its
  measure (742px) with the calls to action beside it, and the FAQ answers and the band text keep
  their 1280 maximums. Measured: h1 at y 159, field 446–506, window from 586, Pause at 858.
- **Full-bleed layers** — the background (the grid's corner, grain, the resting spotlight) and the
  solid band tones; the grid's corner grows with the hero's width.
- **The board window** stays on the container (1232px with its outdent), so the whole board but its
  foot, and **Pause the example**, sit above the 900px fold. Still one `~2~`.
- **Rails** let their scroller bleed past the container's right edge (`.:`); ~4.5 cards; <| |> stay
  aligned to the container.

### 2.5 `/features` at 375 (L5)

> **As built (L5).** The frames in §2.5 and §2.6 are L0's bento of tiles; Decision #288 superseded
> it before L5 was built (static content is never boxed), so `/features` shipped as an editorial
> chapter index. The note after §2.6's frames says what changed; the chapters, their order, their
> anchors, the copy, the header, the final call to action and the "Try it" dialog are as drawn, but
> for the dialog's phone sheet (sized to the demo, #302 (D)) and the held V11 tile (#302 (B)).

```text
+- /features · 375 · guest · dark -------+
|                                        |
| +------------------------------------+ |
| | (P) Projective       Sign in  [=]  | | (1)
| +------------------------------------+ |
|                                        |
|  FEATURES                              | (2)
|  Everything Projective does            |
|  Try each feature with example data.   |
|  No real money moves.                  |
|                                        |
|  ( Find & hire ) ( Run the work ) (.:  | (3)
|                                        |
|  FIND & HIRE  #find-and-hire           | (4)
| .------------------------------------. |
| | [poster 16:10 · Search]            | |
| |                                    | |
| | Search as you type                 | |
| | Search people, teams, services     | |
| | and projects, with suggestions.    | |
| | [ Try it ]          Learn more ->  | |
| '------------------------------------' |
| .------------------------------------. |
| | Team builder                       | |
| | Sketch the team you need, then     | |
| | find teams like it.                | |
| | [ Try it ]          Learn more ->  | |
| '------------------------------------' |
| .------------------------------------. |
| | Services & sessions                | |
| | Book a live session. Your payment  | |
| | is held until 24 hours after it    | |
| | ends.                              | |
| | [ Try it ]          Learn more ->  | |
| '------------------------------------' |
|                                        |
|  RUN THE WORK  #run-the-work           |
|  (same shape: the first tile has a     |
|   poster, the rest are compact)        |
|  Work board · Timeline · Booking ·     |
|  Ways to work · Team room              |
|                                        |
|  MONEY  #money                         | (5)
|  Payment protection · Team pay ·       |
|  Fair Exit & no-shows                  |
|                                        |
|  TRUST  #trust                         |
|  Verification · Files & sharing        |
|                                        |
|  COMING SOON  #coming-soon             | (6)
| .------------------------------------. |
| | [ Coming soon ]                    | |
| | Sell your best work                | |
| | Turn great work into a template    | |
| | you can sell.                      | |
| '------------------------------------' |
|  Connected tools · Tax pot (same)      |
|                                        |
|            Find your team.             | (7)
| +------------------------------------+ |
| | [#v] | Search teams, servi  [[>]]  | |
| +------------------------------------+ |
|  [           Hire a team            ]  |
|          Offer your skills ->          |
|                                        |
+- PublicFooter (existing) --------------+
+----------------------------------------+
```

```text
+- /features · Try it at 375 -> sheet ---+
| +------------------------------------+ |
| | Work board                     [x] | | (8)
| | Every job you post runs on a       | |
| | board. Work starts once it's paid  | |
| | for.                               | |
| | +--------------------------------+ | |
| | | V1 module · 4 / 5 · ~1~        | | |
| | |                                | | |
| | +--------------------------------+ | |
| | [ Start again ]    Learn more ->   | |
| +------------------------------------+ |
+----------------------------------------+
```

### 2.6 `/features` at 1280 (L5)

```text
+- /features · 1280 · guest · dark ----------------------------------------------------------+
|                                                                                            |
|    +----------------------------------------------------------------------------------+    |
|    | (P) Projective   How it works  Explore  Pricing  Features   [*] Sign in [Start]  |    | (1)
|    +----------------------------------------------------------------------------------+    |
|                                                                                            |
|    FEATURES                                                                                | (2)
|    Everything Projective does                                                              |
|    Try each feature with example data. No real money moves.                                |
|                                                                                            |
|    ( Find & hire )  ( Run the work )  ( Money )  ( Trust )  ( Coming soon )                | (3)
|                                                                                            |
|    FIND & HIRE  #find-and-hire                                                  voice P    | (4)
|    +------------------------------------------------------+ +--------------------------+   |
|    | [poster 800x500 · Search as you type]                | | [poster · Team builder]  |   |
|    |                                                      | | Team builder             |   |
|    |                                                      | | Sketch the team you need,|   |
|    |                                                      | | then find teams like it. |   |
|    |                                                      | | [ Try it ] Learn more -> |   |
|    |                                                      | +--------------------------+   |
|    | Search as you type                                   | +--------------------------+   |
|    | Search people, teams, services and projects, with    | | [poster · Services]      |   |
|    | suggestions as you type.                             | | Services & sessions      |   |
|    |                                                      | | Book a live session.     |   |
|    | [ Try it ]   Learn more ->                           | | [ Try it ] Learn more -> |   |
|    +------------------------------------------------------+ +--------------------------+   |
|                                                                                            |
|    RUN THE WORK  #run-the-work                                                  voice P    |
|    +------------------------------------------------------+ +--------------------------+   |
|    | [poster · Work board]                                | | [poster · Timeline]      |   |
|    | Work board                                           | | Timeline                 |   |
|    | Every job you post runs on a board. Work starts once | | Zoom out to months or in |   |
|    | it's paid for.                                       | | to days.                 |   |
|    | [ Try it ]   Learn more ->                           | | [ Try it ] Learn more -> |   |
|    +------------------------------------------------------+ +--------------------------+   |
|    +--------------------------+ +--------------------------+ +--------------------------+  |
|    | [poster · Booking]       | | [poster · Ways to work]  | | [poster · Team room]     |  |
|    | Booking                  | | Ways to work             | | Team room                |  |
|    | Pick a time in your time | | See how a task, a job,   | | Chat and share files in  |  |
|    | zone.                    | | ongoing work and a       | | one room.                |  |
|    |                          | | session each run.        | |                          |  |
|    | [ Try it ] Learn more -> | | [ Try it ] Learn more -> | | [ Try it ] Learn more -> |  |
|    +--------------------------+ +--------------------------+ +--------------------------+  |
|                                                                                            |
|    MONEY  #money                                                                voice E    | (5)
|    +------------------------------------------------------+ +--------------------------+   |
|    | [poster · Payment protection]                        | | [poster · Fair Exit]     |   |
|    | Payment protection                                   | | Fair Exit & no-shows     |   |
|    | Pay for each stage before it starts. The team is     | | If work stops, end the   |   |
|    | paid when you approve.                               | | stage fairly.            |   |
|    | [ Try it ]   Learn more ->                           | | [ Try it ] Learn more -> |   |
|    +------------------------------------------------------+ +--------------------------+   |
|    +-----------------------------------------------------------------------------------+   |
|    | [poster · Team pay]                                                               |   |
|    | Team pay — watch a stage payment split into each member's agreed share.           |   |
|    | [ Try it ]   Learn more ->            (full row: the currency tile is HELD, #281) |   |
|    +-----------------------------------------------------------------------------------+   |
|                                                                                            |
|    TRUST  #trust                                                                voice E    |
|    +---------------------------------------+ +-----------------------------------------+   |
|    | [poster · Verification]               | | [poster · Files & sharing]              |   |
|    | Verification                          | | Files & sharing                         |   |
|    | Stripe checks ID and bank details     | | Program files like .exe are refused.    |   |
|    | before anyone takes paid project      | |                                         |   |
|    | work.                                 | |                                         |   |
|    | [ Try it ]   Learn more ->            | | [ Try it ]   Learn more ->              |   |
|    +---------------------------------------+ +-----------------------------------------+   |
|                                                                                            |
|    COMING SOON  #coming-soon                                                               | (6)
|    +-------------------------+ +--------------------------+ +--------------------------+   |
|    | [ Coming soon ]         | | [ Coming soon ]          | | [ Coming soon ]          |   |
|    | Sell your best work     | | Connected tools          | | Tax pot                  |   |
|    | Turn great work into a  | | Link the tools your team | | Set money aside for tax  |   |
|    | template you can sell.  | | already uses.            | | automatically.           |   |
|    +-------------------------+ +--------------------------+ +--------------------------+   |
|    static and muted: no Try it, no hover motion, no Learn more                             |
|                                                                                            |
|                                      Find your team.                                       | (7)
|                 +--------------------------------------------------------+                 |
|                 | All v | Search teams, services and pro…   [[ Search ]] |                 |
|                 +--------------------------------------------------------+                 |
|                          [ Hire a team ]     Offer your skills ->                          |
|                                                                                            |
+- PublicFooter (existing, unchanged) -------------------------------------------------------+
+--------------------------------------------------------------------------------------------+
```

```text
+- /features · Try it -> DemoHost in a Dialog (packages/ui/overlay, styled lp-) -------------+
| page behind: scrim; the background and every poster are paused                             |
|                                                                                            |
|       +----------------------------------------------------------------------------+       |
|       | Work board                                                          [x]    |       | (8)
|       | Every job you post runs on a board. Work starts once it's paid for.        |       |
|       | +------------------------------------------------------------------------+ |       |
|       | | the same V1 module as the landing stage · 16 / 9 · ~1~                 | |       |
|       | |                                                                        | |       |
|       | +------------------------------------------------------------------------+ |       |
|       | [ Start again ]                                          Learn more ->     |       |
|       +----------------------------------------------------------------------------+       |
+--------------------------------------------------------------------------------------------+
```

1. **The same LandingShell pill**; "Features" carries `aria-current="page"`; the other links point
   at `/#how-it-works`, `/#pricing` and `/explore`.
2. **The page's one h1** with SSR description text. JSON-LD: WebPage plus an ItemList of the
   features.
3. **Chapter nav** — anchor chips, sticky under the bar from `--bp-md`, one sideways row below it.
   `?section=<slug>` scrolls to a chapter and focuses its h2. Real links, so they work with no JS.
4. **Bento at 1280** — three columns, each chapter's lead tile spans two. Find & hire: V8 2×2 with
   V11 and V13 stacked. Run the work: V1 (2) + V3; then V4 · V9 · V6. Each tile: a poster
   (`placehold.co/800x500?text=<Feature>` until real captures), a title, one line from §4.12, "Try
   it" (tier 4 outlined) and "Learn more" (→ `/help` until P2's article exists). At 375 only each
   chapter's first tile shows its poster.
5. **Money** (voice E) — V2 (2) + V12; V5 takes the full row because **V10 is held** (#281: rates
   are seed-only and "locked at funding" is false). Trust: V16 + V7; V7 never says "virus-checked".
6. **Coming soon** — V14, V15 and the tax pot: static, muted, a "Coming soon" lifecycle label (a
   permitted container), no Try it, no motion, no brand names.
7. **The page ends** with the same final CTA and a HeroSearch instance (on `/features` that instance
   takes the `/` shortcut, being the page's only search; #282).
8. **DemoHost** reuses L3's host and demo modules inside `Dialog` (Decision #171), styled `lp-`:
   focus trapped, Esc closes, focus returns to the "Try it" that opened it; a full-height sheet at
   375; the chunk loads on "Try it"; while open, the demo is the page's only `~1~`.

**What changes at 768 and 1600** (no separate frames):

- **768** — the bento drops to two columns; each chapter's lead tile takes the full row and the rest
  pair up beneath it; the chapter nav turns sticky under the bar (from `--bp-md`); every tile keeps
  its poster; the DemoHost dialog is a centred panel at the 4/3 demo ratio.
- **1600** — as at 1280: content capped at `--lp-maxw`, tile measures unchanged; the background runs
  full-bleed past the container, exactly as on `/` (§2.4).

**As built (L5) — the chapter index that replaced the bento (#288; review #302).**

- **No tiles.** Each chapter is a section: its two-digit number in the section-header register, its
  display h2 (weight 500; Money and Trust in the serif on the warm band's solid tone, their number
  in the warm ink, the two bands joined by one hairline), then its features as rows of plain text,
  one hairline between rows — the h3, the §4.12 line, any small print (V13's), then the controls. No
  row has a box, a shadow or a poster: the only outline a row carries is its "Try it"'s (tier 4),
  and the other outlined things on the page are the chapter stills' windows and the final call to
  action's search and buttons. Notes 4 and 5's spans are moot: with V10 held, Money is simply three
  rows, and with V11 held (#302 (B)), Find & hire is two.
- **One still per chapter that has one, not a poster per tile.** A chapter's picture sits in the
  demo stage's own window, always a real component over L3's fixtures (`role="img"`, `inert`): the
  Booking demo's opening picture for Find & hire (beside "Services & sessions"), the Work board's
  real kanban for Run the work and the Payment protection demo's opening picture for Money. Trust
  (no capture of the verification flow yet) and Coming soon print their rows beside their head
  instead (#302 (C) retired the two `placehold.co` stills, a grey slab in a product window reading
  as a wireframe mock). Below 40rem of window the payments still keeps its five stops as a wrapped
  row, and below 60rem the board still fades out at its trailing edge, so no lane ends in a sliced
  card.
- **1280 and 1600** — two columns per chapter from `--bp-lg`, four to seven: the head and the rows
  on the left, the still on the right, pinned beside the rows as they scroll; a chapter with no
  still has its rows beside its head. The ratio keeps the still's window clear of the demos' 40rem
  step at each reference width (about 34rem at 1024px, 44rem at 1280px, 46rem at 1600px; #302),
  where L5's five to seven left it at 40.3rem at 1280px and the dyslexic face ran the payments stops
  together.
- **768** — one column: the head, the still, the rows; the chapter navigation pinned under the bar
  from `--bp-md`, on the canvas's solid tone with one hairline. Every control under it keeps clear
  of the pinned chrome when focus scrolls the page (WCAG 2.4.11).
- **375** — as at 768, the chapter navigation one sideways row that is not pinned. "Try it" opens a
  bottom sheet sized to the demo, up to the screen's height — **a departure from frame (8)'s
  full-height sheet (#302 (D), FLAG):** a full-height sheet would sit empty under the demo's 3 / 4
  window.
- **Unchanged** — note 1 (Features carries `aria-current="page"` in the bar and the sheet), note 3
  (`?section=` lands on its chapter once and focuses its h2; real links with no JavaScript — and
  since #302 the navigation's marker follows the chapter the reader is in), note 6 (Coming soon
  static, no control, no motion), note 7 (the page's only search takes `/`) and the rest of note 8
  (the dialog: focus trapped, Escape, focus back to its "Try it", only that demo's chunk loaded, on
  the press). "Learn more" links only to a help article that exists (§0 "L5 delivered"), never to
  `/help` in its place; "Try it" renders only on the four demo rows.

### 2.7 Animation budget (at most two moving things in any viewport)

| Viewport state                                                                                                   | `~1~`                                                                                                                       | `~2~`                                                                   | Held still                                                                            |
| :--------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------- | :------------------------------------------------------------------------------------ |
| Hero, first paint (about 0.6s, once)                                                                             | The headline's blur-fade (CSS, §3.6)                                                                                        | The typewriter, if its first turn begins                                | Everything else is final at first paint                                               |
| Hero at rest, ≥ `--bp-md`                                                                                        | Background: the B7 spotlight, following a fine pointer only (B1 retired by #288)                                            | The hero timeline: typewriter and board loop take turns, never together | The search field (a static contour; B9 retired by #288)                               |
| Hero, search focused                                                                                             | Background                                                                                                                  | None (the field's contour changes colour, never position)               | Typewriter gone while typing; board loop paused                                       |
| Hero, suggestions open                                                                                           | Background                                                                                                                  | None                                                                    | Board loop paused under the panel                                                     |
| Hero, paused by the visitor (≥ `--bp-md`)                                                                        | Background only                                                                                                             | None                                                                    | Typewriter shows the static placeholder; board loop holds its current frame           |
| Hero at rest, < `--bp-md`                                                                                        | None (no fine pointer: the background is still)                                                                             | Typewriter                                                              | Board poster (static by design)                                                       |
| How it works, scrolling (from `--bp-md`)                                                                         | The sticky window's step: a cross-fade at `--lp-dur-base`; coins, fills and clearing days follow the scroll where supported | None                                                                    | Spotlight paused (hero offscreen); board loop paused (< 50% visible)                  |
| Demo stage                                                                                                       | The active demo, while an interaction plays                                                                                 | "Team paid" burst, at most once per interaction                         | Background (static below the hero)                                                    |
| Ways to work, rails, protection, numbers, for freelancers, pricing, FAQ (every section after the demo; #301 (G)) | None                                                                                                                        | None                                                                    | No autoplay, no count-up; the calculator updates instantly                            |
| Final CTA                                                                                                        | B7 spotlight (pointer only, from `--bp-md`)                                                                                 | None                                                                    | Grid and grain (static)                                                               |
| `/features`, browsing                                                                                            | None                                                                                                                        | None                                                                    | Posters and chapter nav (static)                                                      |
| `/features`, dialog open                                                                                         | The open demo                                                                                                               | None                                                                    | The page behind (paused)                                                              |
| Reduced motion (either channel)                                                                                  | None                                                                                                                        | None                                                                    | Everything: the headline paints final, static grid, poster board, frame-stepped demos |

WCAG 2.2.2: the headline's reveal runs once, for about 0.6 seconds, and never under either
reduced-motion channel; the spotlight moves only with the pointer; the hero timeline stops after one
cycle per example and on any interaction with the hero. That timeline (up to six typewriter examples
taking turns with a board loop of `--lp-dur-demo` steps and `--lp-dur-demo-hold` pauses) runs well
past 5 seconds beside other content, so from `--bp-md` a visible **Pause the example** toggle
(`aria-pressed`, outside the inert theatre, drawn in the 768 / 1280 / 1600 frames) stops both the
typewriter and the board loop until pressed again. Below `--bp-md` the theatre is a static poster
and the typewriter is the only hero motion; its whole run is capped at 5 seconds, after which the
static placeholder shows, so no control is needed there.

### 2.8 Hero overhaul (#288)

#288 (D) asked for competing hero variants, screenshotted and judged against the owner's brief and
references, one kept and the comparison recorded here. **The Precision hero won and is the hero**
(finalized 2026-10-19). The frames in §2.1–§2.4 are its frames.

**The comparison.** Three compositions were built on one shared base (below) as server-chosen
variants and shot at 320, 375, 768, 1024, 1280, 1366, 1440 and 1600 in both modes, with the
suggestions open, in the dyslexic face, at high contrast, under both reduced-motion channels, under
WCAG 1.4.12 text spacing, a German-length headline and 200% zoom. Three judges scored them 1–10
against the brief, the seven references and the overhaul rubric (anti-slop, search primacy,
hierarchy, product truth, fold composition, mode parity, robustness, distinctiveness).

| Variant                                      | Thesis                                                                                                                                                                                   | Judge 1 (brief) | Judge 2 (conversion) | Judge 3 (robustness) | Tally           |
| :------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------- | :------------------- | :------------------- | :-------------- |
| Monumental — "the words are the picture"     | Patreon scale: a four-phrase stack, 44 → 110px at −0.04em and 0.96 leading; the search beneath it, the subline and calls to action beside the short last lines; the board below the fold | 6.5             | 5                    | 4                    | 15.5 · 0 wins   |
| Editorial — "a calm first page"              | A 32 → 52px serif at 400 under a kicker, column guides behind, a 36rem search, the board peeking on a solid band                                                                         | 4.5             | 7                    | **8**                | 19.5 · 1 win    |
| **Precision — "the product is the picture"** | A 40 → 72px sans at 500, the search under the subline, the real kanban straight-on in a window rising into the first viewport                                                            | **8**           | **8**                | 6                    | **22 · 2 wins** |

**Why Precision.** It is the only variant whose first viewport shows what the platform is: at 1280,
1366, 1440 and 1600 the real board, with its lifecycle statuses and "1 task needs £400 to start",
arrives with the promise — the payment-protection proof beside the headline, as Linear and Attio
stage their product. It puts the search first most consistently (the widest control, the region's
one fill, nearest the headline, the typeahead whole above the fold at 1280 × 800), its scan path is
a clean F with DOM, tab and visual order in agreement (as judged; from 1280 the finalized row reads
as two groups, "Focus order from 1280" below), and its light mode is designed rather than inverted.
Its weaknesses were fixable: sentences that shared a line at 320 and in the dyslexic face, calls to
action floating 220px from the field, a hero compressed under the bar, a duplicated field height, a
cramped 375 poster, and no production-build measurement.

**Why not the others.** _Monumental_ is the most memorable and the truest answer to "extremely
large", but at 1024 and up its first viewport holds no product, the search sits 74% down a 1280 ×
800 screen (the typeahead clamps to one or two results), its cqi-only sizing fails text spacing, a
longer translation and zoom, and its calls to action sit above-right of the search, so focus order
and visual order disagree. _Editorial_ passed every robustness test, but its serif display was set
at 400 against #288 / §A.4's 500 (the shared editorial register now follows #288: §3.4 sets it at
`--fw-medium`), the serif stack renders a different face on each platform, the 52-over-20 scale
reads as a docs page, the right half of the hero is empty, and its kicker repeats "ready-made team".
Its robustness findings were shared-base defects, fixed here for the winner.

**What finalizing changed** (the judges' must-fix items and the grafts taken):

- **Sentences never share a line.** Each `.lp-hero__line` is a block at every width and each
  `.lp-hero__phrase` an inline box, so a sentence that does not fit breaks between its phrases first
  and a phrase wider than the column wraps inside itself (`overflow-wrap: anywhere`), replacing the
  hard `nowrap` that clipped under 1.4.12 text spacing and translation. 320px reads "Hire a /
  ready-made / team. / Pay one stage / at a time."; the dyslexic face at 375 "Hire a / ready-made
  team. / Pay one stage / at a time." (from Monumental).
- **One measure.** From `--bp-md` `.lp-hero__top` is a grid whose first column is `fit-content` to
  the h1, so the field ends where "team." ends (549 / 644 / 739 / 742px at 768 / 1024 / 1280 /
  1600); the subline and the calls to action span the flexible track and never widen it. From 1280
  the calls to action sit beside the field, 32px after it and centred on its height; below 1280
  under the Try line (Editorial's grouping), so the trailing edge belongs to the bar's Get started
  alone. From 1280 the measure stops at two thirds of the row, so the dyslexic face still leaves
  room.
- **Focus order from 1280 (accepted, review 2026-10-19).** The row is two groups side by side: the
  search with its Try line under it (one `.lp-hero__find` element), then the calls to action beside
  the field. DOM and tab order finish the search group first — Search, the five Try links, then
  "Hire a team" and "Offer your skills" up and to the right. Moving the calls to action between the
  field and the Try line in the DOM would match a row-by-row reading at 1280 but break the order
  below it, where the Try line sits directly under the field and the calls to action under the Try
  line: one DOM order cannot match both, and the Try line belongs to the search it feeds. This
  differs from Monumental's defect, whose calls to action sat above the search they followed in the
  DOM.
- **Air under the bar.** From `--bp-lg` the hero's top follows the viewport's height (80px under the
  bar on an 800px screen, was 56; 95px at 900; never under 56px), the subline sits 48px above the
  search, and the window crops at the fold on an 800px screen — only the lanes' empty lower part.
- **Calm canvas.** The base grid keeps to the hero's top-right corner (it fades out before the
  headline's longer line and before the window), the spotlight rests there (`--lp-spot-x: 88%`), and
  the lit grid is drawn only while the spotlight follows a pointer — the one flourish across the
  whole hero (from Monumental).
- **One field height.** `--lp-field-h` (56px, 60px from `--bp-md`) sizes `.lp-search` and the calls
  to action that centre beside it; no variant-local `--lp-*` token remains.
- **Short screens.** The suggestions panel ends above the visual viewport's foot and scrolls, with
  the "Search Explore for …" row pinned at its foot (1366 × 657: 176px of panel, the escape row in
  view). The panel's `scroll-padding-block-end` is that row's height, so an option the arrow keys
  bring into view stops above the pinned row rather than under it (WCAG 2.4.11; review 2026-10-19).
  Its edge is `--lp-shadow-panel`, a `--lp-hair-strong` ring, so the white panel parts from the
  white window it opens over.
- **Dyslexic face.** The overlay's own display size (36 / 49 / 68 / 68px), no tracking, 1.2 leading,
  no H hang, and the subline at `--measure`, balanced, so it never rags.
- **The 375 poster.** The board scrolled to its Ready lane at about 1.7 lanes, so the "Needs
  funding" tag and the price hold one line, and the money line takes its own line under the board's
  name with Fund all after it, clear of the trailing fade.
- **The wordmark.** Its clipped span gets its own 1.35 leading, so the "j" of "Projective" keeps its
  descender at every width and zoom.
- **No eyebrow.** The h1 already says "ready-made team"; the eyebrow is not rendered (§4.1 marks it
  optional), so a screen reader no longer hears it twice.
- **Mobile rhythm.** 24px under the bar at 375 (was 32) and 24px between the subline and the search:
  the field sits at y 370 on a 375-wide phone.
- **A shorter reveal.** Measured on the production build, the headline's largest word is the desktop
  LCP element and counts once its blur-fade ends; at 700ms per word and a 45ms stagger LCP landed
  0.97–1.05s after FCP. At 440ms and 20ms (the last word lands at 0.62s) it lands 0.52–0.72s after,
  inside the 800ms gate.
- **Scaffolding deleted.** `core/hero-variant.ts` (+ test), `styles/hero-variants/`,
  `data-hero-variant` and the development-only `?hero=` switch are gone; the Precision rules live in
  `lp-theme.css` (tokens), `lp-shell.css` (the copy's type) and `lp-hero.css` (the composition).

**The final hero.**

| Part              | Register / tier                                   | Spec                                                                                                                                                                                                                                                                               |
| :---------------- | :------------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| h1                | Display                                           | `--lp-fs-hero` `clamp(2.5rem, 1.6rem + 3.6vw, 4.5rem)`: 40 / 53 / 72 / 72px · `--lp-font-display` at `--fw-medium` · −0.035em · leading 1.02 · hung −0.06em · two sentences, one per line, broken between phrases first · dyslexic 36 / 49 / 68 / 68px at 1.2, tracking 0, no hang |
| Subline           | Body                                              | `--lp-fs-body-lg` 17 / 18 / 19.5 / 20px at 1.7 · `--lp-text-2` · at most 56ch, balanced · 16px under the h1 (24 from `--bp-md`), 24 / 32 / 48px above the search (375 / 768 / 1024 up)                                                                                             |
| Search field      | The hero's one full contour                       | `--lp-field-h` 56 / 60px · 12px radius · 1px `--lp-field-edge` · full width below `--bp-md`, the h1's measure from it                                                                                                                                                              |
| Search submit     | Tier 3 brand (`lp-btn--brand`)                    | `#007680` on `#EBFDFF`, inset 4px, 8px corners · icon-only below `--bp-md`, "Search" from it · **the hero's one fill**                                                                                                                                                             |
| Try line          | Meta                                              | 14px underlined links between middots · three terms below `--bp-md`, five from it · 12px under the field                                                                                                                                                                           |
| Hire a team       | Tier 4 outlined                                   | 44px, `--lp-hair-strong` contour · beside the field from 1280, centred on `--lp-field-h`; under the Try line below                                                                                                                                                                 |
| Offer your skills | Text link                                         | Underlined, drawn chevron · per-viewer label and target (§4.1)                                                                                                                                                                                                                     |
| Window            | Static picture (no contour)                       | `--lp-window` · 8px padding · 12 / 16px radius, the frame's 4 / 8px concentric · `--lp-shadow-window` · outdented 8px so the board's frame lands on the text edge · 48px under the Try line (40 from `--bp-lg`) · frame fixed at `--lp-theatre-h`                                  |
| Pause the example | Tier 5 ghost, meta size                           | Under the window's leading edge; "Try it yourself →" joins it at the trailing edge with L3                                                                                                                                                                                         |
| Header            | Tier 2 structural (Get started), tier 5 (Sign in) | The bar's one fill; transparent at the top once hydrated, glass with one hairline once scrolled                                                                                                                                                                                    |
| Background        | —                                                 | Solid `--lp-bg` · B7 grid ruled from the bar's bottom edge and kept to the top-right corner · the spotlight resting there · the lit grid only while a pointer leads it · B10 grain                                                                                                 |
| Motion            | —                                                 | The h1's blur-fade (440ms a word, 20ms stagger, from first paint, none under either reduced-motion channel) · the typewriter and the board loop on one timeline · press `scale()`; nothing else moves                                                                              |

**Measured fold positions** (dev server, the round-3 frames): 1280 × 800 — h1 144–290, subline
314–380, field 429–489 with the calls to action beside it, Try 501–529, window from 569 (its bar,
lane headers and first card row above the fold); 1600 × 900 — h1 159, field 446, window 586, Pause
858; 1024 × 768 — field 402, calls to action 527, window 611; 768 × 1024 — h1 102, field 328, calls
to action 452, window 544, Pause 816; 375 × 812 — h1 80 (four lines), field 370, calls to action
490, poster 582 (the Ready card's tag above the fold); 1366 × 657 — field 409–469, the open panel
477–653.

**Production build** (`deno task build`, the built server answering in-process; Chrome headless; two
runs each):

| Viewport          | FCP       | LCP element                     | LCP − FCP | CLS |
| :---------------- | :-------- | :------------------------------ | :-------- | :-- |
| 1280 × 800, light | 236–292ms | the h1's "ready-made" (`#hero`) | 616–720ms | 0   |
| 1280 × 800, dark  | 596–668ms | the h1's "ready-made"           | 552ms     | 0   |
| 1366 × 768, light | 244–264ms | the h1's "ready-made"           | 652–668ms | 0   |
| 375 × 812, light  | 248–252ms | the subline (`p.lp-lead`)       | 0         | 0   |
| 375 × 812, dark   | 232–272ms | the subline                     | 0         | 0   |

With the same reveal tokens 1440 × 900 and 1600 × 900 measured 632–720ms. The budget script on the
same build: landing-owned initial JS 19.8 kB of 60 (25.2 kB at L2, before the constellation's code
left), the hero island's own weight 19.3 of 20 kB, the theatre's 3.9 of 12, every landing lazy chunk
under 35 kB; page totals 140.3 kB for a guest and 144.5 kB signed in. The app baseline reads 111.2
kB against its 109.8 kB pin: over since main was merged into the track (`5494eafb` grew the client
entry and `_app` islands); no landing file is in that graph (§9 row 32).

No JavaScript: the same composition at first paint (the h1, the real `GET /explore` form, the calls
to action beside the field at 1280, the board window, no "/" hint), no horizontal scroll at 1280 or
375. The header's swap of "Get started" for the menu button below `--bp-md` used to shift
`.lp-header__actions` by 0.0022 at 375 as the island hydrated (Chrome counts it with no input; only
touch emulation marked it as following input). The server now renders the menu button and
`@media (scripting: enabled)` shows it from the first paint, so the 2026-10-19 review measured no
shift above 0.0001 at 375, with or without touch emulation (the session sum, 0.00001–0.00002, is the
typewriter caret); without scripting the bar keeps "Get started" and no button. The LCP element is
the h1's largest word on desktop and the subline on a phone (§2.1 and §2.3, note 2).

**Flag for the owner — the amber family in the first viewport.** The overhaul's acceptance list said
"no amber anywhere in the first viewport"; judge 2 measured the board's **Needs funding** tag (the
product's `--warning` role mixed 70% toward `--on-surface`, about `rgb(149 99 9)` in light) inside
the first viewport from 768 to 1600 (y ≈ 734 at 1280 × 800). It is a lifecycle status (§B.11.3)
drawn the product's way by #288 (G), not a tier-1 amber control, and no `--lp-amber` renders on the
page. The build keeps it and lists it in §9 row 31 rather than deciding silently; keeping it below
the fold would push the window under the fold with it.

**Shared base (delivered 2026-10-18).** Every variant built on it, so the judges compared only what
differed:

- **Retired** (#288 supersedes #284 (3)): the B1 constellation, WebGL2 and SVG alike
  (`core/constellation*.ts`, `core/shaders/`), its quiet-zone measurement, the B9 glow ring, its
  halo and `@property --lp-ring-angle`, the light canvas's alpha washes (`--lp-canvas-paint`), the
  theatre's tilt and teal glow, the mono eyebrow, the chip row and the tonal button.
- **Background.** A solid `--lp-bg`; the B7 grid in integer cells (48px, 64px from `--bp-md`) whose
  origin is the content container's left edge (`--lp-grid-origin`, resolved in the hero's own
  container units); a neutral spotlight (white at 3.5% in dark, none in light, where it shows only
  as the lit grid); static grain. The gate is `static | spotlight` (§3.6).
- **Search.** One honest contour, the hero's only one: a 12px radius, a solid surface and a 1px
  `--lp-field-edge` (≥ 3:1 against the canvas and the field); rest, hover and focus move only the
  border colour and the shadow, and the open panel keeps the focus state. The submit is tier 3
  (`lp-btn--brand`: the product's `#007680` on `#EBFDFF`), inset 4px so its 8px corners run
  concentric. A long typewriter example fades at the field's end. The panel's group labels take the
  section-header register, its metadata the meta register.
- **Registers** (§3.4, §A.4). Display at `--fw-medium`, never bold; the section header in the body
  sans (12px, 600, uppercase, `--tracking-wide`, `--lp-text-2`); the lead at 1.7 leading on 56ch;
  meta in the body face with `tabular-nums`; button labels at `--fw-medium`, so no control outweighs
  the headline.
- **Buttons** (§B.8.1, #288 (E)). Tier 1 `lp-btn--accent` (amber, only where money moves: L3's Pay
  and Approve and pay), tier 2 `--structural` (Get started, Open app, the sheet's Get started), tier
  3 `--brand` (the hero Search), tier 4 `--outlined` (Hire a team, the sheet's Sign in), tier 5
  `--ghost` (Sign in, Pause the example). The hero holds one fill, the header one; no tier-1 amber
  control renders on the page while L3 is unbuilt.
- **Headline reveal.** The h1 is server-rendered word by word (`.lp-word[data-lp-w]` inside
  `.lp-hero__phrase` inside `.lp-hero__line`) with real spaces between the spans, so its text stays
  the one sentence pair, with no `aria-label` and nothing hidden. A CSS blur-fade (12px blur, 16px
  rise) starts at first paint; under either reduced-motion channel no animation is declared, so the
  words paint final.
- **"Try:" line.** Underlined text links on one wrapping meta line, separated by middots; three
  terms below `--bp-md`. It supersedes #287's chip-row geometry; the markup and the links are
  unchanged.
- **Layout.** `.lp-hero__top` wraps the copy, the search group and the calls to action; the theatre
  stays the section's last child. Left-aligned at every width, with asymmetric gaps.
- **Header.** A full-width bar (3.5rem, 4rem from `--bp-md`) with its content on the hero's
  container: the brand and the nav at the leading edge, the actions at the trailing edge;
  transparent at the top once hydrated, glass with one bottom hairline once scrolled.
- **Theatre.** A straight-on window (`--lp-window`, `--lp-shadow-window`, no ring) whose board frame
  is fixed at the loop's tallest frame plus `--space-2` (`--lp-theatre-h`: 236px measured, two cards
  in a lane); the bar reads "Website refresh · Work board" in the product's type; Pause the example
  is a ghost at the meta size under the window's leading edge, with a drawn pause or play glyph.
- **Where the base departs from the overhaul spec.** (a) The gate keeps the Save-Data, memory and
  core-count gates (and the coarse pointer) for the spotlight too, as the brief's device-throttling
  rule lists them. (b) The brand fill's boundary is gated at 3:1 in all four states and its label at
  4.5:1 (gate 12), since the pair is the product's invariant `--primary`: dark HC measures 3.55 and
  5.13, under the landing's 4.5 / 7 HC floors. (The base's third departure, a wrapping card foot on
  the poster, is fixed above.)

---

## 3. Token sheet (`--lp-*`)

Lives in `features/landing/styles/lp-theme.css` (L1), scoped to `:is(.lp-root, .lp-portal)`. **34
audited rows (248 measured values across the four mode/contrast states) pass; one row is info-only**
— dark, light, dark high-contrast (HC) and light HC, each measured against the worst case of the
effect stack (spotlight, lit grid line and grain together; §3.3 states the grain model). L0 counted
34 rows and 236 values and L1 added the transparent header pill; #288 removed the wash, halo, node
and ring rows and added the search field's edge and the brand pair. The §3.3 table is generated from
the stylesheet by `features/landing/core/lp-contrast.ts`, and `core/lp-theme.contrast.test.ts` fails
any cell below its floor and any published cell that no longer matches the sheet (± 0.01), so the
table cannot drift.

### 3.1 Type families and font loading

The app ships no webfont (`packages/ui/styles/index.css:169-171`, `:241`; `DESIGN_SYSTEM.md:440`),
`apps/web/static/fonts/` does not exist, and CSP is `font-src 'self' data:`
(`apps/web/utils/csp.ts:79`). The landing therefore uses **system stacks only**: zero bytes, no
swap, no CLS, no CSP change. A self-hosted OFL face is an owner decision not taken (§9).

| Token               | Value                                                                                                                                      | Resolves to                                                                                                                   |
| :------------------ | :----------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------- |
| `--lp-font-display` | `"Segoe UI Variable Display", "Segoe UI Variable", var(--font-sans)`                                                                       | Windows 11: Segoe UI Variable (optical size follows font size). macOS: SF Pro Display. Android: Roboto.                       |
| `--lp-font-serif`   | `ui-serif, "Iowan Old Style", "Sitka Display", "Sitka", "Sitka Text", Charter, "Bitstream Charter", Cambria, Georgia, "Noto Serif", serif` | Safari: New York. Chrome on macOS: Iowan Old Style. Windows: Sitka. Android: Noto Serif. Linux: Charter or the default serif. |
| `--lp-font-body`    | `var(--font-sans)`                                                                                                                         | The product UI's own face, so the board mock matches.                                                                         |
| `--lp-font-mono`    | `ui-monospace, "SF Mono", "Cascadia Mono", var(--font-mono)`                                                                               | Cascadia Mono before Cascadia Code (no ligatures); always `font-variant-ligatures: none`.                                     |

- The serif display is set at `--fw-medium` like every display (#288, §A.4); a listed serif with no
  500 master renders its 400 by CSS weight matching, never a synthesized bold. No serif for figures
  (Georgia has only old-style numerals): figures use the display sans with
  `tabular-nums lining-nums`.
- Weight fallbacks are acceptable: Android Roboto has no 600 (renders 700); Windows 10 static Segoe
  UI has no 500 (renders 400).

### 3.2 Palette (name | dark | light | purpose)

**Canvas and surfaces** (all solid)

| name             | dark                         | light                        | purpose                                                                                                        |
| :--------------- | :--------------------------- | :--------------------------- | :------------------------------------------------------------------------------------------------------------- |
| `--lp-bg`        | `#07090A`                    | `#F6F8F8`                    | Page canvas                                                                                                    |
| `--lp-surface-1` | `#0D1012`                    | `#FFFFFF`                    | Raised: search field, cards, typeahead panel, sheets                                                           |
| `--lp-surface-2` | `#13171A`                    | `#F2F5F6`                    | Inside a raised surface: stage body, kanban column, rail tile                                                  |
| `--lp-surface-3` | `#1A1F23`                    | `#E9EDEF`                    | Hover or selected fill, active tab                                                                             |
| `--lp-window`    | `#13171A`                    | `#FFFFFF`                    | The theatre's window: one measurable tone step off the canvas (#288)                                           |
| `--lp-step-bg`   | `#0D1012` (`--lp-surface-1`) | `#F2F5F6` (`--lp-surface-2`) | The neutral region step (Why it's different): one solid tone off the canvas, never the white window (#301 (H)) |

**Text**

| name          | dark      | light     | purpose                                                                 |
| :------------ | :-------- | :-------- | :---------------------------------------------------------------------- |
| `--lp-text`   | `#EEF1F2` | `#101417` | Headings and primary text. Allowed on glass.                            |
| `--lp-text-2` | `#C6CED2` | `#3E484D` | Sublines and paragraphs; dark ≥ 7:1 even in the hero. Allowed on glass. |
| `--lp-text-3` | `#A1ABAF` | `#475156` | Metadata, placeholder, captions. **Never on glass.**                    |

**Warm editorial voice** (payment protection, numbers, pricing bands)

| name                | dark                     | light                 | purpose                                                  |
| :------------------ | :----------------------- | :-------------------- | :------------------------------------------------------- |
| `--lp-warm-bg`      | `#12100E`                | `#F6F1E9`             | Editorial band background (warm charcoal / stone paper)  |
| `--lp-warm-surface` | `#1A1714`                | `#FFFCF7`             | Raised surface inside an editorial band (the calculator) |
| `--lp-warm-text`    | `#F3EEE6`                | `#1D1913`             | Serif display and primary text                           |
| `--lp-warm-text-2`  | `#C5BBAE`                | `#52483D`             | Editorial body text                                      |
| `--lp-warm-text-3`  | `#A39A8D`                | `#61574B`             | Editorial metadata                                       |
| `--lp-warm-hair`    | `rgb(243 238 230 / .08)` | `rgb(29 25 19 / .10)` | Single-edge dividers (decorative)                        |

**Amber** — brand `#D98216` (Decision #157). Same fill in both modes; hover and press move lighter,
so label contrast only rises.

| name                | dark      | light     | purpose                                                                                                                                                      |
| :------------------ | :-------- | :-------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--lp-amber`        | `#D98216` | `#D98216` | Tier 1 only, where money moves or checkout begins (#288 (E)): the demos' Pay and Approve and pay. Never in the hero or the header                            |
| `--lp-amber-hover`  | `#E5953A` | `#E39433` | Hover fill                                                                                                                                                   |
| `--lp-amber-active` | `#ECA457` | `#EAA453` | Press fill (press itself is `scale()` only)                                                                                                                  |
| `--lp-on-amber`     | `#0A0C0D` | `#101417` | Label on the amber fill                                                                                                                                      |
| `--lp-amber-edge`   | `#D98216` | `#A35F0C` | 1px inset contour in **every** state; the light fill is 2.61:1 off the canvas (1.88:1 pressed) and the contour holds ≥ 3.24:1 — #157 flag (b) solved locally |
| `--lp-amber-ink`    | `#F5AD5E` | `#7D4303` | Amber as text: figure accents                                                                                                                                |

**Brand** — tier 3: the product's own `--primary` pair (`DESIGN_SYSTEM.md` §A.1.1), byte-identical
in light, dark and both high-contrast states, so the hero's teal button is the product's (#288 (E)).

| name                | dark      | light     | purpose                                                 |
| :------------------ | :-------- | :-------- | :------------------------------------------------------ |
| `--lp-brand`        | `#007680` | `#007680` | The hero Search submit; 5.13:1 with its label           |
| `--lp-brand-hover`  | `#006A73` | `#006A73` | Hover fill, darker so the label gains contrast (6.05:1) |
| `--lp-brand-active` | `#005F67` | `#005F67` | Press fill (7.07:1)                                     |
| `--lp-on-brand`     | `#EBFDFF` | `#EBFDFF` | Label on the brand fill                                 |

**Teal** — brand `#288690`, already the app seed (`apps/web/routes/_app.tsx:17`).

| name                    | dark      | light     | purpose                                                                                                                                |
| :---------------------- | :-------- | :-------- | :------------------------------------------------------------------------------------------------------------------------------------- |
| `--lp-teal`             | `#288690` | `#288690` | Structure. **Never text** (light 4.0:1 on the canvas, 4.3:1 on white).                                                                 |
| `--lp-teal-ink`         | `#6CCDD5` | `#0A5A62` | Links, live and held labels                                                                                                            |
| `--lp-teal-fill`        | `#6CCDD5` | `#1F747D` | Filled control inside the demo stage; dark uses a light fill with dark ink so hover/press raise contrast and stay ≥ 3:1 off the canvas |
| `--lp-teal-fill-hover`  | `#8ADDE3` | `#1B6870` | Hover fill                                                                                                                             |
| `--lp-teal-fill-active` | `#9FE5EA` | `#175C63` | Press fill                                                                                                                             |
| `--lp-on-teal`          | `#031214` | `#FFFFFF` | Label on the teal fill                                                                                                                 |

**Monochrome** — tier 2, structural (#288 (E)): the header's Get started and Open app, and the menu
sheet's Get started.

| name               | dark      | light     | purpose    |
| :----------------- | :-------- | :-------- | :--------- |
| `--lp-mono`        | `#EEF1F2` | `#161B1E` | Rest fill  |
| `--lp-mono-hover`  | `#FFFFFF` | `#0B0E10` | Hover fill |
| `--lp-mono-active` | `#FFFFFF` | `#0B0E10` | Press fill |
| `--lp-on-mono`     | `#07090A` | `#FFFFFF` | Label      |

**Lines and focus**

| name                                 | dark                     | light                 | purpose                                                                                                   |
| :----------------------------------- | :----------------------- | :-------------------- | :-------------------------------------------------------------------------------------------------------- |
| `--lp-hair`                          | `rgb(255 255 255 / .07)` | `rgb(16 20 23 / .08)` | Decorative single-edge separators                                                                         |
| `--lp-hair-strong`                   | `rgb(255 255 255 / .12)` | `rgb(16 20 23 / .12)` | The outlined button's border, the picker divider, link underlines                                         |
| `--lp-edge`                          | `#7A858A`                | `#646F75`             | Interactive boundary ≥ 3:1: the field's hover edge, the outlined button's hover, tabs                     |
| `--lp-field-edge`                    | `#5C666B`                | `#848E93`             | The search field's resting 1px contour, ≥ 3:1 against the canvas and the field (HC: `--lp-edge`'s values) |
| `--lp-focus`                         | `#8ADDE3`                | `#0B5D65`             | Unused: no focus ring on the landing (#285 (A))                                                           |
| `--lp-focus-w` / `--lp-focus-offset` | `2px` / `2px`            | `2px` / `2px`         | The offset keeps the ring against the canvas, never a fill                                                |

**Demo-stage status** — always colour + icon + the app's word.

| name                                  | dark                              | light                             | purpose                              |
| :------------------------------------ | :-------------------------------- | :-------------------------------- | :----------------------------------- |
| `--lp-refuse-ink` / `-fill` / `-edge` | `#FFA39B` / `#2A1517` / `#B24E46` | `#9C2228` / `#FCEDEC` / `#C24A44` | Refused move: lock + "Needs funding" |
| `--lp-ok-ink` / `-fill`               | `#6AD9A7` / `#0F2A21`             | `#126645` / `#E7F4EE`             | Approved: check + "Team paid"        |
| `--lp-held-ink` / `-fill`             | `#6CCDD5` / `#0E2528`             | `#0A5A62` / `#E5F2F3`             | Money held: shield + "Funded"        |

Status uses rose, green and teal; amber stays tier 1 only, which avoids #157 (a)'s accent/warning
collision.

**Effects** (glass header; #288 retired B1 and B9, #349 the B7 grid, its spotlight and B10 grain)

| name                                      | dark                   | light | purpose                                                                               |
| :---------------------------------------- | :--------------------- | :---- | :------------------------------------------------------------------------------------ |
| `--lp-glass-veil` / `-blur` / `-saturate` | `82%` / `16px` / `1.4` | same  | Header bar glass on `::before`, over `--lp-bg` (text-2 needs 70–71%, teal-ink 74–77%) |

**High-contrast overrides** (dark HC | light HC). Surfaces are deliberately not widened (as in the
app engine); HC hairlines are decorative and not audited.

| name                              | dark HC               | light HC  |    | name                               | dark HC                         | light HC                  |
| :-------------------------------- | :-------------------- | :-------- | :- | :--------------------------------- | :------------------------------ | :------------------------ |
| `--lp-text`                       | `#FFFFFF`             | `#000000` |    | `--lp-edge`                        | `#97A2A7`                       | `#4A555B`                 |
| `--lp-text-2`                     | `#D9E0E3`             | `#252D32` |    | `--lp-field-edge`                  | `#97A2A7`                       | `#4A555B`                 |
| `--lp-text-3`                     | `#BEC7CB`             | `#30393E` |    | `--lp-focus` / `-w`                | `#B0F1F5` / 3px                 | `#053F45` / 3px           |
| `--lp-warm-text`                  | `#FFFFFF`             | `#000000` |    | `--lp-refuse-ink` / `-edge`        | `#FFC1BB` / `#E0766C`           | `#781117` / `#9A2A2A`     |
| `--lp-warm-text-2`                | `#E4DCD2`             | `#372E25` |    | `--lp-ok-ink`                      | `#8FEAC1`                       | `#0A4C33`                 |
| `--lp-warm-text-3`                | `#CDC3B6`             | `#433A30` |    | `--lp-held-ink`                    | `#93E3EA`                       | `#06444A`                 |
| `--lp-amber-ink`                  | `#FFBC70`             | `#663800` |    | `--lp-glass-veil`                  | `88%`                           | `88%`                     |
| `--lp-amber-edge`                 | `#D98216`             | `#6E3E03` |    | `--lp-hair` / `-strong`            | `rgb(255 255 255/.16)` / `/.24` | `rgb(0 0 0/.18)` / `/.28` |
| `--lp-on-amber`                   | `#000000`             | `#000000` |    | `--lp-brand` (+ hover, active, on) | unchanged                       | unchanged                 |
| `--lp-teal-ink`                   | `#93E3EA`             | `#06444A` |    |                                    |                                 |                           |
| `--lp-teal-fill`                  | `#93E3EA`             | `#134F55` |    |                                    |                                 |                           |
| `--lp-teal-fill-hover`, `-active` | `#AEEBF0`             | `#0F4247` |    |                                    |                                 |                           |
| `--lp-on-teal`                    | `#031214`             | `#FFFFFF` |    |                                    |                                 |                           |
| `--lp-mono` (+ hover, active)     | `#EEF1F2` / `#FFFFFF` | `#000000` |    |                                    |                                 |                           |
| `--lp-on-mono`                    | `#000000`             | `#FFFFFF` |    |                                    |                                 |                           |

### 3.3 Contrast table

Each row is the worst ground in its family. Every ground is solid: #349 retired the hero with its B7
grid, spotlight and B10 grain (and their `--lp-grid-*`, `--lp-spot*`, `--lp-grain-*` tokens), so the
hero family and the grain model are gone. The table below is `lp-contrast.ts`'s output
(`deno run --allow-read apps/web/features/landing/core/lp-contrast.ts` prints it).

**Header bar.** Wherever JavaScript has not run, and once the page is scrolled, the bar wears its
glass (`--lp-bg` at `--lp-glass-veil`, the glass-bar row). Hydrated, within 48px of the top it sheds
the glass and its hairline, so its text sits on the canvas (the transparent-bar row).

**The search.** The field's 1px contour (`--lp-field-edge`) holds ≥ 3:1 against both the canvas and
the field. The tier-3 submit is the product's invariant `--primary` pair: its label row and its
boundary row are gated at gate 12's 4.5:1 and at 3:1 in all four states, not at the landing's HC
floors (dark HC: 5.13 and 3.55).

**Tier 4 at rest, and the warm band's labels.** An outlined control's contour at rest is the
recipe's `--lp-hair-strong` on every ground, `/features`' "Try it" on the warm band included (#302):
decorative, since its label names the control, and widened under both high-contrast channels; on
hover it takes `--lp-edge`, measured in the "edge vs … editorial" row. A section-header label on the
warm band (`/features`' chapter numbers) is `lp-eyebrow--editorial`, the "warm-text-2 on editorial"
row, never the canvas's text-2.

| pairing (worst ground)                                                                    |                  dark |                 light |               dark HC |              light HC | floor (HC floor)                      | pass             |
| :---------------------------------------------------------------------------------------- | --------------------: | --------------------: | --------------------: | --------------------: | :------------------------------------ | :--------------- |
| text on canvas + surface-1..3                                                             |                 14.63 |                 15.71 |                 16.61 |                 17.82 | 4.5 (7)                               | PASS             |
| text-2 on canvas + surface-1..3                                                           |                 10.41 |                  7.96 |                 12.44 |                 11.88 | 4.5 (7)                               | PASS             |
| text-3 on canvas + surface-1..3                                                           |                  7.09 |                  6.91 |                  9.67 |                 10.01 | 4.5 (7)                               | PASS             |
| amber-ink on canvas + surface-1..3                                                        |                  8.72 |                  6.66 |                 10.03 |                  8.37 | 4.5 (7)                               | PASS             |
| teal-ink on canvas + surface-1..3                                                         |                  8.96 |                  6.72 |                 11.40 |                  9.22 | 4.5 (7)                               | PASS             |
| text · text-2 on the transparent header bar (at the top of the page, once hydrated)       |         17.58 · 12.50 |          17.37 · 8.80 |         19.95 · 14.94 |         19.70 · 13.13 | 4.5 (7)                               | PASS             |
| warm-text on warm-bg / warm-surface                                                       |                 15.45 |                 15.56 |                 17.85 |                 18.68 | 4.5 (7)                               | PASS             |
| warm-text-2 on editorial                                                                  |                  9.43 |                  7.94 |                 13.15 |                 11.82 | 4.5 (7)                               | PASS             |
| warm-text-3 on editorial                                                                  |                  6.43 |                  6.28 |                 10.26 |                  9.90 | 4.5 (7)                               | PASS             |
| amber-ink / teal-ink on editorial                                                         |           9.37 / 9.63 |           6.98 / 7.04 |         10.78 / 12.25 |           8.77 / 9.66 | 4.5 (7)                               | PASS             |
| on-amber on amber / hover / active                                                        |    6.68 / 8.11 / 9.35 |    6.31 / 7.54 / 8.76 |   7.15 / 8.69 / 10.01 |    7.15 / 8.55 / 9.93 | 4.5 (7)                               | PASS             |
| on-mono on mono / hover / active                                                          | 17.58 / 19.95 / 19.95 | 17.36 / 19.36 / 19.36 | 18.50 / 21.00 / 21.00 | 21.00 / 21.00 / 21.00 | 4.5 (7)                               | PASS             |
| on-teal on teal-fill / hover / active                                                     | 10.30 / 12.30 / 13.51 |    5.45 / 6.44 / 7.64 | 13.10 / 14.49 / 14.49 |  9.22 / 11.11 / 11.11 | 4.5 (7)                               | PASS             |
| on-brand on brand / hover / active (the hero Search; invariant in all four states)        |    5.13 / 6.05 / 7.07 |    5.13 / 6.05 / 7.07 |    5.13 / 6.05 / 7.07 |    5.13 / 6.05 / 7.07 | 4.5 (gate 12)                         | PASS             |
| text on surface-2 / surface-3 (outlined and ghost hover)                                  |         15.88 / 14.63 |         16.90 / 15.71 |         18.02 / 16.61 |         19.17 / 17.82 | 4.5 (7)                               | PASS             |
| text · text-2 · teal-ink on the glass bar (veil 82%, HC 88%, over white or black content) |   10.81 · 7.69 · 6.62 |   11.41 · 5.78 · 4.88 | 15.09 · 11.30 · 10.36 |  15.00 · 10.00 · 7.76 | 4.5 (7)                               | PASS             |
| refuse-ink on refuse-fill · text on refuse-fill                                           |          9.00 · 15.19 |          6.91 · 16.28 |         11.16 · 17.24 |          9.76 · 18.46 | 4.5 (7)                               | PASS             |
| ok-ink on ok-fill · held-ink on held-fill                                                 |           8.81 · 8.62 |           6.17 · 6.91 |         10.71 · 10.97 |           8.87 · 9.48 | 4.5 (7)                               | PASS             |
| refuse / ok / held ink on surface-1 and -2                                                |   9.41 / 10.38 / 9.72 |    7.17 / 6.36 / 7.23 | 11.67 / 12.62 / 12.37 |   10.14 / 9.15 / 9.91 | 4.5 (7)                               | PASS             |
| viewport (the app's tokens): text-secondary on bg / surface-1 / surface-2                 |    8.75 / 7.77 / 7.46 |    6.17 / 5.85 / 5.55 | 12.52 / 11.11 / 10.67 |    9.58 / 9.09 / 8.62 | 4.5 (7)                               | PASS             |
| viewport: ok-ink · refuse-ink on the app's bg and surface-1, -2 (Booking's statuses)      |           9.87 · 8.95 |           5.99 · 6.75 |         12.00 · 11.10 |           8.61 · 9.53 | 4.5 (7)                               | PASS             |
| edge vs canvas + surfaces · editorial                                                     |           4.39 · 4.72 |           4.38 · 4.59 |           6.36 · 6.84 |           6.50 · 6.81 | 3 (4.5)                               | PASS             |
| amber-edge vs canvas + surfaces · editorial                                               |           5.66 · 6.08 |           4.24 · 4.45 |           5.66 · 6.08 |           7.57 · 7.94 | 3 (4.5)                               | PASS             |
| field-edge vs canvas · field (the search's contour)                                       |           3.39 · 3.24 |           3.14 · 3.35 |           7.64 · 7.31 |           7.19 · 7.66 | 3 (4.5)                               | PASS             |
| mono fill vs canvas + surfaces                                                            |                 14.63 |                 14.74 |                 14.63 |                 17.82 | 3 (4.5)                               | PASS             |
| brand fill vs canvas · field (at rest; its label names the control)                       |           3.71 · 3.55 |           5.05 · 5.38 |           3.71 · 3.55 |           5.05 · 5.38 | 3                                     | PASS             |
| teal-fill vs canvas + surfaces · editorial                                                |           8.96 · 9.63 |           4.63 · 4.85 |         11.40 · 12.25 |           7.83 · 8.20 | 3 (4.5)                               | PASS             |
| refuse-edge vs surface-2                                                                  |                  3.49 |                  4.40 |                  5.99 |                  7.00 | 3 (4.5)                               | PASS             |
| focus vs canvas + surfaces · editorial                                                    |         10.70 · 11.50 |           6.44 · 6.75 |         13.25 · 14.23 |          9.88 · 10.36 | 3 (4.5)                               | PASS             |
| focus vs amber / mono / teal fill (separated by the 2px gap)                              |    1.89 / 1.37 / 1.19 |    2.58 / 2.29 / 1.39 |    2.34 / 1.10 / 1.16 |    3.97 / 1.80 / 1.26 | info only                             | info             |
| hover/press boundary: teal-fill (all states) vs worst of bg, surface-1, -2, warm-bg       |                ≥ 9.72 |                ≥ 4.85 |               ≥ 12.37 |                ≥ 8.20 | 3                                     | PASS             |
| hover/press boundary: light amber fill (rest → press)                                     |                     — |           2.61 → 1.88 |                     — |           2.61 → 1.88 | carried by `--lp-amber-edge` (≥ 4.45) | PASS via contour |

### 3.4 Type scale

Sizes in px at 375 / 768 / 1280 / 1600; every clamp keeps max ≤ 2.5 × min, so 200% zoom works.

| register         | token                              | value                                        | px                  | family              | weight               | tracking                        | leading                                                                                                               |
| :--------------- | :--------------------------------- | :------------------------------------------- | :------------------ | :------------------ | :------------------- | :------------------------------ | :-------------------------------------------------------------------------------------------------------------------- |
| 1 Display        | `--lp-fs-hero` (the hero's h1)     | `clamp(2.5rem, 1.6rem + 3.6vw, 4.5rem)`      | 40 / 53 / 72 / 72   | `--lp-font-display` | `var(--fw-medium)`   | -0.035em                        | 1.02 · each sentence its own line, broken between phrases first; dyslexic 36 / 49 / 68 / 68 at 1.2, tracking 0 (§2.8) |
| 1 Display        | `--lp-fs-section` (editorial)      | `clamp(2rem, 1.4rem + 2.5vw, 3.5rem)`        | 32 / 42 / 54 / 56   | `--lp-font-serif`   | `var(--fw-medium)`   | -0.012em                        | 1.08                                                                                                                  |
| 1 Display        | `--lp-fs-section` (precision)      | same                                         | same                | `--lp-font-display` | `var(--fw-medium)`   | -0.022em                        | 1.08                                                                                                                  |
| 1 Display        | `--lp-fs-figure`                   | `clamp(2.25rem, 1.6rem + 2.8vw, 4rem)`       | 36 / 47 / 61 / 64   | `--lp-font-display` | `var(--fw-medium)`   | -0.03em                         | 1.0 · `tabular-nums lining-nums`                                                                                      |
| 2 Heading        | `--lp-fs-h3`                       | `clamp(1.125rem, 1.02rem + .45vw, 1.375rem)` | 18 / 20 / 22 / 22   | display sans        | `var(--fw-semibold)` | -0.01em                         | 1.3                                                                                                                   |
| 2 Section header | `--lp-fs-eyebrow`                  | `0.75rem`, uppercase                         | 12                  | `--lp-font-body`    | `var(--fw-semibold)` | `var(--tracking-wide)` (0.08em) | 1.35 · `--lp-text-2` (editorial: `--lp-warm-text-2`); no teal, no amber, no mono                                      |
| 3 Body           | `--lp-fs-body-lg`                  | `clamp(1.0625rem, .98rem + .3vw, 1.25rem)`   | 17 / 18 / 19.5 / 20 | `--lp-font-body`    | 400                  | -0.005em                        | 1.7 (`--leading-relaxed`) · `--lp-measure-lead` · text-2                                                              |
| 3 Body           | `--lp-fs-body` / `--lp-fs-body-sm` | `1rem` / `.875rem`                           | 16 / 14             | body                | 400                  | 0                               | 1.65 / 1.55 · `--lp-measure`                                                                                          |
| 3 Body           | `--lp-fs-search`                   | `clamp(1rem, .95rem + .25vw, 1.125rem)`      | 16 / 17 / 18 / 18   | body                | 400                  | 0                               | 1.3 · never below 16px on coarse pointers (`DESIGN_SYSTEM.md:586-587`)                                                |
| 3 Body           | `--lp-fs-btn` / `-lg`              | `.9375rem` / `1rem`                          | 15 / 16             | body                | `var(--fw-medium)`   | -0.005em                        | 1 · no control outweighs the headline                                                                                 |
| 4 Meta           | `--lp-fs-meta`                     | `clamp(.75rem, .72rem + .12vw, .8125rem)`    | 12 / 12.4 / 13 / 13 | `--lp-font-body`    | 400                  | 0                               | 1.45 · `tabular-nums` · text-3; mono survives only in `kbd` and the Enter hint                                        |

The four registers follow `DESIGN_SYSTEM.md` §A.4 (#288): they differ by size, family, case and
tracking, never by weight alone; the display is `--fw-medium` and no landing text is `--fw-bold`.
Weights alias `--fw-*`, so the dyslexic overlay collapses them automatically.

### 3.5 Radii, shadows, layout, motion

`si` means `var(--shadow-intensity)`.

| name                                                            | dark                                                                                                                                               | light                                                                                | purpose                                                                                                                                                                                                                                                   |
| :-------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--lp-r-xs` … `--lp-r-2xl`                                      | `calc(4/8/12/16/24/32px * var(--radius-scale))`                                                                                                    | same                                                                                 | Keyboard hint · small controls · cards and typeahead · rail media and stage inner · demo stage and search field · final CTA and bento                                                                                                                     |
| `--lp-r-pill` / `--lp-r-search` / `--lp-r-btn`                  | `999px` / `var(--lp-r-md)` / `var(--lp-r-sm)`                                                                                                      | same                                                                                 | Tier 1 and tier 2 fills (§B.8.4, §D.7.7) · the search field · every other control                                                                                                                                                                         |
| `--lp-shadow-1`                                                 | `inset 0 1px 0 rgb(255 255 255/.04), 0 1px 2px rgb(0 0 0/calc(.5*si))`                                                                             | `0 1px 2px rgb(16 20 23/calc(.05*si)), 0 2px 6px -2px rgb(16 20 23/calc(.06*si))`    | Card at rest                                                                                                                                                                                                                                              |
| `--lp-shadow-pop`                                               | `0 0 0 1px var(--lp-hair-strong), 0 16px 40px -8px rgb(0 0 0/calc(.65*si))`                                                                        | `0 0 0 1px var(--lp-hair), 0 12px 32px -6px rgb(16 20 23/calc(.14*si))`              | The search field in use; the menu and category sheets                                                                                                                                                                                                     |
| `--lp-shadow-panel`                                             | `var(--lp-shadow-pop)`                                                                                                                             | `0 0 0 1px var(--lp-hair-strong), 0 16px 40px -8px rgb(16 20 23/calc(.16*si))`       | The suggestions panel: a firmer edge, since the white panel opens over the white window (§2.8)                                                                                                                                                            |
| `--lp-shadow-window`                                            | `inset 0 1px 0 rgb(255 255 255/.06), 0 32px 64px -24px rgb(0 0 0/calc(.7*si))`                                                                     | `0 1px 2px rgb(16 20 23/calc(.04*si)), 0 24px 48px -16px rgb(16 20 23/calc(.14*si))` | The theatre's window: one top highlight and depth, no ring and no coloured glow (#288)                                                                                                                                                                    |
| `--lp-theatre-h` / `--lp-theatre-h-poster`                      | `15.25rem` / `14.375rem`                                                                                                                           | same                                                                                 | The board frame's fixed height: the loop's tallest frame (236px) plus `--space-2`, or the poster's still frame (its two-line bar and the Ready lane's card)                                                                                               |
| `--lp-gutter`                                                   | `clamp(1rem, .25rem + 3.5vw, 3rem)`                                                                                                                | same                                                                                 | Side gutter: 17 / 31 / 48 / 48px                                                                                                                                                                                                                          |
| `--lp-section-pad` / `--lp-section-pad-end`                     | `clamp(4rem, 2.5rem + 6.5vw, 9rem)` / `calc(var(--lp-section-pad) * .6)`                                                                           | same                                                                                 | Section block padding: 64 / 90 / 123 / 144px above a head; a canvas section's foot is the shorter end pad (38 / 54 / 74 / 86px), so two canvas sections never meet across a doubled pad; a band or the step keeps the full pad inside its tone (#301 (H)) |
| `--lp-hero-pad`                                                 | `calc(var(--lp-header-h) + var(--lp-header-inset) + clamp(1.5rem, 6vw - .5rem, 4.5rem))`; from `--bp-lg` `… + clamp(3.5rem, 15svh - 2.5rem, 7rem)` | same                                                                                 | Hero top: 24px under the bar at 375, 38 at 768; from `--bp-lg` it follows the viewport's height (80px at 800px tall, 95 at 900)                                                                                                                           |
| `--lp-field-h`                                                  | `3.5rem` (`3.75rem` from `--bp-md`)                                                                                                                | same                                                                                 | The search field's height, which the calls to action beside it centre on                                                                                                                                                                                  |
| `--lp-header-h` / `--lp-header-inset`                           | `3.5rem` (`4rem` from `--bp-md`) / `0px`                                                                                                           | same                                                                                 | The full-width header bar's height; it sits flush at the top                                                                                                                                                                                              |
| `--lp-gap` / `--lp-heading-gap`                                 | `clamp(.75rem, .5rem + 1vw, 1.5rem)` / `clamp(.75rem, .55rem + .8vw, 1.25rem)`                                                                     | same                                                                                 | Grid and rail gap · eyebrow → display → lead                                                                                                                                                                                                              |
| `--lp-stack-2xs` … `--lp-stack-3xl`                             | `var(--space-1)` … `var(--space-8)`                                                                                                                | same                                                                                 | Vertical rhythm                                                                                                                                                                                                                                           |
| `--lp-maxw` / `--lp-maxw-wide` / `--lp-maxw-text`               | `76rem` / `90rem` / `44rem`                                                                                                                        | same                                                                                 | Content (the hero and its window) · wide bands · text column                                                                                                                                                                                              |
| `--lp-measure` / `--lp-measure-lead` / `--lp-measure-title`     | `var(--measure)` / `56ch` / `30ch`                                                                                                                 | same                                                                                 | Reading measures; `--lp-measure-title` caps every precision-voice section h2 (one rule, #301 (H)); the serif h2s keep their phrase breaks                                                                                                                 |
| `--lp-dur-press` / `-fast` / `-base` / `-slow`                  | `50ms` / `140ms` / `220ms` / `360ms`                                                                                                               | same                                                                                 | Press-in · hover and colour · tabs, panels, stage swap, typeahead and the How it works step reveal (inside L3's 150–250ms) · the board loop's card highlight                                                                                              |
| `--lp-dur-reveal` / `-demo` / `-demo-hold` / `--lp-stagger`     | `600ms` / `900ms` / `1600ms` / `50ms`                                                                                                              | same                                                                                 | Section entrance only (never the step reveal) · one simulated step · pause between steps · stagger                                                                                                                                                        |
| `--lp-ease-out` / `-standard` / `-in-out` / `-exit` / `-linear` | `cubic-bezier(.16,1,.3,1)` / `cubic-bezier(.2,0,0,1)` / `cubic-bezier(.65,0,.35,1)` / `cubic-bezier(.4,0,1,1)` / `linear`                          | same                                                                                 | No overshoot anywhere                                                                                                                                                                                                                                     |
| `--lp-reveal-distance` / `--lp-press-scale`                     | `12px` / `.96` (L2's `scale(0.96)`)                                                                                                                | same                                                                                 | Both become `0px` / `1` under either reduced-motion channel                                                                                                                                                                                               |
| `--lp-mask-ink`                                                 | `#000`                                                                                                                                             | same                                                                                 | The opaque stop of every CSS alpha mask (grid fade, lit grid, the poster's trailing fade, the typewriter's end), never painted                                                                                                                            |

### 3.6 Recipes

**Theme keying.** The selectors mirror the app's exactly (`_app.tsx:34-56`). `.lp-portal` goes on
the root of any panel `BodyPortal` moves to `<body>` (the current hero search portals at
`SearchBar.island.tsx:193`), so `--lp-*` resolves there too. Colour tokens are declared only in the
mode and HC blocks; type, motion and layout tokens only in the base block.

```css
/* LIGHT (#8 airy) — the app's :root default (no attribute, or data-theme="light") */
.lp-root,
.lp-portal {
	color-scheme: light;
	--lp-bg: #F6F8F8; /* …light column + type, radii, layout, motion; solid, no wash (#288) */
}
/* DARK (#1 precision) */
:root[data-theme="dark"] :is(.lp-root, .lp-portal) {
	color-scheme: dark;
	--lp-bg: #07090A; /* …dark column… */
}
/* HIGH CONTRAST — OS channel, mirrors _app.tsx:38-47 (mode-qualified so light can never override dark) */
@media (prefers-contrast: more) {
	:root:not([data-theme="dark"]):not([data-contrast="normal"]) :is(.lp-root, .lp-portal) {
		/* light HC */
	}
	:root[data-theme="dark"]:not([data-contrast="normal"]) :is(.lp-root, .lp-portal) {
		/* dark HC */
	}
}
/* HIGH CONTRAST — in-app channel, mirrors _app.tsx:49-56 */
:root:not([data-theme="dark"])[data-contrast="high"] :is(.lp-root, .lp-portal) {
	/* light HC */
}
:root[data-theme="dark"][data-contrast="high"] :is(.lp-root, .lp-portal) {
	/* dark HC */
}
```

**Reduced motion — both channels.**

```css
@media (prefers-reduced-motion: reduce) {
	:root :is(.lp-root, .lp-portal) {
		--lp-dur-press: 0ms;
		--lp-dur-fast: 0ms;
		--lp-dur-base: 0ms;
		--lp-dur-slow: 0ms;
		--lp-dur-reveal: 0ms;
		--lp-dur-demo: 0ms;
		--lp-dur-demo-hold: 0ms;
		--lp-stagger: 0ms;
		--lp-dur-word: 0ms;
		--lp-stagger-word: 0ms;
		--lp-word-blur: 0px;
		--lp-word-rise: 0px;
		--lp-reveal-distance: 0px;
		--lp-press-scale: 1;
	}
}
:root[data-motion="reduced"] :is(.lp-root, .lp-portal) {
	--lp-dur-press: 0ms;
	--lp-dur-fast: 0ms;
	--lp-dur-base: 0ms;
	--lp-dur-slow: 0ms;
	--lp-dur-reveal: 0ms;
	--lp-dur-demo: 0ms;
	--lp-dur-demo-hold: 0ms;
	--lp-stagger: 0ms;
	--lp-dur-word: 0ms;
	--lp-stagger-word: 0ms;
	--lp-word-blur: 0px;
	--lp-word-rise: 0px;
	--lp-reveal-distance: 0px;
	--lp-press-scale: 1;
}
/* end-state transforms go to none (the #174(D) / gate-12 precedent); hidden start states only when BOTH allow motion */
@media (prefers-reduced-motion: reduce) {
	.lp-reveal,
	:is(.lp-btn, .lp-search__submit, .lp-chip, .lp-tab):active {
		transform: none;
	}
}
:root[data-motion="reduced"] .lp-reveal,
:root[data-motion="reduced"] :is(.lp-btn, .lp-search__submit, .lp-chip, .lp-tab):active {
	transform: none;
}
@media (prefers-reduced-motion: no-preference) {
	:root:not([data-motion="reduced"]) .lp-reveal:not(.is-in) {
		opacity: 0;
		translate: 0 var(--lp-reveal-distance);
	}
}
```

**Headline blur-fade (#288 (F)), CSS only.** The server renders each word of the h1 as
`.lp-word[data-lp-w="n"]` with real spaces between (the h1's text is the one sentence pair; no
`aria-label`, nothing hidden). The hidden start state exists only in the `from` keyframe, declared
only while both channels allow motion, so under either reduced-motion channel the words paint final
at first contentful paint, with no blur and no 0ms flash. `backwards` fill: once a word lands it
carries no animation value, so no `filter` lingers. Each sentence is a block and each phrase an
inline box (§2.8), so a line breaks between phrases before it breaks inside one. On desktop the
largest word is the LCP element, counted once its animation ends, which is why the reveal is 440ms a
word with a 20ms stagger.

```css
.lp-word {
	display: inline-block; /* translate needs a box; keeps "ready-made" whole */
}
@keyframes lp-word-in {
	from {
		opacity: 0;
		filter: blur(var(--lp-word-blur));
		translate: 0 var(--lp-word-rise);
	}
}
@media (prefers-reduced-motion: no-preference) {
	:root:not([data-motion="reduced"]) .lp-word {
		animation: lp-word-in var(--lp-dur-word) var(--lp-ease-out) backwards;
	}
	:root:not([data-motion="reduced"]) .lp-word[data-lp-w="1"] {
		animation-delay: calc(1 * var(--lp-stagger-word));
	}
	/* … one rule per index up to data-lp-w="11" */
}
@media print {
	.lp-word {
		animation: none;
	}
}
```

- **JS gate** (spotlight follow, demo autoplay, typewriter):
  `matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduced"`,
  re-checked on the media query's `change` event and by a MutationObserver on `data-motion` /
  `data-theme` / `data-contrast` / `data-cvd` (as
  `apps/web/features/wallet/core/aurora-runtime.ts:80,405-406` does). The existing `SearchBar`
  typewriter checks only `matchMedia` — the landing must not copy that.
- **Spotlight gate**, in addition (`core/background-gate.ts`, `static | spotlight`): a fine pointer,
  no Save-Data, `deviceMemory ≥ 4` (unknown passes) and `hardwareConcurrency > 4`; forced colours
  and a forced `static` keep the SSR paint; it holds still offscreen and on a hidden tab. #288
  retired the WebGL gate with the constellation.

**Dyslexic overlay inside `lp-`.**

```css
:root[data-font="dyslexic"] :is(.lp-root, .lp-portal) {
	--lp-font-display: var(--font-sans);
	--lp-font-serif: var(--font-sans);
	--lp-font-body: var(--font-sans);
	--lp-font-mono: var(--font-mono);
	--lp-fs-hero: clamp(2.25rem, 1.35rem + 3.6vw, 4.25rem); /* the face runs wide */
	--lp-track-hero: 0em;
	--lp-track-section: 0em;
	--lp-track-figure: 0em;
	--lp-track-h3: .01em;
	--lp-track-body: var(--tracking-normal);
	--lp-track-meta: var(--tracking-normal);
	--lp-track-eyebrow: var(--tracking-wide);
	--lp-lead-hero: 1.2;
	--lp-lead-section: 1.25;
	--lp-lead-h3: 1.45;
	--lp-lead-body-lg: 1.75;
	--lp-lead-body: var(--leading-normal);
	--lp-measure: var(--measure);
	--lp-measure-lead: var(--measure); /* the wide face sets the subline in balanced lines */
}
```

The `lp-` tracking tokens override `body`'s letter-spacing, so they are remapped here; ligatures-off
and italic-to-weight still inherit from `index.css:995-1011`.

**Colour-blind and forced colours.**

```css
/* value-scoped, never bare [data-cvd] — the client writes data-cvd="none" (context.ts:142) */
:root:is([data-cvd="protan"], [data-cvd="deutan"], [data-cvd="tritan"]) .lp-card--refused {
	background-image: repeating-linear-gradient(135deg, var(--lp-refuse-edge) 0 1px, transparent 1px
		6px);
}
@media (forced-colors: active) {
	.lp-bg {
		display: none;
	}
	.lp-search {
		border-color: CanvasText;
	}
	.lp-header::before {
		backdrop-filter: none;
		background: Canvas;
	}
}
```

**B7 grid + spotlight, B10 grain** (background stack, under content; #288).

```css
.lp-hero {
	position: relative;
	isolation: isolate;
	container-type: inline-size; /* --lp-grid-origin resolves in the hero's container units */
}
.lp-bg {
	position: absolute;
	inset: 0;
	z-index: -1;
	overflow: clip;
	contain: strict;
	pointer-events: none;
	background: var(--lp-bg); /* solid: no wash, no gradient (§B.4.2) */
}
.lp-bg::before,
.lp-bg__lit {
	background-size: var(--lp-grid-size) var(--lp-grid-size); /* --lp-grid-size-wide from --bp-md */
	background-position: var(--lp-grid-origin) 0; /* a vertical line on the h1's edge */
}
.lp-bg::before {
	content: "";
	position: absolute;
	inset: 0;
	background-image: linear-gradient(to right, var(--lp-grid-line) 1px, transparent 1px),
		linear-gradient(to bottom, var(--lp-grid-line) 1px, transparent 1px);
	/* the top-right corner the words leave empty, ruled from the bar's bottom edge (a hard edge from
	   --bp-md, where 64px cells sit under a 64px bar; a fade across the bar below it) */
	mask-image: radial-gradient(ellipse 70% 12rem at 100% 0%, #000 15%, transparent 80%),
		linear-gradient(to bottom, transparent, #000 calc(var(--lp-header-h) + var(--lp-header-inset)));
	mask-composite: intersect;
	/* from --bp-md: ellipse 50% 34rem */
}
.lp-bg::after {
	content: "";
	position: absolute;
	inset: 0;
	opacity: var(--lp-grain-opacity); /* B10, static */
	background-size: var(--lp-grain-size);
	background-image: url("data:image/svg+xml,…feTurbulence…");
}
/* a host-sized origin moved by translate (compositor only), carrying a 2r disc */
.lp-bg__spot {
	position: absolute;
	inset: 0;
	translate: var(--lp-spot-x) var(--lp-spot-y);
	transition: translate var(--lp-dur-fast) var(--lp-ease-out); /* over-damped follow; 0 under RM */
}
.lp-bg__spot::before {
	content: "";
	position: absolute;
	left: calc(var(--lp-spot-r) * -1);
	top: calc(var(--lp-spot-r) * -1);
	inline-size: calc(var(--lp-spot-r) * 2);
	aspect-ratio: 1;
	background: radial-gradient(closest-side, var(--lp-spot), transparent); /* neutral */
}
```

Pointer handling: a passive `pointermove`, coalesced to one write per animation frame through
`host.style.setProperty('--lp-spot-x', x + 'px')`, only when the gate says `spotlight`. The lit grid
(`.lp-bg__lit`) is the same grid in `--lp-grid-line-lit`, masked to the spotlight's circle (and
ruled from the bar like the base grid) and blended darken (light) / lighten (dark); it is drawn only
while the spotlight follows a pointer (`.lp-bg[data-lp-spot="on"]`, set on the first pointer move
and cleared when the gate pauses or stops the spotlight), so the hero at rest and the still paint —
no JavaScript, touch, either reduced-motion channel, a forced static — keep the grid to its corner.
Grain is a background layer below content (text pixels stay clean, no full-viewport
`mix-blend-mode`; `img-src data:` allows it, `csp.ts:78`). Since L4 the hero's grain fades out over
its last 12rem (`.lp-bg--hero::after`, masked with `--lp-mask-ink`): the grain lifts the tone a
step, so without the fade the plain canvas of the section after the hero met it as a hard line (#301
FLAG (k)).

**The final call to action's background (`variant="final"`, L4).** `.lp-bg--final` is the same stack
under `#get-started`: the ruled field on the container's left edge rising from the region's foot
(the headline sits on calm canvas, the search and the calls to action on the grid), the spotlight
resting at the foot's centre, the grain fading in from the region's top. A second
`LandingBackground` instance runs the same gate over its own region, so only the one on screen
follows the pointer, and reflects its state on its own host, never on `.lp-root` (§3.7).

**The search field (B9 glow ring retired by #288).** One honest contour: the hero's only full
outline (§B.4 tier 5), its states moving only the border colour and the shadow (no ring, #285 (A)).

```css
.lp-search {
	min-block-size: var(--lp-field-h); /* 56px, 60px from --bp-md */
	padding-inline-end: calc(var(--lp-stack-2xs) - 1px);
	border: 1px solid var(--lp-field-edge); /* ≥ 3:1 against the canvas and the field */
	border-radius: var(--lp-r-search); /* 12px */
	background: var(--lp-surface-1);
	box-shadow: var(--lp-shadow-1);
}
.lp-search:hover {
	border-color: var(--lp-edge);
}
.lp-search:focus-within,
.lp-hero-search--open .lp-search {
	border-color: var(--lp-text-2);
	box-shadow: var(--lp-shadow-pop);
}
.lp-search__submit {
	align-self: stretch;
	margin-block: calc(var(--lp-stack-2xs) - 1px); /* inset 4px: 12 − 4 = 8, concentric */
	border-radius: var(--lp-r-sm);
}
```

**Hero theatre: a straight-on window** (#288: no tilt, no glow, no fade into the page).

```css
.lp-theatre__stage {
	padding: var(--lp-stack-xs);
	border-radius: var(--lp-r-lg); /* --lp-r-md below --bp-md */
	background: var(--lp-window); /* one tone step off the canvas */
	box-shadow: var(--lp-shadow-window); /* a top highlight and depth; no four-sided ring */
	container-type: inline-size;
}
.lp-theatre__frame {
	block-size: var(--lp-theatre-h); /* the loop's tallest frame + --space-2; fixed, so no shift */
	border-radius: var(--lp-r-md);
	background: var(--bg);
	overflow: clip;
}
```

Inside the frame the real `@projective/ui` board keeps the app's own tokens so the mock matches the
product (#280 flag c). Below `--bp-md` the window is the poster (`--lp-theatre-h-poster`, a trailing
fade over its last lanes).

**Glass header bar** (full width, glass on `::before`; #288).

```css
.lp-header {
	position: sticky;
	inset-block-start: var(--lp-header-inset); /* 0 */
	z-index: 10;
	isolation: isolate;
	display: grid;
	grid-template-columns: auto minmax(0, 1fr) auto; /* brand · nav (leading) · actions (trailing) */
	block-size: var(--lp-header-h);
	padding-inline: max(var(--lp-gutter), (100% - var(--lp-maxw)) / 2); /* on the hero's container */
}
.lp-header::before {
	content: "";
	position: absolute;
	inset: 0;
	z-index: -1;
	background: color-mix(in srgb, var(--lp-bg) var(--lp-glass-veil), transparent);
	-webkit-backdrop-filter: blur(var(--lp-glass-blur)) saturate(var(--lp-glass-saturate));
	backdrop-filter: blur(var(--lp-glass-blur)) saturate(var(--lp-glass-saturate));
	box-shadow: inset 0 -1px 0 var(--lp-hair); /* one bottom hairline */
}
.lp-header--top::before {
	opacity: 0; /* hydrated, within 48px of the top */
}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
	.lp-header::before {
		background: var(--lp-bg);
	}
}
```

Only `--lp-text`, `--lp-text-2` and `--lp-teal-ink` sit on glass; the bar's one fill is Get started
(tier 2), or Open app.

**Focus — two options; the owner chooses (#280 flag b). L1 ships neither until then.**

```css
/* (A) visible ring — overrides apps/web/styles/global.css:263-282 for the lp scope only */
.lp-root :is(a[href], button, summary, [tabindex]:not([tabindex="-1"])):focus-visible,
.lp-portal :is(a[href], button, [tabindex]:not([tabindex="-1"])):focus-visible {
	outline: var(--lp-focus-w) solid var(--lp-focus) !important;
	outline-offset: var(--lp-focus-offset) !important;
}
/* (B) directive-compliant — no outline or box-shadow: border colour, surface tint and underline */
.lp-root :is(.lp-chip, .lp-tab, .lp-btn--outline):focus-visible {
	border-color: var(--lp-focus);
	background: var(--lp-surface-3);
}
.lp-root a:focus-visible {
	text-decoration: underline 2px var(--lp-focus);
	text-underline-offset: 3px;
}
```

**Constellation (B1) — retired by #288 (2026-10-18).** The WebGL2 canvas, its static SVG, the
quiet-zone mask and their tokens are deleted. LandingBackground reflects
`data-lp-bg="spotlight|static"` and `data-lp-bg-reason` on `.lp-root` (the wallet aurora's rule,
`DESIGN_SYSTEM.md:927-938`), and the Dev Context Switcher's `landingBackground` axis forces either
path (§6).

### 3.7 Selector and attribute map

| concern                                          | selector / attribute                                                                                                           | where                                                                                  |
| :----------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------- |
| Light (default) app tokens                       | `:root`                                                                                                                        | `apps/web/routes/_app.tsx:35`                                                          |
| Dark app tokens                                  | `:root[data-theme="dark"]`                                                                                                     | `_app.tsx:36`; `packages/ui/styles/index.css:911`                                      |
| Theme written before first paint                 | inline script: `localStorage "theme"` or `prefers-color-scheme`                                                                | `_app.tsx:116-122`                                                                     |
| Theme written and read at runtime                | `el.dataset.theme = cfg.mode` / `data.theme === "dark"`                                                                        | `packages/ui/system/core/context.ts:139` / `:159`                                      |
| High contrast, OS                                | `@media (prefers-contrast: more) { :root:not([data-contrast="normal"]) … }`                                                    | `_app.tsx:38-47`; `index.css:915-923`                                                  |
| High contrast, in-app                            | `:root[data-contrast="high"]`, `:root[data-theme="dark"][data-contrast="high"]`                                                | `_app.tsx:49-56`; `index.css:890, 925, 929`                                            |
| HC attribute writers                             | server writes only when on / client writes `"high"` or `"normal"`                                                              | `apps/web/utils/a11y-context.ts:115` / `context.ts:140`                                |
| Dyslexic                                         | `:root[data-font="dyslexic"]`                                                                                                  | `index.css:965-1011`; writers `a11y-context.ts:116`, `context.ts:141`                  |
| Reduced motion, OS                               | `@media (prefers-reduced-motion: reduce)` (zeroes `--dur-*`, kills transitions and animations)                                 | `index.css:1307-1323`                                                                  |
| Reduced motion, in-app                           | `:root[data-motion="reduced"]` (same)                                                                                          | `index.css:1329-1342`; writers `a11y-context.ts:118`, `context.ts:143`                 |
| Colour-blind                                     | `:root[data-cvd="protan\|deutan\|tritan"]`, value-scoped                                                                       | `context.ts:142`; precedent `features/workspaces/styles/workspace-tokens.css:430-440`  |
| Theme crossfade (applies to `lp-` automatically) | `*, *::before, *::after { transition: color/background-color/border-color/fill var(--dur-slow) }`                              | `index.css:1296-1305`                                                                  |
| Focus suppression                                | token overrides · element `outline/box-shadow: none !important` · field glow · portal ring                                     | `apps/web/styles/global.css:245-255` · `:263-282` · `:337-345` · `:356-367`            |
| Spotlight following a pointer                    | `.lp-bg[data-lp-spot="on"]` (the lit grid is drawn only then)                                                                  | `islands/LandingBackground.island.tsx`; `styles/lp-background.css`                     |
| Hero background state                            | `.lp-root[data-lp-bg="spotlight\|static"]`, `[data-lp-bg-reason]`, `[data-lp-bg-paused]`                                       | `islands/LandingBackground.island.tsx`                                                 |
| Final call to action background state            | `.lp-bg--final[data-lp-bg="spotlight\|static"]`, `[data-lp-bg-reason]`, `[data-lp-bg-paused]` (its own host, never `.lp-root`) | `islands/LandingBackground.island.tsx` (`variant="final"`); `styles/lp-background.css` |
| Headline words                                   | `.lp-word[data-lp-w="0…9"]` (the reveal's stagger delays)                                                                      | `components/LandingHero.tsx`; `styles/lp-shell.css`                                    |
| Portal host                                      | `data-ui-portal` on the `<body>` child                                                                                         | `packages/ui/overlay/components/BodyPortal.tsx:35`                                     |
| `/` search shortcut                              | `isFocusSearchShortcut` (+ skip `isEditableTarget`)                                                                            | `apps/web/features/shell/core/shortcuts.ts:32-38, 57-61`                               |

---

## 4. Copy deck

Rules (#283): reading age 12–14; one idea per sentence; no unexplained acronyms; verbs over nouns;
every demo caption under 15 words. `[A1]` tags point at §5; a sentence without a tag is a label, a
CTA or the page describing its own controls (verified by L2/L3 tests, not the claims table).

**Placeholders.** `{platformFee}` is formatted from `platform_fee_bp` (renders "5%" today; never
hard-coded). Every after-fee amount is a computed placeholder, never a literal: `{net(minor)}` and
`{fee(minor)}` from `platformFeeFor()` (floors like SQL); `{fairExit(minor, tier).payout}` /
`.refund` from the `fn_fair_exit_split` mirror; `{vault}` and `{shares}` from the
`fn_team_split_plan` mirror. The literal figures live only in §5's arithmetic (C4, C5, F5, N2–N5).
If the fee is unavailable, drop each fee clause — how it works 5, V1 frame 5 and its live region, V2
frame 3 and FAQ 2's example fall back to "The team is paid" — and hide the calculator, the worked
and rounding examples, the Fair Exit figures and V5's amounts. Live metrics:
`{totalValueProtected}`, `{stagesDelivered}`, `{medianFundingToApprovalHours}`, `{asOf}`. Money is
GBP, en-GB, pinned with `displayCurrency="GBP"` and `table={null}` (`MoneyView`).

**Banned in page copy:** squad, micro-agency, TVL, CREATE, KYC/KYB, IP, "release", "only paid when
you approve", "until you approve", "virus-checked", "instant payout", "next card", "No bidding".
**"Escrow"** appears only in the §4.6 explainer line, the FAQ, the meta description and the FAQPage
JSON-LD.

### 4.0 Shell, header, meta

| Slot                      | Guest                                                                                                                                                                                                                                                                                                                                                                                                          | Signed in                            |
| :------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------- |
| Logo                      | "Projective", link `/`, `aria-label` "Projective home"                                                                                                                                                                                                                                                                                                                                                         | same                                 |
| Nav (`aria-label` "Main") | "How it works" `/#how-it-works` · "Explore" `/explore` · "Pricing" `/pricing` · "Features" `/features`. "How it works" is live since L4 (its anchor exists; `core/header.ts` `LANDING_NAV_LINKS`), "Pricing" leads to the plans page since SBP S7 (it was the `/features#pricing` anchor from #349 until `/pricing` was built), "Features" since L5, carrying `aria-current="page"` on `/features` in the bar and the sheet (`isCurrentNavLink`); "Explore" joins the bar from `--bp-lg`, the menu sheet lists every link | same                                 |
| Actions                   | ThemeToggle (existing label) · "Sign in" `/login` · "Get started" `/join`                                                                                                                                                                                                                                                                                                                                      | ThemeToggle · **"Open app"** `/home` |

- Skip link "Skip to main content" → `#main-content`.
- `<title>`: **Projective — Hire a ready-made team with payment protection** `[A1]` `[B1]`
- meta description: **Hire a ready-made team and pay one stage at a time. Payment protection
  (escrow) holds your money safely, and the team is paid when you approve.** `[A1]` `[A2]` `[B1]`
  `[B2]`
- og:title / twitter:title: **Hire a ready-made team with payment protection** `[A1]` `[B1]`
  (`_app.tsx` renders no og:/twitter: tags today; L1/L4 add them for `/` and `/features`.)
- og:description / twitter:description: **Search freelancers, teams and services. Pay for each stage
  before it starts. The team is paid when you approve.** `[U1]` `[B3]` `[B2]`
- JSON-LD: Organization; WebSite with SearchAction → `{origin}/explore?q={search_term_string}`, the
  origin from `serverEnv().appUrl` (not the hard-coded `https://projective.app` in `seo.ts:23`);
  FAQPage with text identical to §4.10. **Drop** the SoftwareApplication `offers {price:"0"}` (no
  proof; §5.1). **As built (L4):** `core/landing-seo.ts` `landingGraph`, on the marketing pages'
  builders; the origin is `siteOrigin(ctx.url)` — `APP_URL`'s origin in production, else the
  request's own, the rule every public page uses; the FAQPage's questions and answers are
  `core/faq.ts`'s strings, the very ones the FAQ prints (fee or no fee), and no SoftwareApplication
  node is emitted.

### 4.1 Hero (`id="hero"`)

**Eyebrow (optional):** Ready-made teams · Payment protection `[A1]` `[B1]` — not set: the h1
already says "ready-made team", and a reader would hear it twice (§2.8).

**Headline options**

| #                   | h1                                                                 | Subline                                                                                                                               | Note                                                                                                                                                                  |
| :------------------ | :----------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1 — RECOMMENDED** | **Hire a ready-made team. Pay one stage at a time.** `[A1]` `[A2]` | **Search for a team that's already formed. Work starts only once it's paid for. They're paid when you approve.** `[A3]` `[B3]` `[B2]` | Names both differentiators, keeps "team" in the h1 and leads into the search bar; "held safely" never sits directly before "paid when you approve" here (#281 flag f) |
| 2                   | One team for each stage. `[A8]`                                    | Hire a ready-made team that applies, works and gets paid together. Work starts only once it's paid for. `[A4]` `[B3]`                 | Strong on teams, silent on safety in the h1                                                                                                                           |
| 3                   | Find your team. Keep your money safe. `[B1]`                       | Search freelancers, teams and services. Each stage's money is held safely. The team is paid when you approve. `[U1]` `[B1]` `[B2]`    | Strong on search, weaker on what makes it different                                                                                                                   |

**Search bar** (`role="search"`; no-JS form `action="/explore" method="get"`, fields `q`,
`category`)

- Label (visually hidden): "Search freelancers, teams, services and projects"
- Category picker: a native select, `aria-label` "Search in" (it announces its own value, so the
  name never repeats it; #287); on mobile an icon button, `aria-label` "Choose what to search (now:
  {label})", sheet title "Search in", close "Close". Options: **All** → `all` · **Freelancers &
  teams** → `freelancers` · **Services** → `services` · **Projects** → `projects` · **Businesses** →
  `businesses`. No **Products** option until digital-product delivery ships (W2): a product bought
  today is paid for but never delivered (wave 8 C1, #281 flag k).
- Static placeholder (screen readers, no JS, both reduced-motion channels): **Search teams, services
  and projects** `[U1]`
- Typewriter overlay (`aria-hidden`; off under either reduced-motion channel): "Try “brand
  identity”" · "Try “landing page”" · "Try “design system”" · "Try “motion design”" · "Try “mobile
  app”" `[U2]`. Source: this list first (#289 (D)), each term rendered only when `suggest()` returns
  a hit for it at SSR; while fewer than four survive, terms derived at SSR from the live
  `home.recommended.*[].title` (none repeating a kept term) top it up to four. With none left, the
  typewriter stays off and the static placeholder shows.
- Submit: **Search**. Shortcut hint: `/` "to search", `aria-keyshortcuts="/"` on the input at every
  width; the hint is hidden below `--bp-md` (it crowds the field at 375, mouse or not) and on
  touch-only devices (#289 (C)); never ⌘K (#282).
- Suggested chips: label "Try:" (never "Popular:"; `--lp-text-2`),
  `<nav aria-label="Suggested searches">`, terms SSR'd from `suggest({q:"",scope:"all"}).trending`
  (fallback: the typewriter terms that survived the SSR check), each → `explorePath('all', term)`;
  an empty list omits the row (known at SSR, no CLS). `[U3]`
- Dropdown sections: **Recent searches** (remove button `aria-label` "Remove “{term}” from recent
  searches", beside its option; the option's description "Press Delete to remove", referenced and
  never read out on its own; footer "Clear recent searches") · **Trending** · **People & teams** ·
  **Services** · **Projects** (no **Products** section until W2 ships).
- Rows and states: "Search Explore for “{q}”" · **No matches — search anyway** (accessible name "No
  matches for “{q}”. Search anyway") · "Searching…" (polite) · "{n} suggestions. Use the up and down
  arrows to choose." · failure: "Suggestions aren't available right now. Press Enter to search."

**CTAs** (per viewer; `userContext` from `ctx.state`)

| Label                 | Guest                     | Signed-in client  | Signed-in freelancer                              | Restricted (13–17) |
| :-------------------- | :------------------------ | :---------------- | :------------------------------------------------ | :----------------- |
| **Hire a team**       | `explorePath('teams')`    | same              | same                                              | same               |
| **Offer your skills** | `/join?intent=freelancer` | `/become-partner` | becomes **Find work** → `explorePath('projects')` | hidden             |

`/become-partner` is auth-guarded (a guest would bounce through `/login`), hence the guest mapping
(#284 flag).

**Hero theatre (V1 loop)** — a
`<figure role="img" aria-label="Example board: work starts once a task is paid for.">` whose board
subtree is `inert`; no `aria-hidden`, no figcaption. `[B3]` Fixture: board "Website refresh"; lanes
New · Ready · In Progress · Review · Completed (the project board's Statuses view, `[K1]`: "Fund
all" is that view's action, a stage's Tasks board reading "Fund stage"; #287); cards "Launch emails"
(Draft), "Logo v2" (Needs funding), "Homepage design" (In Progress, no tag: its lane says it, as on
the product's card; FLAG #287 (C)), "Case study" (in Review), "Brand colours" (Completed, Team
paid); header "1 task needs £400 to start" with "Fund all" `[K8]`. Static mid-state frame when
motion is off.

- Theatre link: **Try it yourself** → `/?demo=board#demo` (all widths), rendered once L3's demo
  stage renders `#demo` (#287).
- Toggle (from `--bp-md`, outside the inert figure): **Pause the example**, `aria-pressed`; stops
  the typewriter and the board loop (§2.7).

### 4.2 Why it's different (`id="why-different"`)

- h2: **One team, not five strangers.** `[A1]`
- H2 subtitle (the glossary's one allowed place): Team-as-a-service, made simple.
- Columns: **The old way** / **With Projective**

| Row              | The old way                                 | With Projective                                                              |
| :--------------- | :------------------------------------------ | :--------------------------------------------------------------------------- |
| Who you hire     | Five freelancers, hired one by one. `[Z1]`  | One ready-made team. They apply, work and get paid together. `[A4]`          |
| How it's priced  | Open-ended hourly billing. `[Z2]`           | A fixed price per stage, agreed before work starts. `[B7]`                   |
| When money moves | Pay up front for the whole job. `[Z3]`      | Pay one stage at a time. The team is paid when you approve it. `[A2]` `[B2]` |
| Keeping track    | Chase updates across email and chat. `[Z4]` | See every task on one board, from New to Completed. `[K1]`                   |
| Team pay         | Work out who gets what by hand. `[Z5]`      | Team pay splits automatically into each agreed share. `[N1]`                 |

### 4.3 How it works (`id="how-it-works"` — keep this exact id)

- h2: **How it works** · subline: From search to payday in six steps.

1. **Find your team.** Search for a ready-made team, or post your own project. `[A3]` `[L5]`
2. **Pay for the first stage.** Your money is held safely. Work only starts once it's paid for.
   `[B1]` `[B3]`
3. **The team gets to work.** Each task moves across its stage's board, from Ready to Review. `[K1]`
4. **Review the work.** Not quite right? Ask for changes. `[M1]` If the free rounds run out, extra
   rounds can be paid for where the terms offer them. `[M2]`
5. **Approve and pay.** The team is paid, minus the {platformFee} fee. `[B2]` `[C1]` Does the task
   have a next stage? Your wallet pays for it straight away when your balance covers it. You can
   switch this off for any stage. `[D1]` — without the fee: "The team is paid."
6. **The team withdraws.** Their money clears in 7 days. Then they withdraw it to their bank. `[E1]`
   `[E2]`

- Link: "See it work" → `#demo`. Art: §8.

### 4.4 Demo stage (`id="demo"`, `?demo=board|payments|booking|splits`)

- Eyebrow: See it work · h2: **See a project run, step by step.**
- Stage note (always visible): **Example only. No real money moves.** `[P9]`
- Role note: "You play both sides: the client pays and approves; the freelancer starts the work."
- Controls: "Start again" (its words are its accessible name, WCAG 2.5.3; #298 (D) dropped the
  `aria-label` "Reset the example"); frame mode "Previous step" / "Next step" / "Step {n} of
  {total}"; link **See everything Projective does →** `/features` (rendered since L5: the page
  controller hands `DemoStage` `features`).
- Posters (§8): each tab's poster is a server-rendered still of its demo's opening picture, drawn by
  the demo's own parts over its fixture (the Work board's real kanban; Payment protection's stages,
  stops and wallet; Booking's times on both clocks beside the group session; Team pay's release and
  rows), one `role="img"` named "Example work board with five columns." / "Payment protection
  example." / "Booking example." / "Team pay example.", `inert`, until the demo is live. The
  viewport's ratio is 3 / 4 below 480px, 4 / 3 to 1023px, 16 / 9 to 1279px and 2 / 1 from 1280px.
- Tabs: server-rendered, every tab is a link and its own tab stop (no JavaScript, no arrow keys);
  once the host hydrates, the open tab holds a roving tab stop. Below `--bp-md` the strip scrolls
  the open tab into view (a `?demo=` deep link included) and drops its trailing fade at its end.
- Tabs: **Work board** · **Payment protection** · **Booking** · **Team pay**

**Work board (`board`)**

- Caption (12 words): Work only starts once it's paid for. Approve, and it moves on. `[B3]` `[D1]`
- SSR description: Every job you post runs on a board. Work only starts on a task once it's paid
  for. Approve a stage, and the task moves on to its next stage. `[K1]` `[K3]` `[D1]`
- Poster alt: "Example work board with five columns."
- Frames (fixture "Homepage design", a £2,000 stage):
  1. “Homepage design” waits in Ready. Its tag says Needs funding. `[K2]` (#288 (G): the board shows
     the product's tag, `fundingTagState`, from the start)
  2. The freelancer tries to start it. Your wallet is short, so the board says no. `[K3]`
  3. You pay for the stage. The tag changes to Funded. `[K4]`
  4. Work starts. The task moves to In Progress, then Review. `[K5]`
  5. You approve. The team receives {net(200000)} after the {platformFee} fee. `[C4]` — without the
     fee: "You approve. The team is paid."
  6. The task moves to its next stage, paid for from your wallet. `[D1]` — second line: If your
     wallet is short, it waits until you pay for it. `[D2]`
- Microcopy: drag hint "Drag a card to try starting it." · keyboard help "To move a card: Space to
  pick up, arrow keys to move, Enter to drop, Escape to cancel." · refusal **"Needs funding. Pay for
  this stage before work starts."** `[K3]` · client drops an unclaimed card: "A freelancer starts
  this task by claiming it." `[K6]` · approve button **Approve and pay** · paid moment "Team paid ·
  clears in 7 days" `[E1]` · "Move to…" (only where a card cannot be dragged: a disclosure whose
  lanes are buttons, named "Move to… “{card}”").
- Control rules (#298 (C)): one filled control on the board — the followed task's money action (Pay
  for this stage, later Approve and pay) is tier 1 amber, any other card's tier 4 outlined until it
  is next. The freelancer who claims "Homepage design" is the fixture's Noor, so the card carries an
  assignee in every work lane. A card's accessible name is its title, stage, tag and price; after
  Pay, focus stays on the paid card; a frame's announcement includes its second line.
- Live region: "Moved “{card}” to {lane}." · "Can't start “{card}” yet. It needs funding first." ·
  "Paid for “{card}”. It can start now." · "Approved. The team receives {net(200000)}. It clears in
  7 days." (without the fee: "Approved. The team is paid. It clears in 7 days.")

**Payment protection (`payments`)**

- Caption (12 words): Your money is held safely. The team is paid when you approve. `[B1]` `[B2]`
- SSR description: Follow a £5,000 project in three stages. Each stage's money is held safely before
  work starts. When you approve, the team is paid, minus the {platformFee} fee. `[B6]` `[B3]` `[B2]`
  `[C1]`
- Fixture: wallet £5,000; stages £1,500 / £2,000 / £1,500. Stepper: Held safely → You approve → Team
  paid → Clears in 7 days → Withdraw to bank.
- Frames:
  1. You pay £1,500 for Stage 1. It's held safely, marked Funded. `[K4]` — second line: Your wallet
     goes down by exactly £1,500, with no fee on top. `[C2]`
  2. The team works. Your money stays held. `[B1]`
  3. You approve. The team receives {net(150000)} after the {platformFee} fee. `[C4]` — without the
     fee: "You approve. The team is paid."
  4. Their money clears in 7 days. Then they withdraw it to their bank. `[E1]` `[E2]`
  5. Stage 2 is paid for from your wallet, so work keeps going. `[D1]`
  6. Work stopped on Stage 2? Half its time has passed, so the team has earned at least 50%. Pick
     50%, 75% or 100% done. `[F2]` — second line: At 50%: the team gets
     {fairExit(200000, 50).payout}. You get {fairExit(200000, 50).refund} back, fee-free, when the
     48-hour contest window closes. `[F5]` `[F4]`
- Fair Exit controls: toggle "Try Fair Exit"; radio label "How much of the stage was done?"; the
  radios offer only the tiers at or above Stage 2's floor (50%, 75%, 100%); results "Team receives
  {x} · after the 48-hour contest window, then clears in 7 days" / "Back to you {y} · when the
  48-hour contest window closes, no fee" `[F3]` `[F4]`; the stage then reads "Cancelled" `[F6]`.
  Figures on £2,000 are `{fairExit(200000, 50 | 75 | 100)}` (payout / refund); §5 F5 carries
  today's arithmetic. `[F5]` The tiers, the floors and the 48 hours come from
  `core/fair-exit-rule.ts`, pinned to `@projective/types/projects` and the seeded
  `fair_exit_contest_hours` by `fair-exit-rule.test.ts`. **Stage 2's 50% floor ("half its time has
  passed") is a fixture of the example, not a server figure — an owner may want to look at it.**
- Withdraw outcome: "Withdrawal started. Stripe sends it to the bank." `[E2]` · wallet labels
  "Clearing · 7 days" → "Available" `[E1]`; at "Withdraw to bank" the team's money is in one place,
  the ledger line "The team · Withdrawal started" `[E2]`, and Available is empty: a started
  withdrawal debits it at once (`finance.begin_payout`, `mig/00001240:381-383`; #298 (H)).

**Booking (`booking`)**

- Caption (13 words): Pick a time in your time zone. Moving a group session? Attendees vote. `[J8]`
  `[J10]`
- SSR description: Pick a session time from the freelancer's live availability, shown in your time
  zone. Moving a group session? Offer new times, and it moves only if more than half agree. `[J8]`
  `[J10]`
- Fixture: you in London, the freelancer in New York; frames 4–5 switch to a group session with
  three attendees plus the host. The freelancer's minimum notice is 2 hours, a provider setting
  (`call_settings.min_notice_minutes`; the default is 12 hours), so this afternoon's times are open
  this morning — and a session booked for this afternoon starts inside the 12-hour reschedule
  lockout, so moving it is refused `[J11]` (#298).
- Frames:
  1. Times show in your time zone. We tell you the freelancer's too. `[J8]`
  2. Taken times stay on the list, greyed out. `[J9]` (the demo shows no visible reason; as in the
     product, the reason is in the slot's accessible name only)
  3. Pick 3 pm. The session is booked, and your payment is held. `[J2]`
  4. Group session? The host offers two new times. Three attendees vote. `[J10]`
  5. Two of three pick Thursday. More than half agree, so it moves when voting closes. `[J10]`
  6. Add it to Google Calendar, Outlook or any calendar app. `[J12]`
- Microcopy: "Times shown in your time zone (London). The freelancer is in New York." `[J8]` · "Book
  3:00 pm" · "Propose a new time" · tally "{votes} of {eligible} votes · needs {quorum}" · outcomes
  "Moved to Thu 3:00 pm" / "No majority. The original time stands." `[J10]` · lockout "Too late to
  move this. It starts in under 12 hours." `[J11]`

**Team pay (`splits`)**

- Caption (12 words): Approve a stage and the team's pay splits into each agreed share. `[N1]`
- SSR description: See a £2,000 stage payment reach a three-person team. The {platformFee} fee comes
  off, then the team's vault share. The rest splits into each member's agreed share, to the penny.
  `[C1]` `[N1]` `[N4]`
- Fixture: Owner, Designer, Developer; vault 10% (a fixed fixture value, never a control).
- Frames:
  1. A £2,000 stage is approved. The {platformFee} fee leaves {net(200000)}. `[C4]`
  2. The team keeps 10% in its shared vault: {vault}. `[N2]`
  3. The rest splits three ways: {shares}. `[N3]` (shown as 33.34% / 33.33% / 33.33%)
  4. Any spare penny goes to the vault. It all adds up. `[N4]` (the vault then shows {vault} plus
     the dust)
  5. Try custom shares: 50%, 30% and 20%. Watch the amounts change. `[N5]` ({shares}; the vault
     unchanged)
  6. Each share clears in 7 days. Then members can withdraw it. `[E1]` `[E2]`
- Controls: radios **Example even split** / **Custom split** (a real team's stakes are whatever its
  money manager set, `[N1]`); a fixed line, not a control: **This team keeps 10% in its vault.**
  `[N2]`; validation "Shares must add up to 100%." `[N5]`; row format "{role} · {pct} · {amount} ·
  clears in 7 days".
- Static text, not a control: **Coming soon with Pro Team: a finder's fee, or paying everything into
  the team vault.** `[N8]`

### 4.5 Ways to work (`id="ways-to-work"`)

- h2: **Work the way you want.** · subline: Pick a single job, an ongoing workflow or a live
  session. `[L4]`

| Tile                    | Body                                                                                                                                                                                                                                               | Link label → target                                                                                              |
| :---------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------- |
| **A single job**        | One clear piece of work, delivered in milestones. Each milestone is paid for as it starts. `[L1]`                                                                                                                                                  | "Post a single job" → `/projects?create=1` (the Quick-Init modal; a guest signs in and returns via `redirectTo`) |
| **An ongoing workflow** | Ongoing work, task by task, across several stages. Each task is paid for when someone picks it up. `[L2]` `[K7]`                                                                                                                                   | "Browse ongoing work" → `/explore?category=services&model=Pipeline`                                              |
| **A live session**      | Book time with an expert: one session, a block, or a seat in a group. `[J1]` Your payment is held. It goes to them 24 hours after each session ends, unless you report a no-show. For a group seat, that's 24 hours after the last session. `[J2]` | "Browse live sessions" → `/explore?category=services&model=Session&model=Group+Session`                          |

- Small print: Need just one thing done? Start with a single task: one deliverable, one price.
  `[L3]`
- Rails (each hidden when null or < 4 items; no empty state): "Services" → "See all services"
  `explorePath('services')` (§4.5 drew "Popular services"; the rail is `home.recommended.services`,
  ranked by the marketplace's quality score, which measures no popularity, so the title claims
  nothing until the owner rules — #301 (C)) · "Open projects" → "See all projects"
  `explorePath('projects')` · "Ready-made teams" → "See all teams" `explorePath('teams')` (hidden on
  the dev seed: 3 teams) · "Freelancers" → "See all freelancers" `explorePath('freelancers')`. **No
  products rail.** `[U4]`
- Rail microcopy: region `aria-label` "{title}, {n} items"; scroll buttons "Scroll {title} back" /
  "forward"; card byline "by {ownerName}"; avatar `alt=""`.
- As built (L4): each way prints its body as two paragraphs — what it is, then when the money moves
  ("Each milestone is paid for as it starts." · "Each task is paid for when someone picks it up." ·
  "Your payment is held. …") one register quieter — the words above unchanged.
- Rail price line (as built, #301 FLAG (k)): Explore's own starting-price rule (`servicePriceLine`
  over `serviceStartingPrice`, `core/rails.ts`) in the listing's own currency, never converted: one
  figure, "from" only when it is a range's floor, and its unit — "£80 / session", "from £47.50 /
  ticket", a freelancer's "from £120"; a project card prints its budget; a team prints no price. The
  drawn "from £###" is that rule's shape, not a literal. A brief (project) card has no picture
  (projects carry no media): "by {ownerName}", its title, its description and its stages as inline
  meta ("Discovery · Design"), the title first in the source so the link's name opens with it (the
  byline is drawn above it, #301 (F)).

### 4.6 Payment protection (`id="payment-protection"`, editorial serif voice)

- Eyebrow: Payment protection · h2: **Money held safely, stage by stage.** `[B1]` `[A2]`
- **Explainer line (the one "escrow" in the page body):** This is payment protection (escrow): when
  you pay for a stage, the money is held safely before any work starts. `[B5]`

| h3                                       | Body                                                                                                                                                                                             |
| :--------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Held before work starts                  | Work only starts once the stage is paid for. `[B3]` Until then, the task can't move into work. `[B4]`                                                                                            |
| Paid when you approve                    | The team is paid when you accept their work or approve the stage. `[B2]`                                                                                                                         |
| A fair way out                           | If work stops, end the stage with Fair Exit. `[F1]` The time passed and the work sent in set the least the team has earned, and you can pick more: 0%, 25%, 50%, 75% or 100%. `[F2]` After the 48-hour contest window, in which the team can contest the tier, the rest comes back to you, fee-free. `[F4]` |
| Missed sessions                          | Booked a live session that didn't happen? Report a no-show, and a Projective reviewer decides. `[J3]` `[J5]`                                                                                     |
| Checked before they take on project work | Stripe checks a person's photo ID and bank details first. Only then can they take paid project work, join a team or withdraw earnings. `[H1]`                                                    |
| Clears in 7 days                         | When you approve, the team's money clears in 7 days. Then they can withdraw it. `[E1]` `[E2]`                                                                                                    |
| Refunds without fees                     | Refunds go straight back into your Projective wallet, with no fee. `[G1]`                                                                                                                        |
| Every penny on record `[I1]`             | Every change to a wallet balance is written to a log that can't be edited or deleted. `[I1]` Balances are checked against it every night. `[I2]` Each payment goes out once, never twice. `[I3]` |

- Links: "Read the payment protection terms" → `/legal/escrow-terms`, rendered only once a lawyer
  has reviewed the escrow terms in effect (`reviewedAt` set; `core/protection-terms.ts`) — §9 row
  8's gate, the stricter of the two, until the owner rules (#301 (B)) · "Get help with payments" →
  `/help`.
- The points are one column of labelled rows (a ledger: the h3 a label beside its body from
  `--bp-md`), beside the rail from 1280px — never the grid For freelancers and teams uses (#301
  (D)).
- Figure (as built, L4; the payment protection demo's own words, `core/demos/payments-model.ts`):
  the caption "Where the money is", then the five stops — **Held safely** · before any work starts
  `[B6]` → **You approve** `[B2]` → **Team paid** · minus the {platformFee} fee `[C1]` → **Clears in
  7 days** `[E1]` → **Withdraw to bank** `[E2]` — then "Fair Exit on a £2,000 stage" · "At 50%: the
  team gets {payout}. You get {refund} back, fee-free, when the 48-hour contest window closes."
  `[F5]` `[F4]` (`fairExitSplit`, mirroring `fn_fair_exit_split`). With no fee the fee clause and
  the Fair Exit line drop.

### 4.7 The numbers so far (`id="numbers"`)

- h2: **The numbers so far** · subline: Counted from real payments on Projective, as of {asOf}.
  `[Y4]`

| Tile | Figure                               | Label                                                                                                                                                                                              |
| :--- | :----------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | {totalValueProtected}                | **Money protected so far** (P4's currency with its code; never converted, no "approx.": a total P4 converted across currencies, `totalValueProtected.converted`, hides the tile — #301 (A)) `[Y1]` |
| 2    | {stagesDelivered}                    | **Stages delivered** (footnote follows P4's definition) `[Y2]`                                                                                                                                     |
| 3    | {medianFundingToApprovalHours} hours | Half of approved stages were approved within this time of being paid for. `[Y3]`                                                                                                                   |

- No fee tile: the wireframes draw three figures, and the fee lives in Pricing (§4.9).
- Hide/omit: a tile is hidden when its field is `null` (P4 nulls anything below `minN`); the
  section, h2 included, is omitted when all three are null or the result is not ok.
- Never show a 0, a dash, a lingering skeleton, padded or estimated values, or anything from
  `LandingPayload.stats` / `search.platform_stats` (§5.1).
- Format: amounts rounded **down** to the whole unit and printed as the floor they are, "At least
  {totalValueProtected}" (#277 (i): published floored to two significant figures; "Over" would be
  false at the exact floor); the median rounded **up** to the whole hour so "within" stays true;
  `tabular-nums`; `{asOf}` as a UTC date ("17 Oct 2026").
- Development: the Dev Context Switcher's `landingMetrics` axis forces the threshold result (§6).
- As built (L4, #301 FLAG (k)): tile 2's footnote reads **Approved and paid out.** — P4's definition
  (an approved or paid stage with an escrow released to a payee) `[Y2]`; the h2 is in the
  section-header register, the figures in the display register, and the three labels in sentence
  case in the body register (tile 3's label is a sentence, as the wireframes draw it).

### 4.8 For freelancers and teams (`id="for-freelancers"`)

- Eyebrow: For freelancers and teams · h2: **Earn together. Get paid together.** `[A4]` · subline:
  Join a team or start one. Apply for work as one unit. `[A7]`

| h3                      | Body                                                                                                                                                                                |
| :---------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pay that splits itself  | When a stage is approved, the team's payment splits automatically into each member's agreed share. `[N1]`                                                                           |
| See each share first    | Whoever manages the team's money sees each person's share before a payment lands. `[N6]`                                                                                            |
| Every penny adds up     | Splits add up to the penny. Any leftover penny stays in the team vault. `[N4]`                                                                                                      |
| Clears in 7 days        | Each member's share clears in 7 days. Then they can withdraw it to their bank. `[E1]` `[E2]`                                                                                        |
| Workload limits         | The board won't let anyone claim a task that would push them past their workload limit. `[O1]`                                                                                      |
| Agree who owns the work | Every project states up front who owns the finished work: a full transfer, a licence, shared ownership or Projective's partner terms. It's written into the project's rules. `[P1]` |
| Free to split           | Split evenly or set custom shares, free on every team. `[N7]` Coming soon with Pro Team: a finder's fee, or paying everything into the team vault. `[N8]`                           |
| Verified by Stripe      | Verify with a photo ID, a quick selfie and your bank details. `[H5]`                                                                                                                |

- Small print: Buying, selling and joining teams unlock at 18. `[Q2]`
- CTAs: **Offer your skills** (§4.1 mapping) · **Find open projects** → `explorePath('projects')`
- Figure (beside the head from `--bp-lg`; the section leads with it, #301 (D)): a still of V5 —
  "Example · a £2,000 stage", V5 frame 1 ("A £2,000 stage is approved. The {platformFee} fee leaves
  {net(200000)}.") and frame 2 ("The team keeps 10% in its shared vault: {vault}."), the bar drawn
  from the amounts, the rows to the penny — amounts only, so nothing prints shares on two bases —
  and frame 4 ("Any spare penny goes to the vault. It all adds up."). `[C4]` `[N2]` `[N3]` `[N4]`

### 4.9 Pricing (`id="pricing"`)

- h2: **A {platformFee} fee. You pay the price you see.** `[C1]` `[C2]` ("flat" stays out until
  legal confirms it against per-payer negotiated rates, #281 flag j)
- Body: The fee comes out of the team's payment when it's paid out. `[C3]` You pay the stage price,
  with nothing on top. `[C2]` There's no fee on refunds. `[C7]`
- Worked example (SSR, visible without JS): **On a £2,000 stage you pay £2,000. The team receives
  {net(200000)} after the {platformFee} fee.** `[C4]`
- Rounding example: On a £10.50 stage, the fee is {fee(1050)} and the team receives {net(1050)}.
  `[C5]`
- Calculator (`PricingCalculator.island`): input **Stage price**, prefix "£", hint "Type what one
  stage costs.", default 2000. Rows **You pay** {price} · "From the team's payment:" **Projective
  fee ({platformFee})** {fee} · **The team receives** {price − fee}. Notes: "Clears in 7 days, then
  they can withdraw it." `[E1]` · "We round the fee down to the nearest penny." `[C6]` · "Paying a
  team? The team's vault share comes off, then the rest splits into each member's share." `[N9]` ·
  "Example only." `[P9]` (the wireframes' note: the figures are exact for a stage paid as ONE
  payment at the standard rate; SQL takes the fee once per ticket's escrow at the payer's own rate,
  `fn_escrow_fee_bp`, so a stage split across tickets or a negotiated rate can differ — #301 (E)).
  With no JavaScript the controls' cell reads "Stage price £2,000" as text, and the controls take
  the same cell on hydration (no dead control, no shift). Empty "Type a stage price to see who gets
  what." (also spoken by the live region, and the field is described by it) · invalid "Use numbers
  only, like 2000 or 2000.50." · live region "You pay {price}. The team receives {net}."
- As built (L4, #301 FLAG (k)): the band's section header **Pricing**; the quick picks follow a
  **Try:** label — £500 · £2,000 · £5,000, underlined text buttons; the steppers are named "Take
  £100 off the stage price" / "Add £100 to the stage price"; a price above £10,000,000 reads as the
  invalid message (there is no separate one). Without the fee the panel, the worked and the rounding
  examples are omitted.
- **Must not show:** the client paying the price plus the fee, card fees or a processing line, a fee
  on refunds, instant payout, the word "flat".

### 4.10 Common questions (`id="faq"`, `<details>`; FAQPage JSON-LD uses the same text)

1. **Is my money safe? (How escrow works)** — Projective uses payment protection (escrow). When you
   pay for a stage, the money is held safely. Work can't start until it is. The team is paid when
   you accept their work or approve the stage. If work stops, Fair Exit lets you end the stage
   fairly. `[B5]` `[B3]` `[B2]` `[F1]`
2. **Who pays the {platformFee} fee?** — The team does. A {platformFee} fee comes out of their
   payment when it's paid out. On a £2,000 stage you pay £2,000, and the team receives
   {net(200000)}. There's no fee on refunds. `[C3]` `[C4]` `[C7]`
3. **What if the work stops halfway?** — End the stage with Fair Exit. The time passed and the work
   sent in set the least the team has earned, and you can pick more: 0%, 25%, 50%, 75% or 100%. The
   team is paid that share, minus the {platformFee} fee. The rest comes back to you, with no fee,
   when the 48-hour contest window closes. `[F1]` `[F2]` `[F3]` `[F4]`
4. **When does the team get paid?** — When you approve, the team's money clears in 7 days. Then they
   can withdraw it to their bank through Stripe. The smallest withdrawal is £10. `[E1]` `[E2]`
   `[E3]`
5. **Where do refunds go?** — Refunds go straight back into your Projective wallet, with no fee. Use
   the money again, or withdraw it to your bank. Withdrawing needs a bank account set up through
   Stripe. The smallest withdrawal is £10. `[G1]` `[G2]` `[E4]` `[E3]`
6. **Do I need to show ID to hire?** — No. Clients pay by card or from their wallet, with no ID
   check. `[H2]` People who take on project work are checked instead. `[H3]` Stripe checks a
   person's photo ID and bank details first. Only then can they take paid project work, join a team
   or withdraw earnings. `[H1]` A business must be verified before it can spend from its shared
   business wallet. `[H4]`
7. **How do ready-made teams work?** — A ready-made team applies for a stage of your project as one
   unit. They work together and get paid together. `[A5]` `[A4]` Every team that applies has at
   least two members, and everyone paid from it is verified. `[A6]` When you approve a stage, the
   team's pay splits automatically into each member's agreed share. `[N1]`
8. **What if a live session doesn't happen?** — Report a no-show once the session has started, and
   within 24 hours of it ending. `[J3]` The expert has 48 hours to reply. `[J4]` Then a Projective
   reviewer decides: pay the expert, refund you, or split the payment. `[J5]` Cancel more than 24
   hours before the session (for a group, before its first session) and you get a full refund.
   `[J6]` Cancel later and the expert keeps the payment. `[J7]`

- Link under the list: **More answers in Help** → `/help` — under the list in the source and on the
  page at every width (the 1280 frame's left-column placement put it before the questions visually
  and after them in the tab order; #301 (F)).
- With the fee unavailable (§4): question 2 reads **Who pays the fee?** and its example ends "…you
  pay £2,000, and the team is paid." (new wording for the no-fee fallback, held for the owner — #301
  FLAG (f)).

Alternate question: **How old do I need to be?** — You need to be 13 to join. `[Q1]` Buying, selling
and joining teams unlock at 18. `[Q2]`

### 4.11 Final CTA (`id="get-started"`)

- h2: **Find your team.** · subline: Search for the help you need. Pay safely, one stage at a time.
  `[U1]` `[A2]` `[B1]`
- The search is the shared hero `SearchBar` (Decision #358; it replaced the second `HeroSearch`
  instance), the page's only search, so it holds the `/` shortcut.
- CTAs: **Hire a team** · **Offer your skills** (§4.1 mapping). Footer: PublicFooter, unchanged but
  for its site-wide plain-language copy (#289 (B), §9 row 21).
- As built (L4, before #358): no "Try:" line under the search; its search landmark was named by the
  h2 (`aria-labelledby="get-started-title"`) (#301 (F)).

### 4.12 `/features` (L5)

- h1: **Everything Projective does** · subline: Try each feature with example data. No real money
  moves. `[P9]`
- Live tiles: "Try it" (`aria-label` "Try {title}") and "Learn more" → `/help`; coming-soon tiles:
  no buttons. **As built (L5):** rows, not tiles (#288). "Try it" only on the four demo rows (Work
  board, Booking, Payment protection, Team pay); "Learn more" only where the help article exists,
  linked to it (`/help/<category>/<article>`), its name "Learn more: {title}" (the title visually
  hidden); a Coming soon row has neither. **AMENDED by #302 (A) (FLAG: owner to confirm):** "Try it"
  has no `aria-label`; its name is its visible words, then the title visually hidden — "Try it:
  {title}" — since "Try {title}" does not contain the visible "Try it" (WCAG 2.5.3 Label in Name,
  the rule #298 (D) applied to "Start again").
- Rendered as built (L5), no claim tag needed (labels and the page describing its controls): the
  section header **Features** above the h1; the chapter navigation, a landmark named **Chapters**,
  and each chapter's number **01**–**05** in the section-header register; the chapter h2s **Find &
  hire** · **Run the work** · **Money** · **Trust** · **Coming soon**; a Coming soon row's own
  "Coming soon:" lead set as its label; the "Try it" dialog, titled with the row's h3 over its
  one-line description, with the stage note **Example only. No real money moves.** `[P9]`, **Start
  again** and the row's "Learn more"; the stills keep §4.4's names ("Booking example." for Find &
  hire, "Example work board with five columns.", "Payment protection example."; #302 (C) retired the
  placeholder stills and their `alt`s). `/about` links here once, after its walkthrough: **See
  everything Projective does** (P4's own copy, `ABOUT_TOUR_COPY.more`).
- Meta title: "Projective features — teams, boards and payment protection" `[A1]` `[K1]` `[B1]`;
  description: "See everything Projective does: ready-made teams, work boards, booking, team pay and
  payment protection for every stage." `[A1]` `[K1]` `[J8]` `[N1]` `[B1]`

| Chapter              | Tile                     | One-line description                                                                                                                                    |
| :------------------- | :----------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Find & hire          | V8 Search as you type    | Search people, teams, services and projects, with suggestions as you type. `[U1]`                                                                       |
|                      | V11 Team builder         | **HELD** — not on the page until its demo exists (#302 (B)); it returns with "Sketch the team you need, then find teams like it." `[W1]`                |
|                      | V13 Services & sessions  | Book a live session. Your payment is held until 24 hours after it ends. `[J2]` Small print: Coming soon: digital products with instant download. `[W2]` |
| Run the work         | V1 Work board            | Every job you post runs on a board. Work starts once it's paid for. `[K1]` `[B3]`                                                                       |
|                      | V3 Timeline              | See every stage on a timeline. Zoom out to months or in to days. `[T1]`                                                                                 |
|                      | V4 Booking               | Pick a time in your time zone. Moving a group session? Attendees vote. `[J8]` `[J10]`                                                                   |
|                      | V9 Ways to work          | See how a task, a job, ongoing work and a session each run. `[L4]`                                                                                      |
|                      | V6 Team room             | Chat and share files in one room. `[R1]` New messages mask contact details mid-project. `[R2]`                                                          |
| Money                | V2 Payment protection    | Pay for each stage before it starts. The team is paid when you approve. `[B3]` `[B2]`                                                                   |
|                      | V5 Team pay              | Watch a stage payment split into each member's agreed share, to the penny. `[N1]` `[N4]`                                                                |
|                      | V10 Your currency        | **HELD** — not on the page (#281; §5.1)                                                                                                                 |
|                      | V12 Fair Exit & no-shows | If work stops, end the stage fairly. `[F1]` Missed a session? Report a no-show. `[J3]`                                                                  |
| Trust                | V16 Verification         | Stripe checks ID and bank details before anyone takes paid project work. `[H1]`                                                                         |
|                      | V7 Files & sharing       | Preview files and share links that expire. `[S1]` `[S2]` Program files like .exe are refused. `[S3]`                                                    |
| Coming soon (static) | V14 Sell your best work  | Coming soon: turn great work into a template you can sell, with a share for the client who commissioned it. `[X1]` (never "Blueprint")                  |
|                      | V15 Connected tools      | Coming soon: link the tools your team already uses. `[X2]` (no brand names)                                                                             |
|                      | Tax pot                  | Coming soon: set money aside for tax automatically. `[X3]`                                                                                              |

Every live tile's one-line description is under 15 words (the work order's §2.6: "every visualizer's
caption is under 15 words"; V13's Coming soon line is small print, not the caption); the static
Coming soon tiles have no visualizer. "Every job you post runs on a board" on V1 is held to `[K1]`'s
proof: every client-created archetype, a Task included, has the board (a Task drops only Timeline
and Calendar, `features/projects/core/task-project.ts:38`). A session engagement is a project too
(`project_format` `session`) but has no board (`features/projects/core/session-model.ts:54`), so the
line never says "every project".

---

## 5. Claims table (decision h, #281)

**The gate.** Every factual sentence in §4 carries a tag that resolves to a row here. Status is one
of **Shipped** (code or a decision proves it), **Live metric** (rendered only from P4 above its
threshold), **Coming soon** (labelled as such on the page), **Model** (describes a way of working,
names no company and states no figure) or **Page fact** (true by the landing's own construction,
proved by an L3/L6 test). **Blocked on <flag>** marks a sentence true on the normal path that a
known code path still contradicts: it is built like any other row, and L6 fails the launch gate
while the named flag's fix is not on main (#285 (E)). **Live metric — pending P4** marks a metric
whose service is not in this branch yet. Since L4 no row carried either: #290 is on main (B1, B5,
B6) and P4 is on this branch (Y1–Y4); L6 marks Y4 blocked on #303 (c). L6 walks this table sentence
by sentence against the rendered page and pastes it into its report. A sentence with no row is
deleted, not shipped.

Paths are relative to the repo root; `mig/` = `supabase/migrations/`.

| #   | Sentence as it appears on the page                                                                                                                                                                                                                                                                                                                             | Section                                                                                               | Status                                                                     | Proof                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| :-- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | Hire a ready-made team. / One team, not five strangers. / Hire a ready-made team with payment protection. / Ready-made teams                                                                                                                                                                                                                                   | h1 · title · og:title · eyebrow · meta · why h2 · /features meta                                      | Shipped                                                                    | A team applies and is seated as one applicant: `mig/00001130_functions_projects_stages.sql:891-929` (`fn_assert_team_can_apply`, used by `apply_to_seat` and `apply_to_project`); the team is the escrow payee, `mig/00001200_functions_finance_core.sql:325-349` (`fn_ticket_payee`); teams are an Explore category, `packages/types/explore/items.ts:31-41`; Decisions #196, #228 (E)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| A2  | Pay one stage at a time.                                                                                                                                                                                                                                                                                                                                       | h1 · meta · why · protection h2 · final CTA                                                           | Shipped                                                                    | One escrow per ticket per stage, held separately: `mig/00001200_functions_finance_core.sql:370-519` (`fn_hold_ticket_escrow`); one held base escrow per ticket, Decision #189; whole-stage funding while open/assigned/in progress, Decision #197                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| A3  | Search for a team that's already formed. / Search for a ready-made team, or post your own project.                                                                                                                                                                                                                                                             | hero subline · how it works 1                                                                         | Shipped                                                                    | Teams are searchable (`items.ts:31-41`; teams fold into `freelancers`, `packages/backend/services/explore/query.ts:143-152`); a team is published, has ≥ 2 active members and payout-ready shareholders before it can apply (`mig/00001130:891-929`) — nothing checks shared history or past work together, so never "a team that already works together" (§5.1); clients create projects, `packages/types/projects/setup.ts:907,973-984`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| A4  | They apply, work and get paid together. / Earn together. Get paid together.                                                                                                                                                                                                                                                                                    | why · FAQ 7 · freelancers h2 · hero option 2                                                          | Shipped                                                                    | Apply as one (`mig/00001130:891-929`), seated as one assignee (`mig/00000003_enums_core.sql:17` `assignment_type` team), paid as one payee then split (`mig/00001200:325-349`, `:752-754`, `fn_split_team_payout` `:176`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| A5  | A ready-made team applies for a stage of your project as one unit.                                                                                                                                                                                                                                                                                             | FAQ 7                                                                                                 | Shipped                                                                    | `apply_to_project(p_project, p_stage, …)` with a team applicant, `mig/00001130:1034-1040` ("to a stage (optionally one of its staffing roles)", `:1207`); team gate `:891-929`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| A6  | Every team that applies has at least two members, and everyone paid from it is verified.                                                                                                                                                                                                                                                                       | FAQ 7                                                                                                 | Shipped                                                                    | `mig/00001130:891-929` (≥ 2 active members, published, every shareholder payout-ready); `mig/00001210_functions_finance_kyc_wallet.sql:34-56` (`fn_team_shareholders`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| A7  | Join a team or start one. Apply for work as one unit.                                                                                                                                                                                                                                                                                                          | freelancers subline                                                                                   | Shipped                                                                    | `org.create_workspace` team, `mig/00001020_functions_org_entities.sql:1097-1167`; joining gated by payout readiness (`:1134`, `:1909`); apply as one, `mig/00001130:891-929`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| A8  | One team for each stage.                                                                                                                                                                                                                                                                                                                                       | hero option 2 (not recommended)                                                                       | Shipped                                                                    | A team applies to a stage (`apply_to_project(p_project, p_stage, …)`, `mig/00001130:1034-1040`, `:1207`) and holds only the stages it is accepted on; a team payee per ticket, `mig/00001200:325-349`. Never "one team for the whole job" (§5.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| B1  | Your money is held safely. / Each stage's money is held safely. / Find your team. Keep your money safe. / Money held safely, stage by stage. / The team works. Your money stays held. / …with payment protection / Payment protection                                                                                                                          | title · og:title · eyebrow · hero option 3 · meta · demo V2 · protection · final CTA · /features meta | Shipped                                                                    | `mig/00001200:370-519` (`fn_hold_ticket_escrow` inserts `finance.escrows` status `held` at :474 and debits the payer's wallet `escrow_hold` at :491); release only flips a `held` row, `:709-779`; Decisions #165, #188. The one door that released a held escrow with no approval — an assignee's workload report — is closed by Decision #290 (fix `52dbbae3`, on main through `e17ef2c4`, on this branch through `5494eafb`): filing now suspends the ticket (`reported_hidden`, its assignee and hold kept, nothing credited), `projects.fn_open_workload_report` `mig/00001140:51-91`, and each way out resumes the work with the hold intact (`fn_resume_reported_ticket`, `:93-111`); probe `supabase/probes/workload_report_suspension.sql`. An assignee cannot take themselves off a ticket to trigger the removal release either: the _Manage tickets_ WITH CHECK keeps `current_assignee_id = auth.uid()` (`mig/00002011:355-375`) and `release_ticket_to_backlog` is revoked from every client role (`mig/00002510:1263-1270`). Was **Blocked on #281 (f)** until #290 reached main (§9 row 5) |
| B2  | They're paid when you approve. / The team is paid when you approve. / The team is paid when you accept their work or approve the stage.                                                                                                                                                                                                                        | hero · meta · og · why · how 5 · V2 · protection · FAQ 1                                              | Shipped                                                                    | Accepting a submission settles its ticket, `mig/00001150_functions_projects_stage_funding_submissions.sql:452` → `fn_settle_ticket_stage` `:1404-1461`; `approve_stage` `:1518-1700` (review authority + `hire` on a business; stage → `paid` at :1633); release `mig/00001200:716-779`; Decision #194. Deliberately never "only" — see §5.1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| B3  | Work only starts once it's paid for. / Work only starts once the stage is paid for. / Work starts only once it's paid for. / Work starts once it's paid for. / Pay for each stage before it starts. / Work can't start until it is. / Example board: work starts once a task is paid for.                                                                      | hero options 1–2 · how 2 · demo · protection · FAQ 1 · og · /features                                 | Shipped                                                                    | DB trigger refuses entering `claimed`/`in_progress`/`in_review` without a `held` escrow on every update path, `mig/00001110_functions_projects_ticket_guards.sql:371-377` (PF402 `not_held`), fired by `mig/00001850_triggers_projects_tickets.sql:41-44` (AFTER UPDATE only: a direct INSERT of a ticket already in a work state skips it — `Manage tickets` WITH CHECK `mig/00002011:355-374`, table grant ALL `mig/00002500_permissions_schema_grants.sql:121`; #281 flag (w)); pure mirror `workColumnLocked`, `packages/types/projects/board.ts:351-390`; Decisions #165, #170. Personal (13–17) projects carry no money and are exempt (#192)                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| B4  | Until then, the task can't move into work.                                                                                                                                                                                                                                                                                                                     | protection                                                                                            | Shipped                                                                    | The work-entry gate refuses `claimed` / `in_progress` / `in_review` without a held escrow, `mig/00001110:371-377`; the tag is not "Needs funding" here: a priced, described, unfunded ticket reads Draft, and Needs funding only after a refused hold or for work already running without one, `packages/backend/services/finance/funding-state.ts:158-173`; labels `apps/web/features/projects/core/funding-ui.ts:15-25`; Decision #169                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| B5  | This is payment protection (escrow): when you pay for a stage, the money is held safely before any work starts. / Projective uses payment protection (escrow). When you pay for a stage, the money is held safely.                                                                                                                                             | protection explainer · FAQ 1                                                                          | Shipped                                                                    | B1 + B3 (was **Blocked on #281 (f)**, closed by #290). FAQ 1 never opens "Yes." (§5.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| B6  | Each stage's money is held safely before work starts.                                                                                                                                                                                                                                                                                                          | V2 SSR · protection figure                                                                            | Shipped                                                                    | B1 + B3 (was **Blocked on #281 (f)**, closed by #290); the protection figure's first stop, "Held safely · before any work starts" (`PaymentProtection.tsx` `protectionFlow`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| B7  | A fixed price per stage, agreed before work starts.                                                                                                                                                                                                                                                                                                            | why                                                                                                   | Shipped                                                                    | A hold needs a price (`COALESCE(ticket.unit_price_cents, stage.unit_price_cents)`; refusal reason `no_price`), `mig/00001200:420-462`; no work without a hold (B3); extra revision rounds are priced in the same terms before work starts (`extra_revision_price_cents`, `mig/00000015:303-311`; M2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| C1  | A {platformFee} fee. / …minus the {platformFee} fee.                                                                                                                                                                                                                                                                                                           | how 5 · V2 · V5 · pricing h2                                                                          | Shipped                                                                    | `platform_fee_bp` 500, `mig/00005001_seed_platform_params.sql:30-31`; payer's effective rate `mig/00001200:691-707` (`fn_escrow_fee_bp`), `mig/00001220_functions_finance_billing_entitlements.sql:231-249`; deducted from the payee `mig/00001200:743-744`, `:867`; Decisions #2, #187. Never "flat": an admin-approved `finance.negotiated_rates` row overrides the rate per payer at release (`fn_effective_platform_fee_bp`; the seed comment says so, `mig/00005001:31`) — #281 flag (j)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| C2  | You pay the price you see. / You pay the stage price, with nothing on top. / Your wallet goes down by exactly £1,500, with no fee on top.                                                                                                                                                                                                                      | pricing · V2                                                                                          | Shipped                                                                    | Wallet debit = `amount_cents`, `mig/00001200:491`; card escrow charge = the exact amount, `mig/00001230_functions_finance_stripe.sql:393`; `seller_deducted`, `packages/types/finance/checkout.ts:456-479`; `PRODUCT_SPEC.md:1389-1390`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| C3  | The fee comes out of the team's payment when it's paid out. / Who pays the fee? The team does.                                                                                                                                                                                                                                                                 | pricing · FAQ 2                                                                                       | Shipped                                                                    | `mig/00001200:743-744` (`fee := amount × bp / 10000`; `payout := amount + bonus − fee`) at every release, a session's automatic one included (`fn_release_seat_escrow`, `mig/00001155:390`; auto-release `:1534-1610`, with no approval), so never "when you approve"; invoice line "Platform fee (included, deducted from the payee)" `mig/00001200:867`; `PRODUCT_SPEC.md:1390`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| C4  | On a £2,000 stage you pay £2,000. The team receives {net(200000)} after the {platformFee} fee. / You approve. The team receives {net(200000)} / {net(150000)} after the {platformFee} fee. / A £2,000 stage is approved. The {platformFee} fee leaves {net(200000)}.                                                                                           | pricing · FAQ 2 · V1 · V2 · V5 · freelancers figure                                                   | Shipped                                                                    | Rendered by `platformFeeFor()`, `packages/types/finance/fee.ts:31-34` (re-exported by `checkout.ts`); today floor(200000 × 500 / 10000) = 10000 → 190000 (£1,900) and floor(150000 × 500 / 10000) = 7500 → 142500 (£1,425); `mig/00001200:743`. Exact for a stage paid as one payment at the standard rate: the release takes the fee per ticket escrow at `fn_escrow_fee_bp(payer)` (`:691-707`, `:742-744`), so the calculator says "Example only." (#301 (E))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| C5  | On a £10.50 stage, the fee is {fee(1050)} and the team receives {net(1050)}.                                                                                                                                                                                                                                                                                   | pricing                                                                                               | Shipped                                                                    | Today floor(1050 × 500 / 10000) = floor(52.5) = 52 (52p); payee 998 (£9.98); same refs as C4                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| C6  | We round the fee down to the nearest penny.                                                                                                                                                                                                                                                                                                                    | calculator                                                                                            | Shipped                                                                    | Integer division `mig/00001200:743`; `Math.floor`, `packages/types/finance/fee.ts:33`; Decision #187                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| C7  | There's no fee on refunds.                                                                                                                                                                                                                                                                                                                                     | pricing · FAQ 2                                                                                       | Shipped                                                                    | Refund credits the full `amount_cents`, `mig/00001200:1001-1033` (`fn_refund_ticket_escrow`); Fair Exit refund share fee-free, `:980`; the fee is taken only on release (`:743`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| D1  | Does the task have a next stage? Your wallet pays for it straight away when your balance covers it. You can switch this off for any stage. / The task moves to its next stage, paid for from your wallet. / Stage 2 is paid for from your wallet, so work keeps going. / Approve, and it moves on. / Approve a stage, and the task moves on to its next stage. | how 5 · V1 · V2                                                                                       | Shipped                                                                    | Chain Reaction moves the **same** ticket to its next required stage and holds it from the live wallet balance, `mig/00001130_functions_projects_stages.sql:644-760` (chain branch :705-726, `chain_held`); per-stage switch `project_stages.chain_reaction` DEFAULT true, `mig/00000015_tables_projects.sql:355-359` ("Fund on arrival", `SetupStageFields.tsx:413`) — off, the ticket moves on as Draft and nothing is held (`chain_off`, `mig/00001130:727-736`); on a business project the spend gate (KYB, approval threshold, spending limit) can refuse the hold even when the balance covers it (`fn_hold_ticket_escrow` → `fn_assert_business_spend`, `mig/00001200:438-452`), which lands as Needs funding; both approval doors reach it via `fn_settle_ticket_stage`; Decision #210 (C)                                                                                                                                                                                                                                                                                                          |
| D2  | If your wallet is short, it waits until you pay for it.                                                                                                                                                                                                                                                                                                        | V1                                                                                                    | Shipped                                                                    | Refused hold → ticket `todo` + Needs funding (`fn_mark_needs_funding`), approval and payout stand, `mig/00001130:717-726`; a top-up alone moves nothing for an individual client: the client pays for it (`projects.fund_ticket` / `fund_stage`, `mig/00001150:934`, `:788`) or a fresh claim retries the hold (`mig/00001110:360-366`), while a move into work without a hold is refused (`:371-377`); only a business project's auto-funding acts on its own (`mig/00001140:385-387`, `mig/00001250_functions_finance_auto_fund_billing.sql:106`); Decision #210. Never "until you top up" (§5.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| E1  | Their money clears in 7 days. / When you approve, the team's money clears in 7 days. / Each (member's) share clears in 7 days. / Team paid · clears in 7 days. / Clearing · 7 days → Available                                                                                                                                                                 | how 6 · V1 · V2 · V5 · protection · freelancers · calculator · FAQ 4                                  | Shipped                                                                    | `pending_release_days` 7, `mig/00005001:91-92`; `fn_wallet_credit_pending` `mig/00001240_functions_finance_money_movement.sql:1514-1558`; matured by `fn_mature_pending_releases` `:1597-1652` (hourly, `mig/00005060_seed_scheduled_jobs.sql:50-52`); every team share, finder cut and vault cut too, `mig/00001200:195-216`; Decision #191                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| E2  | Then they (can) withdraw it to their bank (through Stripe). / Withdrawal started. Stripe sends it to the bank.                                                                                                                                                                                                                                                 | how 6 · V2 · V5 · protection · freelancers · FAQ 4                                                    | Shipped                                                                    | `begin_payout` (Available only), `mig/00001240:248-400`; Stripe Transfer to a verified Connect account, `packages/backend/services/finance/stripe-rails.ts:400`; Decisions #125, #202                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| E3  | The smallest withdrawal is £10.                                                                                                                                                                                                                                                                                                                                | FAQ 4 · FAQ 5                                                                                         | Shipped                                                                    | `min_withdrawal_minor` GBP 1000, `mig/00005001:98-100`; `fn_min_withdrawal_minor`, `mig/00001240:179-195`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| E4  | Withdrawing needs a bank account set up through Stripe.                                                                                                                                                                                                                                                                                                        | FAQ 5                                                                                                 | Shipped                                                                    | Verified Stripe Connect destination required, `mig/00001240:213-231`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| F1  | If work stops, end the stage with Fair Exit. / …Fair Exit lets you end the stage fairly. / If work stops, end the stage fairly.                                                                                                                                                                                                                                | protection · FAQ 1, 3 · /features                                                                     | Shipped                                                                    | `cancel_stage_fair_exit`, `mig/00001150:1138-1288` (reviewer only; open/assigned/in_progress/submitted/revisions with something held); preview `:1070-1136`; `FairExitDialog.tsx`; Decision #198                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| F2  | The time passed and the work sent in set the least the team has earned, and you can pick more: 0%, 25%, 50%, 75% or 100%. / Half its time has passed, so the team has earned at least 50%. Pick 50%, 75% or 100% done.                                                                                                                                         | protection · V2 · FAQ 3                                                                               | Shipped                                                                    | The server derives each ticket's floor, 0, 50 or 100 (`projects.fn_fair_exit_floor`: the elapsed share of the stage's span, or a submission), and every Fair Exit door settles at the higher of it and the client's tier of 0, 25, 50, 75 or 100 (Decision #338 ruling P1, PM-WP4a); the confirmations offer only the tiers at or above the lowest floor. The landing's tiers and floors are pinned to `@projective/types/projects` by `features/landing/core/fair-exit-rule.test.ts`; the demo's 50% floor is a fixture (§4.4)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| F3  | The team is paid that share, minus the {platformFee} fee. / Team receives {x} · after the 48-hour contest window, then clears in 7 days                                                                                                                                                                                                                        | FAQ 3 · V2                                                                                            | Shipped                                                                    | share = floor(amount × bp / 10000), fee on the share only, `mig/00001200:914-932` (`fn_fair_exit_split`); payout through pending, `:975`, once the contest window closes (`projects.fn_settle_fair_exit_ticket`, Decision #594)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| F4  | After the 48-hour contest window, in which the team can contest the tier, the rest comes back to you, fee-free. / The rest comes back to you, with no fee, when the 48-hour contest window closes. / The rest comes back to you, fee-free, when the 48-hour contest window closes. / Back to you {y} · when the 48-hour contest window closes, no fee          | protection · FAQ 3 · V2                                                                               | Shipped                                                                    | Refund `fair_exit_refund`, no fee, `mig/00001200:980`, when the window closes: each escrow a Fair Exit ends waits `fair_exit_contest_hours` (48, `mig/00005001`) in `projects.fair_exit_windows`, inside which the payee may contest the tier (`projects.contest_fair_exit` opens a ticket dispute); Decision #594                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| F5  | At 50%: the team gets £950. You get £1,000 back, fee-free, when the 48-hour contest window closes. (and 75% → £1,425 / £500, 100% → £1,900 / £0)                                                                                                                                                                                                               | V2 · protection diagram                                                                               | Shipped                                                                    | 200000 × 5000 / 10000 = 100000; fee 5000; payout 95000; refund 100000 (75%: 150000 / 7500 / 142500 / 50000; 100%: 200000 / 10000 / 190000 / 0); `mig/00001200:914-932`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| F6  | The stage then reads "Cancelled".                                                                                                                                                                                                                                                                                                                              | V2                                                                                                    | Shipped                                                                    | Stage and its remaining tickets → `cancelled`, `mig/00001150:1138-1288`; Decision #198                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| G1  | Refunds go straight back into your Projective wallet, with no fee.                                                                                                                                                                                                                                                                                             | protection · FAQ 5                                                                                    | Shipped                                                                    | `mig/00001200:1001-1033` (credit to the paying wallet, `escrow_refund`), `:308-319` (back to the wallet type it came from); `PRODUCT_SPEC.md:1485-1487`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| G2  | Use the money again, or withdraw it to your bank.                                                                                                                                                                                                                                                                                                              | FAQ 5                                                                                                 | Shipped                                                                    | Refunds are immediately Available; a refund-only balance needs no ID check, `mig/00001240:327-333`; withdrawing still needs an adult account holder (`fn_assert_adult`, `:268`), a verified payout destination (`:337-340`, E4) and at least £10 (E3), which FAQ 5 states; Decision #196                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| H1  | Stripe checks a person's photo ID and bank details first. Only then can they take paid project work, join a team or withdraw earnings. / Stripe checks ID and bank details before anyone takes paid project work.                                                                                                                                              | protection · FAQ 6 · /features V16                                                                    | Shipped                                                                    | `fn_freelancer_payout_ready` (KYC verified AND payout-ready), `mig/00001210:17-29`; `fn_assert_payout_ready` `:63-115`, called at `mig/00001130:928,984,1090,1507,2189`, `mig/00001135_functions_projects_membership.sql:758`, `mig/00001140_functions_projects_automation_workload.sql:460`, `mig/00001020:1134,1909,2458`; withdrawals `mig/00001240:323-333`; Stripe Identity `mig/00001230:1044-1089, 1166-1255`; Decision #196. Sessions and product sales are not gated before withdrawal (no check on the session and seat order lines, `mig/00001210:1752-1797`; #281 flag (o)), so no sentence says everyone who is paid is checked (§5.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| H2  | No. Clients pay by card or from their wallet, with no ID check.                                                                                                                                                                                                                                                                                                | FAQ 6                                                                                                 | Shipped                                                                    | The gate sits on earning doors only (H1); a buyer's refund balance needs no ID, `mig/00001240:327-333`; `finance-model.md:299-303`; Decision #196 (4)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| H3  | People who take on project work are checked instead.                                                                                                                                                                                                                                                                                                           | FAQ 6                                                                                                 | Shipped                                                                    | H1 (project work, teams and withdrawals only; a session or product seller is checked when they withdraw, #281 flag (o))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| H4  | A business must be verified before it can spend from its shared business wallet.                                                                                                                                                                                                                                                                               | FAQ 6                                                                                                 | Shipped                                                                    | `fn_business_kyb_verified`, `mig/00001210:122-133`; `kyb_required` refusal `:212-217`; Connect KYB `mig/00001230:1437-1453`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| H5  | Verify with a photo ID, a quick selfie and your bank details.                                                                                                                                                                                                                                                                                                  | freelancers                                                                                           | Shipped                                                                    | Stripe Identity session (document + selfie: `require_live_capture`, `require_matching_selfie`, `packages/backend/services/finance/stripe-rails.ts:308-320`), opened by `begin_identity_verification`, `mig/00001230:1044-1089`; payout account → `payout_ready`, `:1409-1458`; `apps/web/features/settings/core/verification-model.ts:24-170`; Decisions #155, #196                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| I1  | Every change to a wallet balance is written to a log that can't be edited or deleted. / Every penny on record                                                                                                                                                                                                                                                  | protection                                                                                            | Shipped                                                                    | Every `balance_cents` write goes through `fn_wallet_credit` / `fn_wallet_debit` (`mig/00001200:10`, `:34`), which insert a `finance.transactions` row; that table refuses UPDATE / DELETE / TRUNCATE for every role, `fn_transactions_append_only` `mig/00001200:1039-1050`, bound by `mig/00001830_triggers_finance.sql:96-104`; Decision #186. Not "every payment": earned money waits in the mutable `finance.pending_releases` (`mig/00001240:1548-1554`; a chargeback recovery updates it, `:1569-1579`) and reaches the ledger only at maturity (`:1624-1640`); escrows are mutable status rows (§5.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| I2  | Balances are checked against it every night.                                                                                                                                                                                                                                                                                                                   | protection                                                                                            | Shipped                                                                    | `fn_reconcile_wallets`, `mig/00001200:1057+`; daily 03:40 UTC, `mig/00005060:47-49`; Decision #186                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| I3  | Each payment goes out once, never twice.                                                                                                                                                                                                                                                                                                                       | protection                                                                                            | Shipped                                                                    | Release: row locks + flip only while `held`, `mig/00001200:709-779`; withdrawal: one Stripe Transfer per payout id (`createTransfer` idempotency key, `packages/backend/services/finance/stripe-rails.ts:398-403`) behind `begin_payout`'s attempt key (`mig/00001240:284-297`); Decision #188                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| J1  | Book time with an expert: one session, a block, or a seat in a group.                                                                                                                                                                                                                                                                                          | ways to work                                                                                          | Shipped                                                                    | `fn_book_session_slot`, `mig/00001155_functions_projects_sessions.sql:564`; session / block / cohort-seat order lines `mig/00001210:1758-1797`; Decisions #171, #211                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| J2  | Your payment is held. It goes to them 24 hours after each session ends, unless you report a no-show. For a group seat, that's 24 hours after the last session. / The session is booked, and your payment is held. / Book a live session. Your payment is held until 24 hours after it ends.                                                                    | ways to work · V4 · /features V13                                                                     | Shipped                                                                    | One escrow per 1-1 sitting, auto-released `session_payout_hours` (24) after it ends with no open dispute; a group seat is one escrow released 24 hours after the cohort's LAST sitting, `mig/00001155:1520-1650` (`:1529-1530`, `:1608-1630`), `PRODUCT_SPEC.md:118-119`; `mig/00005001:12`; every 15 min, `mig/00005060:24-26`; Decision #211                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| J3  | Report a no-show once the session has started, and within 24 hours of it ending. / Missed a session? Report a no-show. / Report a no-show, and a Projective reviewer decides.                                                                                                                                                                                  | protection · FAQ 8 · /features V12                                                                    | Shipped                                                                    | `claim_session_no_show`, `mig/00001155:1142+` (an attendee with a held escrow, after the start, "only while the escrow is still held", `:1138-1139`); a 1-1 sitting's escrow auto-releases 24 hours after it ends (`:1584-1595`), after which nothing can be claimed; Decision #212                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| J4  | The expert has 48 hours to reply.                                                                                                                                                                                                                                                                                                                              | FAQ 8                                                                                                 | Shipped                                                                    | `dispute_response_hours` 48, `mig/00005001:24`; lifecycle `mig/00001260_functions_finance_disputes.sql:1-40`. Every claim reaches this step: no tracked meeting room is minted (`live-orders.ts:390`, `joinUrl: null`), so the attendance audit returns `ambiguous` (`mig/00001260:130-140`, `:186-197`) — never "if attendance doesn't settle it" (§5.1); Decision #212                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| J5  | Then a Projective reviewer decides: pay the expert, refund you, or split the payment. / …and a Projective reviewer decides.                                                                                                                                                                                                                                    | FAQ 8 · protection                                                                                    | Shipped                                                                    | `fn_settle_dispute` writes `resolved_release` / `resolved_refund` / `resolved_split`, `mig/00001260:274-386`; operator door `resolve_dispute` (`security.is_admin()`), `:765-789`; operator page `/admin/disputes`, Decision #216; the review SLA alerts but never rules (`:16-18`), so never "sorted"; sessions only (§5.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| J6  | Cancel more than 24 hours before the session (for a group, before its first session) and you get a full refund.                                                                                                                                                                                                                                                | FAQ 8                                                                                                 | Shipped                                                                    | `session_cancel_notice_hours` 24, `mig/00005001:20`; cancel rule `mig/00001155:762-880` — a cohort seat is judged against the cohort's first sitting, and cancelling after the cohort started forfeits the whole seat (`:762-767`, `:825-831`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| J7  | Cancel later and the expert keeps the payment.                                                                                                                                                                                                                                                                                                                 | FAQ 8                                                                                                 | Shipped                                                                    | Inside 24h forfeited to the provider, `mig/00001155:762-880`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| J8  | Pick a session time from the freelancer's live availability, shown in your time zone. / Times show in your time zone. We tell you the freelancer's too. / Times shown in your time zone (London). The freelancer is in New York. / Pick a time in your time zone.                                                                                              | V4 · /features                                                                                        | Shipped                                                                    | `packages/types/scheduling/booking.ts:14-23, 72-75`; `packages/backend/services/scheduling/slot-grid.ts:239-240`; `apps/web/features/view/components/SlotPicker.tsx:170-183`; the grid reads Projective availability rules and events (`scheduling.availability_rules` through `fn_slot_is_free`, `booking.ts:5-9`), never a synced calendar (every connection refused, `IntegrationsBackendService.ts:26-31`), so never "real calendar"; Decision #211                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| J9  | Taken times stay on the list, greyed out.                                                                                                                                                                                                                                                                                                                      | V4                                                                                                    | Shipped                                                                    | Unavailable slots are rendered and `aria-disabled`, never hidden, `SlotPicker.tsx:18-24`; their reason (taken · blackout · past · full · call rules, `booking.ts:14-23`) is only in a visually hidden span, `SlotPicker.tsx:105-109`, so the page never says the reason is shown                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| J10 | Moving a group session? Attendees vote. / Moving a group session? Offer new times, and it moves only if more than half agree. / The host offers two new times. Three attendees vote. / Two of three pick Thursday. More than half agree, so it moves when voting closes. / No majority. The original time stands.                                              | V4 · /features                                                                                        | Shipped                                                                    | Vote mode for 3+ (host included), eligible = roster minus the host (the host never votes, hence "attendees"), quorum floor(eligible / 2) + 1, ≥ 2 ballot slots, settle at the deadline or when all voted, `packages/types/scheduling/coordination.ts:56-89, 230-272, 651-760`; `close_reschedule_round` `mig/00001510_functions_scheduling.sql:330-421`; Decision #71                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| J11 | Too late to move this. It starts in under 12 hours.                                                                                                                                                                                                                                                                                                            | V4                                                                                                    | Shipped                                                                    | 12h lockout, `coordination.ts:56-89`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| J12 | Add it to Google Calendar, Outlook or any calendar app.                                                                                                                                                                                                                                                                                                        | V4                                                                                                    | Shipped                                                                    | `calendarLinksFor` (Google template, Outlook deeplink, `.ics`), `packages/types/finance/order.ts:349-430`; `apps/web/routes/api/checkout/calendar.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| K1  | Each task moves across its stage's board, from Ready to Review. / See every task on one board, from New to Completed. / Every job you post runs on a board. / Lanes New · Ready · In Progress · Review · Completed                                                                                                                                             | how 3 · why · V1 · /features                                                                          | Shipped                                                                    | `TICKET_COLUMN_LABEL`, `packages/types/projects/board.ts:1017-1023`; `ticket_status`, `mig/00000003:97`; columns map 1:1 to status, Decision #210 (E). The project board opens in the **Stages** view (New · stage columns · Completed; "default `stages`", `board.ts:865`; `cardColumnId` `:1004-1012`); the Ready → Review lanes are the Statuses view and a stage's Tasks board, which the theatre and V1 show. Every client-created archetype has the board (a Task drops only Timeline and Calendar, `apps/web/features/projects/core/task-project.ts:38`); a session engagement has none (`apps/web/features/projects/core/session-model.ts:52-55`; `channel-view.ts:74-75, 93`), so never "every project is a board" (§5.1)                                                                                                                                                                                                                                                                                                                                                                         |
| K2  | “Homepage design” waits in Ready. Its tag says Needs funding.                                                                                                                                                                                                                                                                                                  | V1                                                                                                    | Shipped                                                                    | Decision #288 (G) (resolving #287 (B)): the board follows the product's card, which tags a described, priced ticket nobody has paid for Needs funding ("Unfunded" when compact; `fundingTagState`, `apps/web/features/projects/core/funding-ui.ts:64-71`); its STATE is Draft (`packages/backend/services/finance/funding-state.ts:158-173`); #298 (A) withdraws #288 (G)'s "Draft, then Needs funding" parenthetical — the tag is `fundingTagState`'s from the start. Pinned by `board-model.test.ts` and `board-demo.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| K3  | The freelancer tries to start it. Your wallet is short, so the board says no. / Needs funding. Pay for this stage before work starts.                                                                                                                                                                                                                          | V1                                                                                                    | Shipped                                                                    | A claim tries the hold from the client's live balance and is refused (`no_price` / `no_wallet` / `insufficient_funds`), `mig/00001200:420-462`; the refused claim records Needs funding (`fn_mark_needs_funding`, `mig/00001140:431`, `:480`), so the STATE reads Needs funding only from then (`funding-state.ts:158-173`), while the card's tag has read it from the start (`fundingTagState`, K2; #298 (A)); the board shows the lock and the reason, `packages/ui/kanban/islands/KanbanBoard.tsx:44-48`, `apps/web/features/projects/islands/ProjectBoard.island.tsx:683-716`; Decisions #165, #206                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| K4  | You pay for the stage. The tag changes to Funded. / It's held safely, marked Funded.                                                                                                                                                                                                                                                                           | V1 · V2                                                                                               | Shipped                                                                    | Funding holds (or prepays) the escrow; tag "Funded", `funding-ui.ts:15-25`; Decisions #166, #197                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| K5  | Work starts. The task moves to In Progress, then Review.                                                                                                                                                                                                                                                                                                       | V1                                                                                                    | Shipped                                                                    | Lane fold `board.ts:53-90`; status `in_progress` → `in_review` on submission                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| K6  | A freelancer starts this task by claiming it.                                                                                                                                                                                                                                                                                                                  | V1                                                                                                    | Shipped                                                                    | The client's drop of an unclaimed card into a work lane is refused with this reason, `ProjectBoard.island.tsx:683-716`; Decision #206                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| K7  | Each task is paid for when someone picks it up.                                                                                                                                                                                                                                                                                                                | ways to work                                                                                          | Shipped                                                                    | A claim fires the hold (or binds a prepaid escrow), `mig/00001110:357-365`; open-pull claims, Decision #206                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| K8  | 1 task needs £400 to start · Fund all                                                                                                                                                                                                                                                                                                                          | hero theatre                                                                                          | Shipped                                                                    | The board header's "{n} tickets need {total} to start", `funding-ui.ts:285-290` (`BoardFundingTotal`); "Fund all", `ProjectBoard.island.tsx:1034-1045`; Decision #169                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| L1  | One clear piece of work, delivered in milestones. Each milestone is paid for as it starts.                                                                                                                                                                                                                                                                     | ways to work                                                                                          | Shipped                                                                    | One-off hint "A fixed scope delivered against milestones, each funded as it starts.", `packages/types/projects/setup.ts:973-984`; one master ticket, `mig/00001130:113-149`; Decision #143 (A). The tile posts a job (`/projects?create=1`, the Quick-Init modal: `PROJECT_CREATE_HREF`, `apps/web/features/shell/core/actions-model.ts:15-22`) rather than linking to one-off listings, which checkout refuses (PS501, `CheckoutBackendService.ts:235-253`; #281 flag q)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| L2  | Ongoing work, task by task, across several stages.                                                                                                                                                                                                                                                                                                             | ways to work                                                                                          | Shipped                                                                    | Pipeline hint, `setup.ts:973-984`; a Pipeline listing carries at most 12 stages (`STAGES_MAX`, `packages/types/catalogue/offer.ts:83`, `:131-134`), so never "as many stages as you need"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| L3  | Need just one thing done? Start with a single task: one deliverable, one price.                                                                                                                                                                                                                                                                                | ways to work                                                                                          | Shipped                                                                    | Task hint "One deliverable for one price.", `setup.ts:973-984`; one stage + one ticket, `task-project.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| L4  | Pick a single job, an ongoing workflow or a live session. / See how a task, a job, ongoing work and a session each run.                                                                                                                                                                                                                                        | ways to work · /features V9                                                                           | Shipped                                                                    | Task / One-off / Pipeline creatable (`setup.ts:907`); sessions bought from a provider's listing (J1); Decision #143 (A) — sessions are a provider-side flow, never a client project type                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| L5  | …or post your own project.                                                                                                                                                                                                                                                                                                                                     | how 1                                                                                                 | Shipped                                                                    | `setup.ts:907`; `projects.create_project`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| M1  | Not quite right? Ask for changes.                                                                                                                                                                                                                                                                                                                              | how 4                                                                                                 | Shipped                                                                    | `review_submission` revisions, `mig/00001150:332`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| M2  | If the free rounds run out, extra rounds can be paid for where the terms offer them.                                                                                                                                                                                                                                                                           | how 4                                                                                                 | Shipped                                                                    | `file_revisions_allowed`, `extra_revision_price_cents` (NULL = not for sale), `mig/00000015:303-311`; `fund_paid_revision` `mig/00001150:625`; Decisions #167, #199                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| N1  | Team pay splits automatically into each agreed share. / When a stage is approved, the team's payment splits automatically into each member's agreed share. / Approve a stage and the team's pay splits into each agreed share.                                                                                                                                 | why · V5 · freelancers · FAQ 7 · /features                                                            | Shipped                                                                    | `fn_team_split_plan` `mig/00001200:106-170`, `fn_split_team_payout` `:176-219`, called at release `:752-754`; stakes are set by the team's `manage_finances` holder — the creator starts at 100% and each new member at 0% (`mig/00001020:1169-1170`, `:1931-1933`), so V5's even split is labelled an example; Decision #234                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| N2  | The team keeps 10% in its shared vault: {vault}. / This team keeps 10% in its vault.                                                                                                                                                                                                                                                                           | V5 · freelancers figure                                                                               | Shipped                                                                    | `vault = floor(rest × vault_bp / 10000)`, `mig/00001200:106-170`; seeded teams use a 10% vault, `supabase/seeds/03_entities.sql:61-66`; today 190000 × 1000 / 10000 = 19000 (£190); a real team's vault cut is its money manager's choice (the Payouts module's editable cut, `apps/web/features/workspaces/islands/PayoutPolicyScreen.island.tsx:107-118`, saved by `finance.save_split_rule`'s `p_vault_bp`, `mig/00001210:2381-2469`), so the demo keeps a fixed 10% by design and has no vault control                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| N3  | The rest splits three ways: {shares}.                                                                                                                                                                                                                                                                                                                          | V5 · freelancers figure (as amounts)                                                                  | Shipped                                                                    | Today pool 171000; stakes 3334 / 3333 / 3333 (even split gives the owner the spare bp, `packages/backend/services/workspace/mappers.ts:1028-1049`); floor(171000 × 3334 / 10000) = 57011 (£570.11), floor(171000 × 3333 / 10000) = 56994 (£569.94)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| N4  | Any spare penny goes to the vault. It all adds up. / Splits add up to the penny. Any leftover penny stays in the team vault. / …to the penny.                                                                                                                                                                                                                  | V5 · freelancers · /features                                                                          | Shipped                                                                    | Dust = pool − Σ shares → vault, `mig/00001200:160-167`; conservation probe `supabase/probes/team_split_properties.sql:1-15`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| N5  | Try custom shares: 50%, 30% and 20%. / Shares must add up to 100%.                                                                                                                                                                                                                                                                                             | V5                                                                                                    | Shipped                                                                    | Stakes editable by a `manage_finances` holder (`PayoutPolicyScreen.island.tsx:197-216`); stakes total 0 or 10000 bp, `mig/00001200:270-287`; today 171000 → 85500 / 51300 / 34200 (£855.00 / £513.00 / £342.00)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| N6  | Whoever manages the team's money sees each person's share before a payment lands.                                                                                                                                                                                                                                                                              | freelancers                                                                                           | Shipped                                                                    | `preview_team_split` (same plan as the release), `mig/00001210:2484-2552`; visible to `manage_finances`, Decision #233                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| N7  | Split evenly or set custom shares, free on every team.                                                                                                                                                                                                                                                                                                         | freelancers                                                                                           | Shipped                                                                    | `co_op` free on Team, `mig/00005030_seed_billing_plans_entitlements.sql:77-79`; `save_split_rule` `mig/00001210:2381-2469`; Decision #234                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| N8  | Coming soon with Pro Team: a finder's fee, or paying everything into the team vault.                                                                                                                                                                                                                                                                           | V5 · freelancers                                                                                      | Coming soon                                                                | The Payouts module's template picker (Co-op · Finder's fee · Benevolent dictator) offers Finder's fee and Benevolent dictator (everything to the vault) disabled beside "See plans" without Pro Team (`apps/web/features/workspaces/islands/PayoutPolicyScreen.island.tsx:55-57`; `templateChoices`, `apps/web/features/workspaces/core/payout-model.ts:121-129`); the door refuses an unentitled template (`finance.save_split_rule` PK402, `mig/00001210:2416-2422`); Pro Team cannot be bought (no plan checkout, `packages/backend/services/finance/PlanBackendService.ts:17`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| N9  | Paying a team? The team's vault share comes off, then the rest splits into each member's share.                                                                                                                                                                                                                                                                | calculator                                                                                            | Shipped                                                                    | N1; the vault cut comes off before the member pool, `mig/00001200:142-144`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| O1  | The board won't let anyone claim a task that would push them past their workload limit.                                                                                                                                                                                                                                                                        | freelancers                                                                                           | Shipped                                                                    | `check_ticket_capacity` on every claim/assignment, `mig/00001140:238-312` (sums claimed / in_progress / in_review tickets only), `:429-476`; global cap default 10.00, `mig/00005001:40-41`. Never "never overloaded": seating on a stage (an accepted application or invitation) is not checked and session work is not counted (Decision #214 flag); Decisions #214, #233, #235                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| P1  | Every project states up front who owns the finished work: a full transfer, a licence, shared ownership or Projective's partner terms. It's written into the project's rules.                                                                                                                                                                                   | freelancers                                                                                           | Shipped (stored and shown)                                                 | `ip_option_mode` (four modes), `mig/00000003:41`; labels `IP_LABEL`, `apps/web/features/projects/components/setup/setup-format.ts:44-48`; `projects.ip_ownership_mode` (default `exclusive_transfer`), `mig/00000015:106`; setup `SetupLegalSection.tsx:429-431`; rules panel `packages/types/projects/workspace.ts:633`. Nothing enforces it — the copy claims only that it is stated (#281 flag m)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| P9  | Example only. No real money moves. / Try each feature with example data. No real money moves.                                                                                                                                                                                                                                                                  | stage note · calculator note · /features subline                                                      | Page fact                                                                  | Demos are pure reducers over typed fixtures with no network calls and no writes (§2.0 addendum; L3 reducer tests; L6 network check). The calculator is a pure computation in the browser (`core/pricing-calc.ts`, which imports only `@projective/types/finance/fee`): its figures are exact for a stage paid as one payment at the standard rate, so its note says "Example only." (#301 (E))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Q1  | You need to be 13 to join.                                                                                                                                                                                                                                                                                                                                     | FAQ (alternate)                                                                                       | Shipped                                                                    | `org.fn_check_dob` under 13 → PM422, `mig/00001010_functions_org_onboarding.sql:697-713`; Decisions #6, #190, #208                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Q2  | Buying, selling and joining teams unlock at 18.                                                                                                                                                                                                                                                                                                                | freelancers · FAQ (alternate)                                                                         | Shipped                                                                    | `fn_assert_adult` `mig/00001010:759-772` (19 call sites), `trg_workspace_member_adult` `:777-795`; derived from the date of birth, `:743-755`; Decisions #190, #192                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| R1  | Chat and share files in one room.                                                                                                                                                                                                                                                                                                                              | /features V6                                                                                          | Shipped                                                                    | Attachments reach recipients, `packages/backend/services/messaging/MessagingBackendService.ts:860-906`; `apps/web/routes/api/messaging/files.ts`; Decisions #131, #132                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| R2  | New messages mask contact details mid-project.                                                                                                                                                                                                                                                                                                                 | /features V6                                                                                          | Shipped                                                                    | `comms.mask_pii` (emails, phone numbers of 8+ characters, `$handles` and a fixed list of payment-link hosts — paypal, venmo, cash.app, zelle, wise, revolut, monzo, ko-fi, buymeacoffee, t.me, wa.me, telegram.me), `mig/00001300_functions_comms_channels.sql:269-317` (`:286-294`); BEFORE INSERT triggers only, `:323-416`, `mig/00001840_triggers_comms.sql:6-14` — an edit (`edit_own_messages`, `mig/00002012_policies_comms.sql:82`) is never masked (#147 (c), #281 flag n), hence "new messages"; lifted at the handover, `mig/00001150:1671-1684`; Decision #147. Never "hidden" for every message, never "no one can take you off-platform" (§5.1)                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| S1  | Preview files in your browser.                                                                                                                                                                                                                                                                                                                                 | /features V7                                                                                          | Shipped                                                                    | Inspector canvases, `packages/backend/services/files/live-uploads.ts:25-44, 273-285`; `apps/web/routes/(standalone)/inspect/[fileId].tsx`; Decisions #161, #162                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| S2  | Share links that expire, cap downloads or switch off any time.                                                                                                                                                                                                                                                                                                 | /features V7                                                                                          | Shipped                                                                    | Expiry presets, download limit 1–100,000, terminal revoke, `packages/types/files/sharing.ts:30-118`; `packages/backend/services/files/live-library-writes.ts:356-395`; `apps/web/routes/api/files/share-revoke.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| S3  | Program files like .exe are refused.                                                                                                                                                                                                                                                                                                                           | /features V7                                                                                          | Shipped                                                                    | Only native binaries (PE/MZ, ELF, Mach-O) sniff as `executable` and are refused at upload, `packages/types/files/sniff.ts:93-102`, `packages/backend/services/files/live-uploads.ts:274`; scripts (.bat, .ps1, .sh, .js), .jar / .apk and .msi pass, and there is no malware scanner (`live-uploads.ts:43-44`), so never "programs can't be uploaded" (§5.1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| T1  | See every stage on a timeline. Zoom out to months or in to days.                                                                                                                                                                                                                                                                                               | /features V3                                                                                          | Shipped                                                                    | `packages/ui/gantt/core/time-scale.ts:36-80` (px/day 0.6–2400, tiers year → hour); `apps/web/routes/(dashboard)/projects/[projectSlug]/timeline.tsx`; Decision #91                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| U1  | Search freelancers, teams and services. / Search teams, services and projects. / Search people, teams, services and projects, with suggestions as you type. / Search for the help you need.                                                                                                                                                                    | og · hero placeholder · option 3 · /features V8 · final CTA                                           | Shipped                                                                    | `GET /api/explore/suggest`, `apps/web/routes/api/explore/suggest.ts:11-21`; `ExploreBackendService.suggest` `packages/backend/services/explore/ExploreBackendService.ts:723-730`; categories `items.ts:32-42`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| U2  | Try “brand identity” · “landing page” · “design system” · “motion design” · “mobile app”                                                                                                                                                                                                                                                                       | typewriter                                                                                            | Page fact                                                                  | The curated list first (#289 (D)): each term renders only when `suggest()` returns a hit for it at SSR, derived terms from the live `home.recommended` top a list of fewer than four up to four, and the typewriter is off when none survive (the seed-corpus hits — `supabase/seeds/gen/corpus.ts:105, 446, 264, 1196`; `supabase/seeds/gen/world.ts:553-584, 1572, 1696` — prove nothing in production); L2 tests the SSR check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| U3  | Try: {chips}                                                                                                                                                                                                                                                                                                                                                   | hero                                                                                                  | Live metric                                                                | SSR `suggest({q:"",scope:"all"}).trending`; omitted when empty; labelled "Try:", never "Popular:", because a quiet platform's trending list degrades to the most-listed terms, `packages/backend/services/explore/suggest.ts:187-192`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| U4  | Rails: Services · Open projects · Ready-made teams · Freelancers ("by {ownerName}", a starting price such as "from £47.50 / ticket")                                                                                                                                                                                                                           | ways to work                                                                                          | Live metric                                                                | `LandingPayload.home` from `ExploreBackendService.landing()` (`ExploreBackendService.ts:672-687`), sliced by `sliceRails` (`apps/web/features/landing/core/rails.ts`): `home.recommended.*` in the marketplace's own order, paid placements left out, each rail hidden below 4 items and cut to 8; titles claim no ranking the data does not measure ("Popular" withheld, #301 (C)); the price line is Explore's own starting-price rule in the listing's currency (`servicePriceLine` over `serviceStartingPrice`; a freelancer's floor, a project's budget, no price for a team; #301 FLAG (k))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| W1  | Sketch the team you need, then find teams like it.                                                                                                                                                                                                                                                                                                             | /features V11 (held)                                                                                  | Shipped (demo) — **held** off `/features` until the demo exists (#302 (B)) | Explore `category=teams` + `skill` facet, `apps/web/features/explore/core/filter-config.ts:41-48,130-134`, `query.ts:191-194`; the hand-off sends only `category=teams`, `skill` and `q` — never a team-size parameter, since the "Team size" facet renders but is never applied (`filter-config.ts:132`; `query.ts:183-230`; #281 flag l); inside the demo, budgets are labelled "Example — not a quote" by construction                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| W2  | Coming soon: digital products with instant download.                                                                                                                                                                                                                                                                                                           | /features V13                                                                                         | Coming soon                                                                | Order line written without `asset_id`, `mig/00001210:1828-1839`; `live-orders.ts:313, 336-343`; wave 8 C1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| X1  | Coming soon: turn great work into a template you can sell, with a share for the client who commissioned it.                                                                                                                                                                                                                                                    | /features V14                                                                                         | Coming soon                                                                | Spec only, `PRODUCT_SPEC.md:2396-2445`; no royalty code                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| X2  | Coming soon: link the tools your team already uses.                                                                                                                                                                                                                                                                                                            | /features V15                                                                                         | Coming soon                                                                | Every connection refused, `packages/backend/services/integrations/IntegrationsBackendService.ts:26-31, 253-286`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| X3  | Coming soon: set money aside for tax automatically.                                                                                                                                                                                                                                                                                                            | /features tax pot                                                                                     | Coming soon                                                                | `wallet_pots.auto_allocate_bp` never read by a credit path, `mig/00000017_tables_finance.sql:466`; wave 8 F2                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Y1  | {totalValueProtected} — Money protected so far                                                                                                                                                                                                                                                                                                                 | numbers                                                                                               | Live metric                                                                | P4 `PublicMetrics.totalValueProtected`: escrowed principal not handed back (`funded` / `held` / `disputed` / `released`), summed per currency and gated by its own count (`mig/00001265_functions_finance_public_metrics.sql:71-92`), then planned and coarsened to two significant figures (`packages/backend/services/marketing/public-metrics-model.ts:73-96`, `:128-150`, `:177-202`); null below `minN` → hidden. Shown in P4's currency with its code and never converted: the FX rates are seed-only and stale (#281 flag c); a total P4 converted across currencies carries `converted: true` (`packages/types/marketing/metrics.ts:55-58`) and has no tile (`liveNumberTiles`, `apps/web/features/landing/components/LiveNumbers.tsx:80-96`; #301 (A)). Printed "At least", the floor it is (#277 (i); #301 FLAG (e))                                                                                                                                                                                                                                                                             |
| Y2  | {stagesDelivered} — Stages delivered · Approved and paid out.                                                                                                                                                                                                                                                                                                  | numbers                                                                                               | Live metric                                                                | P4 `PublicMetrics.stagesDelivered`: stages of non-personal projects that are approved or paid with at least one escrow released to a payee, all time, gated by its own count (`mig/00001265:94-113`; fold `public-metrics-model.ts:191-193`); the footnote states that definition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Y3  | {medianFundingToApprovalHours} hours — Half of approved stages were approved within this time of being paid for.                                                                                                                                                                                                                                               | numbers                                                                                               | Live metric                                                                | P4 `PublicMetrics.medianFundingToApprovalHours`: over the delivered stages (Y2's evidence rule), the median of hours from the stage's first released escrow being created to its last release (`released_at`), gated by the approval count (`mig/00001265:115-142`), published rounded UP to 0.1 h (`roundHours`, `public-metrics-model.ts:153-162`, `:194-198`), so a median of 36.04 h is published as 36.1 and printed "37 hours", never "36" (L6 I-03; `live-numbers.test.tsx`). It covers approved stages only, so the label never speaks for all stages, and it matches P4's definition (§9 row 14). Printed rounded up to the whole hour, so "within" stays true (`withinHours`, `LiveNumbers.tsx:62`; #301 FLAG (e))                                                                                                                                                                                                                                                                                                                                                                               |
| Y4  | Counted from real payments on Projective, as of {asOf}.                                                                                                                                                                                                                                                                                                        | numbers                                                                                               | Live metric · **Blocked on #303 (c)**                                      | P4 `PublicMetrics.asOf`: the aggregate's `now()` (`mig/00001265:145`; `normaliseAsOf`, `public-metrics-model.ts:165-168`), printed as a UTC date (`asOfDate`, `LiveNumbers.tsx:68`); P4 must exclude seed/test data, and L6 found the code does not (#303 (c)): the aggregate counts every escrow it can see (`mig/00001265:71-92`, `:94-142`), nothing marks seeded money, and `finance.inbound_payments.livemode` is never read, so Stripe test-mode money would count. The guarantee today is the environment's: the seeds load only through `supabase db reset` (`supabase/config.toml` `[db.seed]`), never in production, and nothing refuses a test-mode key in production (`assertStripeKeyAllowed` refuses only a live key outside it, `packages/backend/core/stripe.ts:145-154`). Hidden on the dev seed (8 escrows, below `min_n` 10)                                                                                                                                                                                                                                                            |
| Z1  | Five freelancers, hired one by one.                                                                                                                                                                                                                                                                                                                            | why (old way)                                                                                         | Model                                                                      | A way of working, no company named, no figure (#281 ruling)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Z2  | Open-ended hourly billing.                                                                                                                                                                                                                                                                                                                                     | why (old way)                                                                                         | Model                                                                      | as Z1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Z3  | Pay up front for the whole job.                                                                                                                                                                                                                                                                                                                                | why (old way)                                                                                         | Model                                                                      | as Z1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Z4  | Chase updates across email and chat.                                                                                                                                                                                                                                                                                                                           | why (old way)                                                                                         | Model                                                                      | as Z1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Z5  | Work out who gets what by hand.                                                                                                                                                                                                                                                                                                                                | why (old way)                                                                                         | Model                                                                      | as Z1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

### 5.1 Omitted claims

Deleted from the copy because nothing proves them (or code contradicts them). L6 fails the page if
any of these sentences, or a paraphrase, renders.

| Omitted sentence                                                                   | Source                                                                                                                                                                                                  | Reason                                                                                                                                                                                                                                                                                                                                                                                          |
| :--------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Your money is held safely until you approve" / "only paid when you approve"       | §2.6 glossary; old `LANDING_META` ("only when you're happy")                                                                                                                                            | Approval is not the only release path: the client's removal of a freelancer and ticket deletion pay out (`mig/00001130:2337-2341`, `:2428`; `mig/00001120:56-101`), sessions auto-release (J2), dispute rulings and Fair Exit split. (A workload report no longer releases anything: #281 flag f, closed by Decision #290, on main.) Copy says "the team is paid when you approve" instead (B2) |
| "On a £2,000 stage you pay £2,000 + 5% fee"                                        | §2.1 item 9                                                                                                                                                                                             | False: the fee is deducted from the payee (C2, C3)                                                                                                                                                                                                                                                                                                                                              |
| "Card processing fees are passed through at cost"                                  | Decision #2, `finance-model.md`, invoice footer                                                                                                                                                         | Fixed (#531 (A)): processing is absorbed, and the docs and invoice footer now say so — #281 flag b                                                                                                                                                                                                                                                                                          |
| "Refunds go back to your card"                                                     | —                                                                                                                                                                                                       | False: every refund is a wallet credit; no card refund path (`mig/00001200:1019-1024`)                                                                                                                                                                                                                                                                                                          |
| "The exchange rate is locked when you fund a stage" / "Pay in your currency" (V10) | §2.3 V10, `PRODUCT_SPEC.md:1539-1540`                                                                                                                                                                   | False: no SQL writes the escrow FX snapshot; rates are seed-only and stale (#281 flags c) — V10 held                                                                                                                                                                                                                                                                                            |
| "Raise a dispute on project work; the money stays held"                            | wireframe draft, `PRODUCT_MANAGEMENT.md:480`                                                                                                                                                            | Disputes exist for session seat escrows only (`mig/00001260:255-272`) — #281 flag e                                                                                                                                                                                                                                                                                                             |
| "If the expert never joined, you get a full refund automatically"                  | claims research M6                                                                                                                                                                                      | Needs a tracked meeting room; none is minted (`live-orders.ts` `joinUrl: null`) — #281 flag t                                                                                                                                                                                                                                                                                                   |
| "Instant payouts"                                                                  | —                                                                                                                                                                                                       | The flag is recorded but behaves the same (`instant_payout_fee_bp` 0)                                                                                                                                                                                                                                                                                                                           |
| "Everyone who gets paid is ID-verified"                                            | §2.6 glossary, §2.3 V16; paraphrased by the drafts' "Verified before they're paid" (§4.6 h3), "People who earn are checked instead" (FAQ 6) and "Stripe checks ID before anyone earns" (§2.6 wireframe) | Product sales and session bookings credit an unverified seller's wallet (withdrawal is gated) — #281 flag o; H1's wording instead                                                                                                                                                                                                                                                               |
| "Your work stays yours"                                                            | §2.1 item 8                                                                                                                                                                                             | The default is exclusive transfer to the client and nothing enforces any mode — #281 flag m; P1's wording instead                                                                                                                                                                                                                                                                               |
| "Cryptographic IP deeds" / "signed Deed of Transfer"                               | decision (h) list, `PRODUCT_SPEC.md:2803-2810`                                                                                                                                                          | No code                                                                                                                                                                                                                                                                                                                                                                                         |
| "Blueprints & royalties" as a feature                                              | §2.3 V14                                                                                                                                                                                                | Spec only; "Coming soon" on `/features` (X1) without the word "Blueprint" (it names the shipped `marketplace.service_blueprints`)                                                                                                                                                                                                                                                               |
| "An automatic tax pot" as a feature                                                | decision (h) list                                                                                                                                                                                       | Not built; "Coming soon" on `/features` (X3)                                                                                                                                                                                                                                                                                                                                                    |
| "Instant download of digital products"                                             | §2.3 V13, receipt copy `mig/00001210:1834`                                                                                                                                                              | Not delivered (wave 8 C1); "Coming soon" (W2) — #281 flag k                                                                                                                                                                                                                                                                                                                                     |
| "Buy a fixed-price service at checkout"                                            | §2.3 V13; the draft "Browse single jobs" link (`model=One-Off`)                                                                                                                                         | One-off service listings are refused at checkout (PS501, `CheckoutBackendService.ts:235-253`) — #281 flag q                                                                                                                                                                                                                                                                                     |
| "Built for enterprise buyers"                                                      | —                                                                                                                                                                                                       | An enterprise cannot go active (no RPC, no plan checkout) — #281 flag s                                                                                                                                                                                                                                                                                                                         |
| "Lead-heavy split template" / a selectable Finder's fee                            | §2.3 V5, L3                                                                                                                                                                                             | Not a template (a co_op split with uneven stakes); finder's fee and all-to-vault are offered disabled; they need Pro Team, which cannot be bought (N8)                                                                                                                                                                                                                                          |
| "Drag a stage and see the dates move"                                              | §2.3 V3                                                                                                                                                                                                 | Stage items are `movable: false` (`packages/types/projects/timeline.ts:280,299`)                                                                                                                                                                                                                                                                                                                |
| "Freelancers earn a bonus for finishing early"                                     | §2.3 V3, setup copy                                                                                                                                                                                     | Nothing writes `deadline_bonus_cents` — #281 flag g                                                                                                                                                                                                                                                                                                                                             |
| "Sync with Google or Outlook" / "Connect GitHub, Zoom or your calendar"            | §2.3 V4, V15                                                                                                                                                                                            | Every connection refused (`IntegrationsBackendService.ts:26-31`)                                                                                                                                                                                                                                                                                                                                |
| "See who's online" / presence dots                                                 | §2.3 V6                                                                                                                                                                                                 | No presence source; every roster row is `offline` (`live-support.ts:543-555`)                                                                                                                                                                                                                                                                                                                   |
| "No one can take you off-platform"                                                 | §2.3 V6                                                                                                                                                                                                 | Edits, proposal text and file names are not masked (#147 (c), H1) — #281 flag n                                                                                                                                                                                                                                                                                                                 |
| "Every file is virus-checked"                                                      | decision (h) list                                                                                                                                                                                       | No scanner (`live-uploads.ts:43-44`; wave 8 H3)                                                                                                                                                                                                                                                                                                                                                 |
| "Assemble a team in under 4 minutes"                                               | decision (h) list                                                                                                                                                                                       | No measurement exists                                                                                                                                                                                                                                                                                                                                                                           |
| "Built on a Deno and Rust architecture"                                            | decision (h) list                                                                                                                                                                                       | No Rust in the repo; not a visitor benefit — #281 flag r                                                                                                                                                                                                                                                                                                                                        |
| "0% escrow capital lost"                                                           | decision (h) list                                                                                                                                                                                       | No metric                                                                                                                                                                                                                                                                                                                                                                                       |
| "Never miss a deadline"                                                            | draft                                                                                                                                                                                                   | Unprovable outcome                                                                                                                                                                                                                                                                                                                                                                              |
| Competitor fees ("Upwork 10–20%")                                                  | decision (h) list                                                                                                                                                                                       | Owner ruling (#281): no competitor figures without a sourced, dated citation; none is provided                                                                                                                                                                                                                                                                                                  |
| "No bidding, no surprises"                                                         | §2.6 glossary                                                                                                                                                                                           | No proof; freelancers do send applications and proposals (Decision #154)                                                                                                                                                                                                                                                                                                                        |
| "The next card gets funded" / a "Needs payment" column / a "Done" column           | §2.3 V1, L3                                                                                                                                                                                             | Chain Reaction funds the same ticket's next stage (#210); lanes are New · Ready · In Progress · Review · Completed (#210 (E))                                                                                                                                                                                                                                                                   |
| "Money paid out" / "stages delivered" from `search.platform_stats`                 | `LandingPayload.stats`                                                                                                                                                                                  | `paid_out` counts USD only and `stages_delivered` counts a status nothing writes (`mig/00003004_views_finance_integrations_analytics.sql:163-189`) — #281 flag p                                                                                                                                                                                                                                |
| SoftwareApplication `offers {price: "0"}` (JSON-LD)                                | the old `landingJsonLd` (`seo.ts:23-77` before P0 and L1; deleted in L1, and L4's `core/landing-seo.ts` emits no such node)                                                                             | No proof the product is "free" as a claim; dropped unless the owner confirms (§9)                                                                                                                                                                                                                                                                                                               |
| Testimonials                                                                       | `LandingPayload.testimonials`                                                                                                                                                                           | Seed-only today; decision (h) bans fake testimonials. Not on the page until real reviews exist                                                                                                                                                                                                                                                                                                  |
| "Is my money safe? — Yes." (an unconditional yes)                                  | FAQ 1 draft                                                                                                                                                                                             | Money can leave a held escrow without approval (row 1; #281 flag f until #290 merges); FAQ 1 opens "Projective uses payment protection (escrow)." instead (B5)                                                                                                                                                                                                                                  |
| "Search for a team that already works together"                                    | hero option 1 draft                                                                                                                                                                                     | Nothing checks shared history or past work together; a team made yesterday from strangers qualifies (A3)                                                                                                                                                                                                                                                                                        |
| "One team for the whole job" / a team that "applies for your project"              | hero option 2, FAQ 7 drafts                                                                                                                                                                             | A team applies to a stage and holds only the stages it is accepted on (A5, A8)                                                                                                                                                                                                                                                                                                                  |
| "Every project is a board"                                                         | V1 SSR, /features V1 drafts                                                                                                                                                                             | Session engagements are projects with no board (`session-model.ts:52-55`); K1's "Every job you post runs on a board" instead                                                                                                                                                                                                                                                                    |
| "Until then, the task shows Needs funding" (the task's state)                      | §4.6 draft                                                                                                                                                                                              | An unfunded ticket's STATE reads Draft until a hold is refused (`funding-state.ts:158-173`); B4 instead. The card's TAG reading Needs funding from the start ships as K2 (`fundingTagState`; #288 (G) as amended by #298 (A))                                                                                                                                                                   |
| "If your wallet is short, it waits until you top up"                               | V1 frame 6 draft                                                                                                                                                                                        | A top-up alone restarts nothing for an individual client (D2)                                                                                                                                                                                                                                                                                                                                   |
| "A flat {platformFee} fee" / "Flat fee"                                            | pricing h2, how 5, V2, FAQ 2, meta and numbers drafts                                                                                                                                                   | Per-payer negotiated rates change the fee at release (C1; #281 flag j); held until legal confirms                                                                                                                                                                                                                                                                                               |
| "The fee comes out of the team's payment when you approve"                         | pricing, FAQ 2 drafts                                                                                                                                                                                   | Session escrows release automatically, with no approval, and the fee is taken then (C3)                                                                                                                                                                                                                                                                                                         |
| "Goes to them 24 hours after each session" (for every seat)                        | ways-to-work, /features V13 drafts                                                                                                                                                                      | A group seat is one escrow released 24 hours after the cohort's last sitting (J2)                                                                                                                                                                                                                                                                                                               |
| "Ongoing work across as many stages as you need"                                   | ways-to-work draft                                                                                                                                                                                      | Pipeline listings cap at 12 stages (L2)                                                                                                                                                                                                                                                                                                                                                         |
| "Taken times are greyed out, with the reason shown"                                | V4 frame 2 draft                                                                                                                                                                                        | The reason is only in the accessible name (`SlotPicker.tsx:105-109`); J9 instead                                                                                                                                                                                                                                                                                                                |
| "Pick a time from the freelancer's real calendar"                                  | V4 SSR, /features V4 drafts                                                                                                                                                                             | The grid is Projective availability; no external calendar is synced (J8)                                                                                                                                                                                                                                                                                                                        |
| "Moving a group session? Everyone votes."                                          | V4 caption and 1280 frame drafts                                                                                                                                                                        | The host never votes (J10); "Attendees vote" instead                                                                                                                                                                                                                                                                                                                                            |
| "If attendance doesn't settle it…" / "Missed sessions, sorted"                     | §4.6, FAQ 8 drafts                                                                                                                                                                                      | No tracked room is minted, so every claim goes to a reviewer, and the review SLA never rules (J4, J5)                                                                                                                                                                                                                                                                                           |
| "Nobody can pick up more work than they can handle" / "Never overloaded"           | §4.8 draft                                                                                                                                                                                              | Capacity is checked on claims and assignments only; seating on a stage is not, and sessions are not counted (O1; Decision #214)                                                                                                                                                                                                                                                                 |
| "Phone numbers, emails and payment links are hidden while a project is under way"  | /features V6 draft                                                                                                                                                                                      | Masking runs on insert only, over a fixed host list; edits are never masked (R2; #281 flag n)                                                                                                                                                                                                                                                                                                   |
| "Programs can't be uploaded"                                                       | /features V7 and wireframe drafts                                                                                                                                                                       | Only native binaries are refused; scripts, .jar / .apk and .msi pass (S3)                                                                                                                                                                                                                                                                                                                       |
| "Every payment is recorded in a log that can't be changed"                         | §4.6 draft                                                                                                                                                                                              | Pending releases and escrows are mutable rows; only wallet-balance changes reach the append-only ledger (I1)                                                                                                                                                                                                                                                                                    |
| "Popular:" as the chip label                                                       | L2 work order, hero draft                                                                                                                                                                               | On a quiet platform trending degrades to the most-listed terms (U3); "Try:" instead                                                                                                                                                                                                                                                                                                             |
| "Half of all stages are approved within this time of being paid for"               | numbers draft                                                                                                                                                                                           | A funding-to-approval median covers approved stages only (Y3)                                                                                                                                                                                                                                                                                                                                   |
| A converted "approx." protected total                                              | numbers tile 1 draft                                                                                                                                                                                    | The FX rates are seed-only and stale (#281 flag c); one currency, never converted (Y1)                                                                                                                                                                                                                                                                                                          |

### 5.2 The footer on the landing pages (L6, #303 (C))

`PublicFooter` renders on `/` and `/features` after `.lp-root` (#285 (B)), so its words are on the
page and the gate holds them too. The landing mounts it as
`<PublicFooter products={false} claimsGate />` (`LandingShell.tsx`): no Products surface until W2
(neither the marketplace nor "Sell your products"), the legal documents by their plain names
(`PLAIN_LEGAL_LABELS`: "Payment protection terms", the name §4.6 gives the escrow terms, and
"Ownership transfer deed"; #283 (C), (D)), "Ready-made teams" for the teams directory, which nothing
orders by trend (the #301 (C) class), and the newsletter note without "Unsubscribe any time.", which
no unsubscribe path keeps yet (`newsletterNote`, `apps/web/features/marketing/core/footer-links.ts`;
`footer-links.test.ts`). Every other page keeps #289 (B)'s words. Links that only name a page
("About", "Help centre", the legal documents) are labels, not claims. Owner: keep these rows, or
rule `PublicFooter` outside the gate (#303 FLAG (d)).

| #   | Sentence as it appears on the page                             | Status  | Proof                                                                                                                                                                                                                                                                                                       |
| :-- | :------------------------------------------------------------- | :------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FT1 | The place to find, hire and work with ready-made teams.        | Shipped | #289 (B)'s tagline. Find: U1; hire: a team applies and is seated as one (A1, A5); work with: the stage's board and its room (K1, R1)                                                                                                                                                                        |
| FT2 | Safe & easy payments (a link)                                  | Shipped | Held safely before work starts: B1, B3; the link opens the payment protection article (`HELP_WHAT_IS_ESCROW`, `footer-links.ts`), whose absolutes L6 corrected (#303 (E)). "Easy" is the voice and states no figure                                                                                         |
| FT3 | Ready-made teams (Explore & learn)                             | Shipped | Teams are an Explore category (`packages/types/explore/items.ts:31-41`; A1); the link is `/explore?category=teams`, which orders nothing by trend, so never "Trending teams" here (`teamsDirectoryLabel`)                                                                                                   |
| FT4 | New teams, new features, and the odd good idea. No spam, ever. | Model   | What the newsletter is for. Nothing is sent yet: no email-provider sync or confirmation mail exists (`packages/backend/services/newsletter/NewsletterBackendService.ts:37-38`)                                                                                                                              |
| FT5 | We only use your email for updates.                            | Shipped | The address is stored only as a newsletter subscription (`community.subscribe_newsletter`, `NewsletterBackendService.ts:17-19`), on which no client role holds any privilege (`mig/00002021`, `NewsletterBackendService.ts:36-37`)                                                                          |
| FT6 | Every request gets a reference number.                         | Shipped | P3's contact intake answers every filed request with a receipt carrying the reference the sender quotes (`ContactBackendService.submit`, `packages/backend/services/contact/ContactBackendService.ts:274-278`), `CT-XXXX-XXXX` (`formatContactReference`, `packages/types/contact/intake.ts:410-419`; #276) |

---

## 6. Visualizers (§2.3 re-verified)

Every demo is a pure simulation over typed fixtures (Zod-validated against the real
`@projective/types` shapes) with no network calls and no writes; money in integer minor units; the
fee bp passed in from the server. Demo modules live **outside** `islands/` (e.g.
`features/landing/core/demos/`) because every file under an `islands/` folder is registered as an
island and evaluated by the server snapshot at boot (`vite.config.ts:43, 62-95`, at the repo root);
DemoHost is the only island and `import()`s the active one (#284 flag).

| id  | name                 | status                                                                            | where it appears                                                                                                                                                    | sim facts it must mirror                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | must not show                                                                                                                                                                                                                                                                                      | reduced-motion version                                                      |
| :-- | :------------------- | :-------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------- |
| V1  | Work board           | Shipped (board, work-start gate, Chain Reaction)                                  | Hero theatre (passive, inert loop) · stage tab `board` (default) · `/features` Run the work                                                                         | Lanes New · Ready · In Progress · Review · Completed (claimed + in_progress fold into In Progress; anything else in New). Funding tags Draft · Needs funding · Processing · Funded · In progress · In review · Released (shown as "Team paid", #283 (b)) · Failed · Refunded; `canStart` only when Funded. Lock = not personal ∧ target ∈ {claimed, in_progress, in_review} ∧ source ∉ that set ∧ claimed ∧ ¬canStart. Client drop of an unclaimed card → "A freelancer starts this task by claiming it." Freelancer drop = claim → hold from the client's live wallet; refusal leaves it Ready + Needs funding. Hold = exact price; fee = floor(amount × bp / 10000); payout pending 7 days. Chain Reaction on a non-final stage → same task, next stage, held from live balance (or Needs funding / Draft when off); final stage → Completed. Keyboard: Space · Arrows · Enter · Escape, `aria-live` moves and reasons | A "Needs payment" or "Done" column; "the next card" funded; a client starting an unclaimed card; a fee on top; instant withdrawal; presence dots; the demo's "Move to…" menu presented as the product's                                                                                            | Six labelled frames with Previous/Next; the hero theatre is a static poster |
| V2  | Payment protection   | Shipped flow (#165, #187, #191, #194, #197, #198, #202); the demo is a simulation | Stage tab `payments` · `/features` Money                                                                                                                            | £5,000 in stages 150000 / 200000 / 150000. Hold: wallet −= stage exactly; tag Funded; only open/assigned/in_progress fundable. Release per escrow: fee floor, payout pending → Available after 7 days. Chain Reaction or Needs funding when short. Withdraw: Available only, min 1000 (£10), verified payout account. Fair Exit tiers 25/50/75 chosen by the client; share floor; fee on the share; refund immediate, fee-free; stage → Cancelled; an unclaimed prepaid escrow refunded whole                                                                                                                                                                                                                                                                                                                                                                                                                            | The client paying +5%; a fee on refunds or the unearned share; Fair Exit by elapsed time or by the freelancer; withdrawing before 7 days or spending pending money; instant payouts; refunds to the card; deadline bonuses; card fees passed through; an FX lock; a dispute button on project work | Frames                                                                      |
| V3  | Timeline             | Partial (zoom, lanes, links shipped; stage drag false)                            | `/features` Run the work only                                                                                                                                       | px/day clamp [0.6, 2400], default 44, wheel ×1.12; tier ladder year/quarter → day/hour; stage start = fixed start ?? predecessor end + max(0, lag); one date → milestone; Overdue in warning tone; ticket due-date drag only on a project with deadline terms, client only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Dragging a stage bar; re-flow; a deadline bonus or "+10%"; a timeline on a Task; negative-delay overlaps                                                                                                                                                                                           | Static frames at three zoom tiers with Previous/Next                        |
| V4  | Booking              | Shipped (slots across zones, reschedule rounds, add-to-calendar); sync ❌         | Stage tab `booking` · `/features` Run the work                                                                                                                      | ≤ 2 attendees incl. host → the other party confirms; > 2 → vote. Eligible = roster minus host; quorum floor(e/2)+1; ≥ 2 ballot slots, ≤ 12; deadline min(earliest slot − 12h, start − 12h) or all voted; no majority → lapsed; 12h lockout; slots absolute instants, days in the viewer's zone, provider zone named                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Calendar sync or busy import; auto-created meeting links; the host voting; a majority among answerers only; moves inside 12h; a plurality winner                                                                                                                                                   | Frames                                                                      |
| V5  | Team pay             | Shipped (co_op stakes + vault); finder's fee / all-to-vault SQL-only              | Stage tab `splits` · `/features` Money · static still in For freelancers                                                                                            | fee = floor(amount × bp / 10000) on the amount only; payout = amount + bonus − fee; finder first; vault = floor(rest × vault_bp / 10000); each active member floor(pool × bp / 10000), ordered bp desc then id; dust → vault; Σ = payout. Even split floor(10000/n) with the spare bp to the owner. Examples: 200000 → 190000; vault 19000; 57011 / 56994 / 56994 + dust 1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Instant payout; a tax pot; a "Lead-heavy" template; all-to-vault described as lead-heavy; dust to the lead; a fee on the bonus; a fee on top; a template picker or Pro upgrade button; a vault-share control; an even split presented as the default                                               | Frames                                                                      |
| V6  | Team room            | Partial (chat, attachments, masking; presence ❌)                                 | `/features` Run the work                                                                                                                                            | `maskPii` pass order email → payment link → `$handle` → phone (8+ chars); tokens `[email hidden]` / `[link hidden]` / `[handle hidden]` / `[phone hidden]`; only while the project is protected; 8,000-character cap                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Presence or typing; a pre-send warning; masking edits; masking after the handover; embeds; AI detection                                                                                                                                                                                            | Frames                                                                      |
| V7  | Files & sharing      | Shipped ("virus-checked" ❌)                                                      | `/features` Trust                                                                                                                                                   | pending_upload → scanning (byte sniff) → uploaded / error; programs refused; share = one file or folder, link or public, expiry none/24h/7d/30d, limit 1–100,000, revoke terminal, every failure the same not-found                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | "Virus-checked"; editing through a link; a different "expired" page; quotas; Drive/Dropbox                                                                                                                                                                                                         | Frames                                                                      |
| V8  | Search as you type   | Shipped                                                                           | **Hero search** (live, read-only) · `/features` Find & hire row, with no poster (#302 (C)); the page's own live search is its final call to action (`#get-started`) | `SuggestQuerySchema` (q ≤ 80, scope); 200ms debounce, abort, sequence guard; caps (2 hits per type, 6 isolated, 5 terms, 4 handles, 6 trending); teams fold into `freelancers`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Invented results; a ⌘K hint                                                                                                                                                                                                                                                                        | Typewriter off; static placeholder; suggestions still work without motion   |
| V9  | Ways to work         | Partial (Task / One-off / Pipeline creatable; sessions bookable)                  | `/features` Run the work; its line ("See how … each run") leans on its help article, with no visualizer (#302 FLAG (h))                                             | Type hints (`setup.ts:973-984`); lock triggers (One-off/Task at stage start, Pipeline at claim, Session at booking); rooms per type                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | A session as a client-created project; buying a one-off listing at checkout; a timeline on a Task                                                                                                                                                                                                  | Frames                                                                      |
| V10 | Your currency        | **Held** (#281)                                                                   | Nowhere                                                                                                                                                             | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | "Locked at funding"; live rates                                                                                                                                                                                                                                                                    | n/a                                                                         |
| V11 | Team builder         | **Held** (#302 (B)): no team-builder demo built yet                               | Nowhere until its demo exists (then `/features` Find & hire)                                                                                                        | Seat cap Team 4 / Pro Team 15 (owner counts); apply needs published + ≥ 2 members + verified shareholders; link `/explore?category=teams&skill=…&q=…`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Prices as quotes; > 4 free seats; the `members` facet (renders, never applied); automatic assembly; a one-member team applying                                                                                                                                                                     | Frames                                                                      |
| V12 | Fair Exit & no-shows | Partial (Fair Exit; disputes for sessions only)                                   | `/features` Money (and V2's toggle)                                                                                                                                 | Fair Exit as V2. Sessions: claim after start → audit: provider absent (15 min) on a tracked room → refund; both ≥ 80% → dismissed; else 48h response → under review → operator rules release / refund / split                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | An automatic split by time; a freelancer-started exit; project disputes; a Refund Offer; an Evidence Vault; automatic rulings after the 72h SLA; reputation strikes; a fee on the refund                                                                                                           | Frames                                                                      |
| V13 | Services & sessions  | Partial (sessions and tickets payable; one-off listings refused; downloads ❌)    | `/features` Find & hire                                                                                                                                             | Session lines "Session booked · payment held" / block per sitting / cohort seat; add-to-calendar; product fee seller-deducted, pending 7 days                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | A download button; a buyer library; "Join call"; an 8–20% commission; calendar sync; buying a one-off service listing; the app's "escrow held" wording (never the word "escrow" in demo copy, #283)                                                                                                | Frames                                                                      |
| V14 | Sell your best work  | Not shipped                                                                       | `/features` Coming soon (static)                                                                                                                                    | None                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | A royalty %, a founding-partner payout, "Request to sell", a minted link, the word "Blueprint"                                                                                                                                                                                                     | Static by design                                                            |
| V15 | Connected tools      | Not shipped                                                                       | `/features` Coming soon (static, no brand names)                                                                                                                    | None                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Toggles that appear to connect                                                                                                                                                                                                                                                                     | Static by design                                                            |
| V16 | Verification         | Shipped                                                                           | `/features` Trust                                                                                                                                                   | Identity states Not verified · In review · Verified · Needs another try · Expired; payout account Not set up · Pending · Ready · Needs attention · Unavailable; payout-ready = both; ≤ 5 sessions/24h; never regresses                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Projective storing ID or bank details; a phone rung; client verification; instant approval                                                                                                                                                                                                         | Frames                                                                      |
| —   | Tax pot              | Not shipped                                                                       | `/features` Coming soon (static)                                                                                                                                    | None                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Any skim                                                                                                                                                                                                                                                                                           | Static by design                                                            |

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
goes down"): **110,956 bytes** (111.0 KB), re-pinned 2026-10-20 at main `91948f22` (`a04fd582`;
before it 110,845 bytes at `20c36095`, and the first pin, 110,842 bytes at `dee9a336`). The layout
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
run `deno task build && deno task budget:landing --repin` and commit `js-budget-baseline.json`.
`--repin` writes the measured baseline with the new merge base and the build's time. It refuses
(exit 1) to raise the pin while main has not been merged since (that growth is the branch's own),
and (exit 2) a working tree with uncommitted changes under `apps`, `packages`, `vite.config.ts`,
`deno.json` or `deno.lock` (re-pin a committed tree only: a lazy landing chunk can move bytes into
the shared baseline chunks, so uncommitted work would be pinned as main's; #298 (G)), a build older
than HEAD, the baseline's sources or any watched landing source, or a checkout without main.
`deno task budget:landing --help` prints the same procedure.

**The build id is measured as a constant (Decision #302 (E), FLAG for the owner).** Fresh writes the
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
default-exports the same function How it works and the demo posters render, Fresh registers an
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
`deno task serve` (which compresses nothing), `/` reads 3,548 ms median (3,796 worst, n = 15) and
`/features` 2,812 ms (n = 5), FCP equal to LCP, waiting on 170 kB of HTML and 291 kB of CSS
identity-encoded; the same build behind gzip reads 1,944 ms and 1,860 ms. INP (p98 120 / 128 ms
median) and CLS (0.00002 / 0) pass. Desktop passes either way. The final re-run on a fresh build of
the fixed tree (§10) reads the same budget (`/` landing-owned 29,671 bytes, `/features` 24,196; the
baseline 110,956 at the pin) and, on the phone as served, `/` 3,496 ms median (3,912 worst, n = 5)
and `/features` 2,688 ms; behind gzip 1,864 ms and 1,760 ms. INP (112 / 120 ms) and CLS (0.00002
/ 0) pass.

**Compression in the app, 2026-12-11 (#735, PRD-A8).** #303 FLAG (a) is fixed: the owner ruled
"compress in the app", and `compression()` (`apps/web/utils/compression.ts`, the first middleware in
`apps/web/main.ts`; `SYSTEM_ARCHITECTURE.md` §Transport compression) gzips every page and every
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

| Metric          | Method                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| :-------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Initial JS      | `deno task build && deno task budget:landing` (`scripts/landing-budget.ts` over `features/landing/core/js-budget.ts` and `core/island-graph.ts`, unit-tested by `js-budget.test.ts` and `island-graph.test.ts`): it reads `apps/web/_fresh/client/.vite/manifest.json`, warns on a build older than the landing's sources, walks the client entry plus every island each landing page renders for a guest and for a signed-in visitor, gzips each chunk with `CompressionStream`, puts each initial chunk in a group by the mount of the islands that reach it (app baseline · landing-owned · layout host · footer), reports each island's added and exclusive weight, and exits 1 when a failing line is over: the landing-owned 60 kB, the app baseline's pin while held (#289 (A); after a main merge it is reported until `--repin`), an island's own-weight cap (the hero's 20 kB), a landing-owned lazy chunk's 35 kB. Dev-server sizes are meaningless (unbundled). **L1, 2026-10-18, before the ruling: OVER** — 171.8 kB guest / 394.4 kB signed in against an all-in 60 kB: client entry 23.0, the `_app` islands 86.7 (CurrencyBridge 44.7, OfflineBridge 20.6, DesignSystemRoot 14.2, WebVitalsBridge 3.0, ImageFallbackBridge 2.0, ExploreHistoryTracker 1.9, ServiceWorkerBridge 0.3), `TicketDeepLinkHost` 47.2 (46.6 exclusive), the landing's islands 11.7, the footer's 3.1, `ChatPopoutHost` 222.6 signed in (§9 row 29). **L2, 2026-10-18, as ruled: within budget** — app baseline 109.8 / 110 kB (0.2 kB of headroom); landing-owned 24.3 / 60 kB (HeroSearch 10.9, LandingBackground 7.9, LandingHeader 4.1, HeroTheatre 1.0, SchemaInjector 0.4); own weight HeroSearch 18.2 / 20 kB, HeroTheatre 3.4 / 12 kB; lazy, each ≤ 35: the hero's `ExploreService.ts` 31.7 and `search-history.ts` 0.7, `constellation-gl.ts` 4.5, `theatre-player.ts` 1.4, `CategorySheet.tsx` 1.0. Reported: `LazyChatHost` 4.1 signed in, the footer 3.4, page totals 137.5 guest / 141.6 signed in, and `ChatPopoutHost` 259.7 (+55 lazy behind it), fetched only once a chat is open. **#289 re-pin, 2026-10-19:** app baseline 110,842 bytes (110.8 kB) at main `dee9a336`, after main's live-fix merge (`968a8605`; the last reading before it was 111.2 kB); landing-owned 19.8 / 60 kB; HeroSearch 19.3 / 20 kB own weight; within budget. |
| LCP / INP / CLS | Playwright (`npm:playwright-core@1.56.1`, the `deno task test:e2e` harness) against `deno task start`, Chromium with CDP CPU throttling ×4 and a Slow-4G network profile, cold cache, five runs, median reported; `WebVitalsBridge` already reports CLS/LCP/INP to `/api/logs/vitals` and is read back                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Background gate | The same harness with `prefers-reduced-motion`, `data-motion="reduced"`, a coarse pointer, Save-Data and `deviceMemory` 2: assert the spotlight never follows (`data-lp-bg="static"`); #288 retired the WebGL gates                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Pause rules     | Scroll the hero offscreen and toggle `document.visibilityState`; assert the rAF loop stops                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

Security stays as is: CSP needs no change (`script-src 'self'`, no `unsafe-eval`; `img-src https:`
admits placehold.co; `font-src 'self' data:`; `connect-src` blocks fetching external textures, so
none are fetched).

---

## 8. Assets

No stock photography; every image has width/height or an `aspect-ratio`.

| Use                                                                                | Source                                                                                                                                                                                                             | Notes                                                                                                                                                                                                                   |
| :--------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How it works art (6)                                                               | none: the section is the sticky money-flow stage, real components over its fixture (§2.2 note 7, §4.3; #298 (B))                                                                                                   | The six placeholder illustrations are retired                                                                                                                                                                           |
| Ways to work art (3)                                                               | none: three inline SVG schematics drawn in `WaysToWorkView` (`WayMark`: a job in milestones, tasks across stages, a booked slot), decorative (`aria-hidden`) — L4 replaced the placeholder art (#301 FLAG (g))     | 120×32, drawn in the page's line and ink tones                                                                                                                                                                          |
| Demo posters (4, SSR)                                                              | Server-rendered stills of each demo's opening picture, drawn by the demo's own parts (`BoardPicture`, `PaymentsPoster`, `BookingPoster`, `TeamPayPoster`)                                                          | No files; `role="img"`, `inert`, named per §4.4 (#298)                                                                                                                                                                  |
| Board fixture covers (if any)                                                      | `https://placehold.co/320x180?text=Homepage+design` · `Logo+v2`                                                                                                                                                    | Labelled, per L3                                                                                                                                                                                                        |
| `/features` chapter stills (3; L5 — the 13 tile posters went with the bento, #288) | Find & hire: the Booking demo's opening picture (`BookingPoster`); Run the work: the Work board's real kanban held still (`BoardPicture`); Money: the Payment protection demo's opening picture (`PaymentsPoster`) | Real components only (#302 (C) retired the two `placehold.co` stills, Find & hire's and Trust's); Trust prints its rows bare until a real capture of the verification flow exists (§9 row 37); Coming soon has no still |
| Demo fixture avatars                                                               | `/test_images/profile_2.webp`, `profile_3.jpg` … `profile_6.jpg` copied from the root `/test_images/` into `apps/web/static/test_images/` (same filenames; P0 does this)                                           | Seeded profile URLs from the payload win when available                                                                                                                                                                 |
| Fallback avatar                                                                    | `DEFAULT_AVATAR_URL` `/avatars/profile.png` (already static, #714)                                                                                                                                                 | Suggestions; a rail card never prints it — with no cover and only the default avatar it shows the owner's initials, and a picture that fails to load gives way to them (L4, `RailScroll`)                               |
| Rail covers, owner avatars, suggestion thumbnails                                  | Payload / suggest URLs (`publicObjectUrl`, seeded from `/test_images` by the seed pipeline)                                                                                                                        | Never a second hard-coded copy; a project (brief) card has no picture (projects carry no media)                                                                                                                         |
| Money-flow diagram, grain                                                          | Inline SVG / data-URI SVG authored in `features/landing`                                                                                                                                                           | No file assets                                                                                                                                                                                                          |
| og:image                                                                           | none yet                                                                                                                                                                                                           | Owner follow-up (§9); no placehold.co in social cards                                                                                                                                                                   |
| `platform/marketing/hero.webp` (`LandingPayload.heroImage`)                        | seeded                                                                                                                                                                                                             | Unused by this direction; L1 may drop it from the payload                                                                                                                                                               |

---

## 9. Open flags and owner follow-ups

Each is also a FLAG in the decision row named; none is resolved silently.

| #  | Item                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Needs                                                                                                                                                                                                                                                                                                                                                         | Row                          |
| :- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------- |
| 1  | **RULED #285 (A): no ring.** Focus indicator — the owner chose the app-wide no-focus-ring directive over a landing-only ring                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Owner ruling before L1 styles focus                                                                                                                                                                                                                                                                                                                           | #280 (b)                     |
| 2  | **RULED #285 (B): allowlisted.** `lp-` namespace collision with the footer family; it renders outside `.lp-root`; rename after P8                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Owner OK to rename to `.site-footer` / `--sf-*` in L1 (or an allowlist)                                                                                                                                                                                                                                                                                       | #280 (a)                     |
| 3  | Board mock tokens: keep app tokens (matches the product, inherits #183 (e) 3.57:1) vs L3's `.lp-demo` bridge. **L3 kept the app tokens** (#298 (F)) and measured them: the in-app high-contrast channel widens them (`--text-secondary` 9.58:1 light HC, 12.52:1 dark HC on the viewport ground; §3.3 "viewport" rows), and Booking's status text moved to the audited `--lp-ok-*` / `--lp-refuse-*` inks. Still open: the ruling itself, and the app-wide defect that the OS channel alone never widens the app's tokens (`applyConfig` writes the normal scheme inline)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Owner ruling                                                                                                                                                                                                                                                                                                                                                  | #280 (c)                     |
| 4  | Fonts: system stacks today; a self-hosted OFL serif/sans                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Owner approval if wanted                                                                                                                                                                                                                                                                                                                                      | #280 (f)                     |
| 5  | **DONE (#290 on main).** **Workload-report release path** — the assignee could file a report that released the held escrow to themselves with no approval. Fixed as Decision #290 (`52dbbae3`), merged to main through `e17ef2c4` and onto this branch through `5494eafb`: filing suspends the ticket and moves no money. B1, B5 and B6 are **Shipped** (§5) and §5.1 row 1 no longer gives this reason                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Closed 2026-10-19 (L4)                                                                                                                                                                                                                                                                                                                                        | #281 (f)                     |
| 6  | **RULED #531 (A): absorbed.** Stripe processing fees: the docs, seed comment and invoice footer now say Projective pays them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Ruling: change the docs or build pass-through                                                                                                                                                                                                                                                                                                                 | #281 (b)                     |
| 7  | "Flat 5%" vs admin-negotiated rates — "flat" is out of every page sentence until confirmed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Legal / owner confirmation                                                                                                                                                                                                                                                                                                                                    | #281 (j)                     |
| 8  | Legal review of the payment-protection copy (§4.6, FAQ) and of P1's escrow terms before the terms link renders                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Lawyer                                                                                                                                                                                                                                                                                                                                                        | #281                         |
| 9  | **DONE (#602).** Fair Exit time rule (`finance-model.md`) vs the client-chosen tier in code — PM-WP4a built the rule: each ticket settles at the higher of the client's tier and the floor that the time passed and the work sent in have earned (`projects.fn_fair_exit_floor`), and the payments demo, §4.6 and the FAQ now say so.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Doc fix                                                                                                                                                                                                                                                                                                                                                       | #281 (d), #602               |
| 10 | Disputes on project work promised in `PRODUCT_MANAGEMENT.md` / PRODUCT_SPEC vs sessions-only code                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Doc fix or build                                                                                                                                                                                                                                                                                                                                              | #281 (e)                     |
| 11 | Deadline bonus promised in setup copy ("an extra 10%") and never paid                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Product fix (out of landing scope)                                                                                                                                                                                                                                                                                                                            | #281 (g)                     |
| 12 | V10 currency view held until a live rate feed exists and the FX snapshot claim is fixed (L5: catalogued as held in `core/features-catalogue.ts`, never printed)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Owner                                                                                                                                                                                                                                                                                                                                                         | #281 (c)                     |
| 13 | One-off service listings cannot be paid at checkout; the "single job" tile now posts a job (`/projects?create=1`) instead of browsing them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Owner may revert to browse once one-off checkout ships                                                                                                                                                                                                                                                                                                        | #281 (q)                     |
| 14 | **DONE (L4).** P4's `medianFundingToApprovalHours` definition — the tile's label must match it. P4 takes the median over delivered stages (approved or paid, with an escrow released to a payee) of the hours from the stage's first released escrow being created to its last release (`mig/00001265:115-142`); tile 3's label, "Half of approved stages were approved within this time of being paid for.", says exactly that, and the landing rounds the figure up so "within" stays true (Y3; #301 FLAG (e))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Closed 2026-10-19 (L4)                                                                                                                                                                                                                                                                                                                                        | #281                         |
| 15 | SoftwareApplication `offers {price:"0"}` — **removed in L1** with the old `landingJsonLd`; it returns only if the owner confirms "free to join" as a claim                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Owner                                                                                                                                                                                                                                                                                                                                                         | #281, #286                   |
| 16 | og:image for `/` and `/features` (no placeholder in social cards)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Asset                                                                                                                                                                                                                                                                                                                                                         | #284                         |
| 17 | Hero animation cap: typewriter and board loop alternate on one timeline, with a visible "Pause the example" toggle from `--bp-md` and a 5-second typewriter cap below it (WCAG 2.2.2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Owner OK                                                                                                                                                                                                                                                                                                                                                      | #284 (a)                     |
| 18 | V1 twice (hero theatre + default stage tab) — kept: passive vs hands-on                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Owner may veto (default the stage to `payments`)                                                                                                                                                                                                                                                                                                              | #284 (b)                     |
| 19 | Theme control in the pill (and the menu sheet), not in L1's pill spec                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Owner OK                                                                                                                                                                                                                                                                                                                                                      | #284 (c)                     |
| 20 | The hero picker's "Businesses" option vs `SEARCH_SCOPES` (People & businesses, Articles) site-wide; "Products" is left out until W2 ships                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Owner: follow L2 (as specced) or `SEARCH_SCOPES`                                                                                                                                                                                                                                                                                                              | #284 (d)                     |
| 21 | **RULED #289 (B): fixed here.** The owner answered "Fix it here (Recommended)" (2026-10-19). PublicFooter now says "The place to find, hire and work with ready-made teams." (tagline), "New teams, new features, and the odd good idea. No spam, ever." (newsletter lede), "Hire ready-made teams" and "Trending teams" (links) on every public page; "For helpers" and "Find helper gigs" stay (no banned word, and the §2.1–§2.3 wireframes draw "For helpers"). The flag was: PublicFooter copy ("micro-agency helper teams", "helpers") breaks #283 on every public page, `/` included: §4.10 bans "micro-agency" in page copy while §4.11 keeps the footer unchanged (Decision #13). L3 (#298 (E)): on `/` and `/features` the footer also leaves out "Products marketplace" until W2 (`PublicFooter products={false}`), as §4.1 does for the picker                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Ruled 2026-10-19                                                                                                                                                                                                                                                                                                                                              | #283 (a), #289 (B)           |
| 22 | **DONE (L5).** `/features` on `/` shortcut: its only search (the final CTA instance) takes `/` — `FeaturesPage` mounts it with `slashFocus` and no typewriter                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Owner may veto                                                                                                                                                                                                                                                                                                                                                | #282 (a)                     |
| 23 | Founder / about data, testimonials, customer logos: none on the landing until real (P4 owns the manifesto)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Owner supplies real data later                                                                                                                                                                                                                                                                                                                                | #281                         |
| 24 | `.lp-portal` widens the owner's "scoped to `.lp-root`" for panels the overlay layer moves to `<body>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Owner may veto                                                                                                                                                                                                                                                                                                                                                | #280 (g)                     |
| 25 | "Open app" replaces "Get started" as well as "Sign in" for a signed-in visitor                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Owner may veto                                                                                                                                                                                                                                                                                                                                                | #284 (n)                     |
| 26 | The theatre is a static poster below `--bp-md` (the V1 loop plays from `--bp-md` only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Owner may veto                                                                                                                                                                                                                                                                                                                                                | #284 (o)                     |
| 27 | A direct INSERT of a ticket already in a work state skips the work-start gate (AFTER UPDATE only); needs a BEFORE INSERT guard                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Product fix (out of landing scope)                                                                                                                                                                                                                                                                                                                            | #281 (w)                     |
| 28 | **DONE (L4).** L4's "build P4 if it hasn't landed" was overridden while P4 was in flight on a peer branch, so the numbers section waited. P4 landed with the public routes (main `73550174`, here `5494eafb`) and L4 built the numbers on `PublicMetricsService` (Y1–Y4 are Live metric rows, §5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Closed 2026-10-19 (L4)                                                                                                                                                                                                                                                                                                                                        | #284 (e)                     |
| 29 | **RULED #286 (A): strip + defer + rescope.** Options (2), (3) and (4) together: `/` and `/features` strip `?tkv=` with a server 303, `LazyChatHost` defers `ChatPopoutHost` until a chat is open, and the 60 kB counts landing-owned JS while the app baseline is held at its measured 109,799 bytes (#287; §7 has the shape and the L2 measurement). The flag was: initial-JS budget OVER on the app baseline. §7's never-exempt 60 kB counts the global `_app.tsx` islands, which are 86.7 kB on their own (109.7 with the client entry); `/` measures 171.8 kB for a guest and 394.4 kB signed in (§7). Options: (1) trim or lazy-load the global islands on the landing paths (app-wide work); (2) swap `TicketDeepLinkHost` on `LANDING_PATHS` for a small `?tkv=` stripper (−46.6 kB, ~125 kB left); (3) defer `ChatPopoutHost` on `/` for a signed-in visitor (−222.6 kB); (4) rescope the 60 kB to landing-owned JS (11.7 kB today) and track the baseline separately                                                                                                                                                                                                                                                                                                                                               | Ruled 2026-10-18, before L2; L6 enforces the ruled shape (§7)                                                                                                                                                                                                                                                                                                 | #286 (A)                     |
| 30 | **L2 board model vs the product (FLAGS #287 (B), (C)).** (B) §5 K2 and the V1 frame-1 draft say a described, priced, unbought ticket's tag reads Draft; the product's card reads Needs funding (`fundingTagState`), and the board model's own header count already counted it. The model now tags it the product's way. (C) §4.1 drew "Homepage design (Funded)" in In Progress; the product's card shows no tag in a work lane and #283 (B) keeps the tags verbatim ("In progress"). The model now leaves the work lanes untagged, as the card does. Either can be reversed by the owner before L3 builds V1 on the model. **RULED #298 (A)** (amending #288 (G)): the tag is `fundingTagState`'s from the start — #288 (G)'s "Draft, then Needs funding after a refused start" parenthetical is withdrawn; §4.4 frame 1, K2, K3, §5.1 and the §2.1 reduced-motion frame follow. Owner to confirm                                                                                                                                                                                                                                                                                                                                                                                                                          | Ruled by #298 (A); owner to confirm                                                                                                                                                                                                                                                                                                                           | #287 (B), (C)                |
| 31 | **The amber family in the first viewport (§2.8).** The overhaul's acceptance list said "no amber anywhere in the first viewport"; the board's Needs funding tag (the product's `--warning` lifecycle status, about `rgb(149 99 9)` in light) sits in the first viewport from 768 to 1600. It is kept as the product draws it (#288 (G), §B.11.3) — no `--lp-amber` renders — until the owner rules whether lifecycle statuses are exempt from that line                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Owner ruling                                                                                                                                                                                                                                                                                                                                                  | #288 (G)                     |
| 32 | **RULED #289 (A): re-pin on each main merge.** The owner answered "Re-pin on each main merge (Recommended)" (2026-10-19). The pin is `core/js-budget-baseline.json`, written by `deno task budget:landing --repin` after each main merge; over it fails only while no main merge postdates it, and main's growth is reported, never failing (§7). Re-pinned 2026-10-19 at 110,842 bytes, main `dee9a336` (the reading before main's merge `968a8605` was 111.2 kB). The flag was: the app baseline at 111.2 kB gzip against the 109,799-byte pin (#287 (A)(12)) after main's merge `5494eafb` (54 files under `packages/types` and `packages/ui/display`; CurrencyBridge's `@projective/types` closure 44.7 → 46.0 kB), no landing file in that graph, while the pin could only go down (#286 (A), #287 (A))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Ruled 2026-10-19; re-pin after every main merge (§7)                                                                                                                                                                                                                                                                                                          | #286 (A), #287 (A), #289 (A) |
| 33 | **Payment protection terms link: two gates (#301 (B)).** §4.6 renders "Read the payment protection terms" once P1 lands; row 8 above holds it until a lawyer has reviewed P1's escrow terms. P1 has landed and both versions are drafts (`reviewedAt: null`), so L4's review follows the stricter gate (the link renders once the version in effect has a `reviewedAt`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Owner ruling                                                                                                                                                                                                                                                                                                                                                  | #301 (B)                     |
| 34 | **"Popular services" vs the data contract (#301 (C)).** §4.5 / U4 title the first rail "Popular services"; its data is `home.recommended.services`, ranked by the quality score (review volume damped, capacity-capped sellers lowered, Discovery Boost for new talent), whose contract says the surface must not imply otherwise. The rail reads "Services" until the owner picks: keep "Services", use Explore's "Recommended services", or fill a popularity-worded rail from `home.trending` only when `kind === "trending"`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Owner ruling                                                                                                                                                                                                                                                                                                                                                  | #301 (C)                     |
| 35 | **A converted protected total on `/about` (#301 (A)).** `totalValueProtected.converted` now marks a multi-currency total; the landing hides it, `/about` still prints it without disclosure (#277 flag (c))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Owner ruling for `/about`                                                                                                                                                                                                                                                                                                                                     | #277 (c) · #301 (A)          |
| 36 | **L4 copy and spec departures awaiting a ruling (#301 FLAGS (e)–(k)).** The no-fee FAQ question "Who pays the fee?"; "At least" for the protected total where #277 (i) suggested "over"; the median rounded up where `/about` rounds to the nearest hour; inline SVG schematics in place of §8's placeholder art; the rails in the marketplace's recommended order with paid placements left out; the `final` background variant and the live header links; For freelancers and teams leading with its figure and a four-up grid where the §2.3 frame draws the points beside the figure; and (k) the build's smaller departures — the rails' price line by Explore's starting-price rule in the listing's own currency where §4.5 / U4 drew "from £###", text-only project cards, initials where a card has no picture, the numbers' labels in the body register with the footnote "Approved and paid out.", the "Pricing" section header, the calculator's "Try:" label and stepper names, a price over £10,000,000 read as invalid, the calculator's own text field in place of `@projective/ui`'s NumberInput, and the hero's grain faded at its foot                                                                                                                                                                   | Owner ruling                                                                                                                                                                                                                                                                                                                                                  | #301                         |
| 37 | **`/features` stills (L5; #302 (C)).** Every still is a real component: Find & hire the Booking demo's opening picture (beside "Services & sessions"), Run the work the board, Money the payments picture. Trust prints its rows bare until a real capture of the verification flow exists; the two `placehold.co` stills are retired (a grey slab in a product window read as a wireframe mock, brief Part 1 #5). §6's "`/features` poster linking to the hero" for V8 is not built: the Search row has no poster and no control, the page's own live search being its final call to action                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | A real capture of the verification flow; owner: a V8 poster or link, or none                                                                                                                                                                                                                                                                                  | §8 · #302 (C)                |
| 38 | **`/features` rows with no help article yet (L5).** Search as you type, Timeline, Booking and Files & sharing have no "Learn more": the help centre has no article on them, and a row never links a guessed slug or the hub in its place                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Help articles (P2 content)                                                                                                                                                                                                                                                                                                                                    | §4.12                        |
| 39 | **V11 Team builder held (#302 (B)).** Its claim W1 is "Shipped (demo)" and §6 "Shipped as a demo", but no team-builder demo exists, so the row described something a visitor could do nowhere, and its "Learn more" (the hiring article) never mentions building a team. It is catalogued as held like V10 and never printed; its line returns with its demo. Also flagged (h): V9's line "See how a task, a job, ongoing work and a session each run." is a visualizer's caption with no visualizer — its "Learn more" (Task, One-off or Pipeline) shows three of the four. L6 (#303): still open; L4's sentence column now carries the as-built line                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Owner: build the V11 demo or keep it held; V9's wording or a V9 visualizer                                                                                                                                                                                                                                                                                    | #302 (B), (h)                |
| 40 | **"Try it"'s name (#302 (A)).** §4.12 bound `aria-label` "Try {title}", which does not contain the visible "Try it" (WCAG 2.5.3 Label in Name — the rule #298 (D) applied to "Start again"). The name is now the visible words, then the title visually hidden: "Try it: Work board"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Owner confirms the amendment                                                                                                                                                                                                                                                                                                                                  | #302 (A)                     |
| 41 | **DONE (L6, #303 (E)).** **Two "Learn more" articles state what §5.1 removed (#302 (f)).** Payment protection links `/help/escrow-and-payments/what-is-escrow`, whose lead says the money "is released to the freelancer only when the work is approved" (§5.1 row 1 omits "only paid when you approve": approval is not the only release path); Team room links `/help/account-and-security/contact-details-in-messages`, whose lead says contact details in messages "are replaced with placeholders" (§5.1 omits the unqualified claim: edits are never masked, R2). The `/features` copy is clean; the links stay. L6 corrected both leads, what-is-escrow's body ("only moves when they approve") and two more the claims walk found: `get-payout-ready` ("checks this before you earn", #281 flag o → "before you take on project work, not only when you withdraw") and the session no-show article's lead shown on `session-cancellations` ("a missed session is refunded automatically", #281 flag t → "stays held while the claim is decided"); `00005071_seed_editorial_help.sql` is regenerated, and the database takes it at the next `deno task db:reset`. Pages the landing does not link still say "before you earn" (the Terms draft, a getting-started callout, the "no hold, no work" article; #303 (f)) | Done; the unlinked pages stay with P1/P2 (#303 (f))                                                                                                                                                                                                                                                                                                           | #302 (f) · #303 (E)          |
| 42 | **The phone dialog is a bottom sheet sized to the demo (#302 (D)).** §2.5 frame 8 and §2.6 note 8 draw a full-height sheet at 375; the build sizes the sheet to the demo's 3 / 4 window, up to the screen's height (about 106px of scrim above it at 812px), so nothing sits empty under the demo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Owner: keep, or a full-height sheet                                                                                                                                                                                                                                                                                                                           | #302 (D)                     |
| 43 | **The budget's measurement and the dialog's cap (#302 (E), (G)).** The app baseline is measured with the client entry's embedded build id replaced by a fixed stand-in (§7): without it the held pin passed or failed on the commit's hash (the L5 tree read 110,847 at `48304ff2`, 2 over). FeatureDemoDialog's own-weight cap is 22 kB, set by L5 over its 19.4 kB reading (no work order sets one; 16 kB of it is the Dialog family the baseline already loads)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Owner: confirm the stand-in (or a byte tolerance); the cap, or an exclusive-weight cap                                                                                                                                                                                                                                                                        | #289 (A) · #302 (E), (G)     |
| 44 | **The dialog's description (#302 (F)).** The app's `Dialog` describes itself by its whole body, which here holds the demo's every control (about 500 characters read on opening); the island points `aria-describedby` at its intro instead. A `describedBy` prop on `@projective/ui`'s `Dialog` is the cleaner fix, but `Dialog` ships in the held app baseline, so it waits for main                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | A `Dialog` `describedBy` prop on main, then the island uses it                                                                                                                                                                                                                                                                                                | #302 (F)                     |
| 45 | **DONE (#735).** **Transport compression (#303 FLAG (a)).** The production server sends every response identity-encoded: `deno task serve` runs `deno serve apps/web/_fresh/server.js`, Deno 2.9's server adds no `Content-Encoding`, and `apps/web/main.ts` registers no compression. On L6's throttled phone LCP fails on `/` (3,548 ms median in the audit, 3,496 ms in the final run) and `/features` (2,812 and 2,688 ms); behind gzip the same builds read 1,944 and 1,864 ms, and 1,860 and 1,760 ms (§7, §10). App-wide and not caused by the landing, so not changed in the landing track. Ruled 2026-12-11 by the owner: compress in the app. `compression()` (`apps/web/utils/compression.ts`) is the first middleware in `main.ts`, ahead of `staticFiles()`, on L6's reference plus file transfers (`Accept-Ranges: bytes`, `Content-Disposition: attachment`), and `SYSTEM_ARCHITECTURE.md` §Transport compression records it. §7's phone LCP, re-run on a saturated host, reads `/` 4,648 ms and `/features` 3,280 ms as served (identity 5,376 and 4,004): to be read again on a quiet host                                                                                                                                                                                                                 | Closed 2026-12-11 (#735); §7's LCP reading on a quiet host is left                                                                                                                                                                                                                                                                                            | #303 (a) · #735              |
| 46 | **DONE (#735).** **The head tags render in `<body>` (#303 FLAG (b)).** `apps/web/deno.json` compiles JSX with `"jsx": "precompile"` and no skip list, so `routes/_app.tsx`'s static `<head>` and `<body>` become one template string; Fresh 2 marks the head and body rendered only when it diffs them as elements, so it writes its own fallback `<head>` first and the browser parses the app's title, description, canonical, robots, Open Graph, Twitter card, viewport and icons inside `<body>` (a crawler reads a canonical only from `<head>`). Pre-existing: main `91948f22` renders the same. `landing.spec.ts` "every head tag sits in the document's <head>" fails until it is fixed. `"jsxPrecompileSkipElements": ["html", "head", "body"]` is in `apps/web/deno.json` (#735): on the production build every page checked has one `<head>` holding every head tag, and none in `<body>` (§10, after the verdict)                                                                                                                                                                                                                                                                                                                                                                                              | Closed 2026-12-11 (#735)                                                                                                                                                                                                                                                                                                                                      | #303 (b) · #735              |
| 47 | **Y4 is not enforced in code (#303 FLAG (c)).** `finance.public_metrics()` counts every escrow it can see; neither seeded nor Stripe test-mode money is excluded (`finance.inbound_payments.livemode` is never read). The guarantee is the environment's: the seeds load only through `supabase db reset`, and a production deployment must run a live key, which nothing enforces. Y4 is **Blocked on #303 (c)**; hidden on the dev seed (8 escrows < 10)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Owner: (a) exclude escrows a test-mode payment locked, in `00001265` in place with a probe (a test-mode top-up that later funds a hold from the wallet stays untraceable), and/or refuse a test key in production; or (b) accept the environmental guarantee and amend Y4's proof                                                                             | #303 (c)                     |
| 48 | **The footer and the claims gate (#303 FLAG (d)).** #289 (B) fixed the footer's words site-wide; the §5 gate holds every sentence on `/` and `/features`. The landing pages pass `claimsGate` (§5.2), so they print plain legal names, "Ready-made teams" and no unsubscribe promise, and with `products={false}` no "Sell your products". Every other page keeps #289 (B)'s words: "IP Transfer Deed", "Escrow Terms", "Trending teams" over a directory nothing orders by trend, and "Unsubscribe any time." with no unsubscribe path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Owner: keep the §5.2 rows, rule `PublicFooter` outside the gate, or give every page the gate's words                                                                                                                                                                                                                                                          | #289 (B) · #303 (d)          |

---

## 10. L6 launch gate (2026-10-20)

The final verification of the landing track, after the #303 fix pass, on a fresh production build:
the worktree at `a04fd582` with the fix pass applied and uncommitted (`deno task build`, exit 0,
03:19–03:21 BST), served by `deno serve -A --unstable-kv apps/web/_fresh/server.js` on a local port
(what `deno task serve` runs) under `env -u SUPABASE_SERVICE_ROLE_KEY`, against the live local
Supabase. The in-process harnesses import the same build (1,864 files, md5-checked before and after
the run). Browser: system Chrome, headless, through `npm:playwright-core@1.56.1`; axe-core 4.10.3 is
injected by the scratch harness and is not a repo dependency. Methods are §7's. The leak check
compares against a throwaway worktree of main `91948f22` (the merge base), built for it and removed
after. Evidence paths are relative to the session scratchpad
`C:/Users/Ahmed/AppData/Local/Temp/claude/C--Users-Ahmed--claude-spares-spare-L8S9Ye/4a42c780-d0b5-4519-8891-67f470667e95/scratchpad/`:
`l6/final/` holds this run, `l6/` the audit's. Nothing is committed, so every fix below is in the
working tree with its commit pending. The focus ring is recorded and never failed (#285 (A)).

| Check                                                                                                                                                                                                                                                                                                                                            | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Evidence                                                                                                 | Fix (commit pending)                                                                                                                                                                                                                                                |
| :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Performance**                                                                                                                                                                                                                                                                                                                                  |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |                                                                                                          |                                                                                                                                                                                                                                                                     |
| LCP < 2.5 s, `/`, throttled phone (1.6 Mbps, 150 ms RTT, CPU ×4, 375×812), as built                                                                                                                                                                                                                                                              | **FAIL** — 3,496 ms median, 3,912 worst (n = 5). LCP equals FCP on every run (`p.lp-hero__lead`): the paint waits for 169.7 kB of HTML (ends at 2,841 ms) and 290.7 kB of CSS in 26 sheets (ends at 2,732 ms), with 427.8 kB of JS competing, all identity-encoded                                                                                                                                                                                                                        | `l6/final/perf-serve.json` (`mobile /`)                                                                  | Not fixed in the track: #303 FLAG (a), §9 row 45. Transport compression at the edge, or a first `compress()` middleware in `apps/web/main.ts`; the patch is ready (`l6/owner-patches/transport-compression.patch`) and needs the owner's or an architect's sign-off |
| LCP < 2.5 s, `/features`, throttled phone, as built                                                                                                                                                                                                                                                                                              | **FAIL** — 2,688 ms median, 2,708 worst (n = 5); LCP equals FCP (the hero's grain, `div.lp-bg--hero`), CSS 259.9 kB in 23 sheets ends at 2,092 ms                                                                                                                                                                                                                                                                                                                                         | `l6/final/perf-serve.json` (`mobile /features`)                                                          | As above                                                                                                                                                                                                                                                            |
| The same build behind gzip (`serve-gzip.ts`, FLAG (a)'s reference)                                                                                                                                                                                                                                                                               | recorded — `/` 1,864 ms median, 2,128 worst; `/features` 1,760, 1,796 (n = 5 each); HTML 26.8 kB on the wire for `/`                                                                                                                                                                                                                                                                                                                                                                      | `l6/final/perf-gzip.json`                                                                                | —                                                                                                                                                                                                                                                                   |
| LCP, desktop 1280, unthrottled                                                                                                                                                                                                                                                                                                                   | pass — `/` 1,124 ms median, 1,164 worst (`span.lp-word` "ready-made"); `/features` 468, 484 (the h1)                                                                                                                                                                                                                                                                                                                                                                                      | `l6/final/perf-serve.json`                                                                               | —                                                                                                                                                                                                                                                                   |
| INP < 200 ms, `/`, throttled phone (18 interactions a run: the hero search's focus, typing, arrows and Escape, the four demo tabs, Pay, "Move to…", the lane pager, a FAQ item, the menu)                                                                                                                                                        | pass — per-run p98 median 112 ms (p75 112). One run of five read exactly 200 ms: the first keydown in the hero search waited 163 ms while the lazily imported `ExploreService` chunk evaluated (162 ms, long-animation-frame attribution); the audit saw 208 and 496 ms from the same cause                                                                                                                                                                                               | `l6/final/perf-serve.json` (`inp.worst[].loaf`)                                                          | Not a gate failure, recorded as a risk: warm the suggest chunk on idle after hydration, or on the field's `pointerdown`, so the first key never waits on its evaluation (`HeroSearch.island.tsx`). Behind gzip the worst run read 120 ms                            |
| INP, `/features` phone; desktop                                                                                                                                                                                                                                                                                                                  | pass — `/features` 120 ms median, 136 worst (11 interactions: "Try it" twice, a chapter link, the final search); desktop `/` 64 / 64, `/features` 88 / 88                                                                                                                                                                                                                                                                                                                                 | `l6/final/perf-serve.json`                                                                               | —                                                                                                                                                                                                                                                                   |
| CLS < 0.05 (at load, after a full wheel scroll, after the interactions)                                                                                                                                                                                                                                                                          | pass — phone `/` 0.00002 (`span.lp-search__caret`), `/features` 0; desktop `/` 0.00017, `/features` 0                                                                                                                                                                                                                                                                                                                                                                                     | `l6/final/perf-serve.json`                                                                               | —                                                                                                                                                                                                                                                                   |
| WebVitalsBridge read-back                                                                                                                                                                                                                                                                                                                        | pass — every run's `/api/logs/vitals` beacon (answered 204, never stored) equals the harness's observer, e.g. "LCP=3504 (needs-improvement), CLS=0 (good), INP=112 (good)"; 0 console errors and 0 failed steps in 30 runs                                                                                                                                                                                                                                                                | `l6/final/perf-serve.json` (`vitalsBeacon`)                                                              | —                                                                                                                                                                                                                                                                   |
| Initial JS: landing-owned ≤ 60 kB (`deno task budget:landing`)                                                                                                                                                                                                                                                                                   | pass — `/` 29,671 B, `/features` 24,196 B; "Within budget."                                                                                                                                                                                                                                                                                                                                                                                                                               | `l6/final/budget.clean.txt`, `l6/final/budget-bytes.json`                                                | —                                                                                                                                                                                                                                                                   |
| App baseline held to its pin (#289 (A))                                                                                                                                                                                                                                                                                                          | pass — 110,956 B against the pin's 110,956 (main `91948f22`, the merge base: held, no headroom)                                                                                                                                                                                                                                                                                                                                                                                           | `l6/final/budget-bytes.json`                                                                             | —                                                                                                                                                                                                                                                                   |
| Own-weight and lazy caps                                                                                                                                                                                                                                                                                                                         | pass — HeroSearch 19,345 / 20,000 B; DemoHost 7,573 / 8,000; HeroTheatre 3,886 / 12,000; PricingCalculator 2,474 / 6,000; RailScroll 1,330 / 4,000; MoneyFlow 964 / 8,000; FeatureDemoDialog 20,388 / 22,000; the largest lazy chunk BookingDemo 32,495 / 35,000. Page totals (reported): `/` 150,215 B for everyone and 154,389 signed in; `/features` 144,740 and 148,914                                                                                                               | `l6/final/budget-bytes.json`                                                                             | —                                                                                                                                                                                                                                                                   |
| The spotlight never starts under either reduced-motion channel, Save-Data, `hardwareConcurrency` ≤ 4, `deviceMemory` < 4, a coarse pointer or forced colours; pauses when hidden or offscreen; no loop; no WebGL                                                                                                                                 | pass — on `/` and `/features`, every case reads `data-lp-bg="static"` with its reason and never writes a transient `spotlight`, with 0 background rAF; the boundary (`hardwareConcurrency` 5, `deviceMemory` 4) lights it, so the gate does not over-block; the stubbed hidden tab and the scrolled-past hero pause it; 0 rAF callbacks in 5 s of idle after use and in every 3 s idle window of the 30 perf runs; no `<canvas>` and no WebGL context exist (#288)                        | `l6/final/gate.json`; `l6/final/perf-serve.json` (`idleRaf`)                                             | —                                                                                                                                                                                                                                                                   |
| A real hidden tab in headless Chrome                                                                                                                                                                                                                                                                                                             | recorded — not simulable (`visibilityState` stays `visible`); the stubbed case runs the same code path                                                                                                                                                                                                                                                                                                                                                                                    | `l6/final/gate.json`; `l6/hidden-probe.json`                                                             | —                                                                                                                                                                                                                                                                   |
| **Accessibility**                                                                                                                                                                                                                                                                                                                                |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |                                                                                                          |                                                                                                                                                                                                                                                                     |
| axe-core (wcag2a, wcag2aa, wcag21aa, wcag22aa, best-practice) on `/` and `/features` at 375 and 1280, light and dark, in every state (suggestions empty and typed, the category sheet, each demo live, Fair Exit on, the booking group view, the FAQ open, the four dialogs, the menu sheet, `?section=money`)                                   | pass — 70 scans in 4 contexts: 66 with no violation and 0 scan errors; the other 4 (1280, the suggestion panel open) carry only `scrollable-region-focusable` on `.lp-suggest`, triaged below. The audit's totals exactly                                                                                                                                                                                                                                                                 | `l6/final/a11y/axe-std.json`                                                                             | —                                                                                                                                                                                                                                                                   |
| The same matrix under `data-contrast="high"`, `data-font="dyslexic"`, `prefers-reduced-motion` and `data-motion="reduced"`                                                                                                                                                                                                                       | pass — high contrast 70 scans (66 with no violation), dyslexic 70 (66), both reduced-motion channels 33 (31); every remaining finding is the same `.lp-suggest` heuristic at 1280. In all, 243 scans, 229 with no violation, 0 errors                                                                                                                                                                                                                                                     | `l6/final/a11y/axe-{hc,dys,rm}.json`                                                                     | —                                                                                                                                                                                                                                                                   |
| The axe finding `scrollable-region-focusable` on the hero search's suggestion panel                                                                                                                                                                                                                                                              | recorded — the combobox's listbox popup, driven by `aria-activedescendant`: arrowing reaches every option and scrolls it into view, with no tab stop inside (audit triage, unchanged code). A `tabindex="0"` on the panel would add a stray stop, so none is added                                                                                                                                                                                                                        | `l6/a11y/suggest-scroll.json`                                                                            | —                                                                                                                                                                                                                                                                   |
| Keyboard only, end to end (K1 skip link · K2 `/` · K3/K4 search to `/explore` · K5 demo tabs · K6 the work board, drag and "Move to…" · K7 payments · K8 booking · K9 team pay · K10 FAQ · K11 every CTA and the full Tab walk · K12 the `/features` dialogs · K13 `?section=` · K14 the menu sheet · frames under both reduced-motion channels) | pass — 62 checks pass, 6 recorded, 0 fail (the audit: 61, 6, 1). Full Tab walks end cleanly with 0 obscured (2.4.11) and 0 offscreen stops: `/` 124 stops at 1280 (one fewer than the audit: "Sell your products" is gone) and 89 at 375; `/features` 67 and 44. Every visible CTA in `.lp-root` followed with Enter: 30 at 1280, 22 at 375                                                                                                                                               | `l6/final/a11y/keys.json`, `keys-full.log`                                                               | —                                                                                                                                                                                                                                                                   |
| Focus after a refused "Move to…" lane (WCAG 2.4.3), the audit's failure                                                                                                                                                                                                                                                                          | pass — on `/` (375, light and dark) and inside `/features`' dialog, choosing In Progress before paying announces "Needs funding. Pay for this stage before work starts." and leaves focus on 'Move to… “Homepage design”'; Pay, In Progress and Review keep focus in the board (on the card's controls in its new lane); axe finds nothing in the refused state; the e2e test passes                                                                                                      | `l6/final/a11y/board-refused.json`, `dialog-move.json`; `l6/final/e2e-run.log`                           | Fixed (#303 (A)): `MoveMenu`'s lane button hands focus to its toggle before trying the move (`BoardDemo.demo.tsx`)                                                                                                                                                  |
| Contrast of every text run over the unlit and the lit spotlight (rendered pixels), and non-text contrast (1.4.11)                                                                                                                                                                                                                                | pass — the audit's rendered-pixel pass at `a04fd582` (8,300 run × state readings, 0 below the floor; lowest 4.74, MoneyView's minor units; 232 lit pairs, lowest 6.05; required boundaries ≥ 3.09). The fix pass changed no colour, token or style, only footer words; the footer re-check (computed colours over the first opaque ground, every run, `/` and `/features` at 1280 and 375, light, dark and both high-contrast states) reads 0 of 46 runs below the floor in every context | `l6/a11y/contrast-*.json`; `l6/final/a11y/footer-probe.json`                                             | —                                                                                                                                                                                                                                                                   |
| The landing's own 7:1 high-contrast aim (§3.3)                                                                                                                                                                                                                                                                                                   | recorded — WCAG AA holds; the Search label on `--primary` reads 5.13 (gate 12 keeps `--primary` invariant), Booking's group-session switch 5.14–5.37 at 375 (the demo viewport keeps the app's tokens, #298 (F))                                                                                                                                                                                                                                                                          | `l6/a11y/contrast-darkhc.json`, `contrast-phonehc.json`                                                  | —                                                                                                                                                                                                                                                                   |
| Both reduced-motion channels                                                                                                                                                                                                                                                                                                                     | pass — the audit's motion pass (0 running animations, 0 transitions over 20 ms, no `filter: blur`, demos in frames mode, press scale removed), and in this run the background stays static under both channels and every demo's frames are operable by keyboard (Next and Previous, `aria-disabled` at the ends, each step announced). The pinned header's glass `backdrop-filter` stays (static material, gate 9)                                                                        | `l6/a11y/motion-overlays.json`; `l6/final/gate.json`; `l6/final/a11y/keys.json`                          | —                                                                                                                                                                                                                                                                   |
| The dyslexic and high-contrast overlays apply to landing text                                                                                                                                                                                                                                                                                    | pass — the audit's sample (13 of 13 registers on `/`, 11 of 11 on `/features` switch face; every sampled high-contrast colour widens), and this run's axe matrix under each overlay                                                                                                                                                                                                                                                                                                       | `l6/a11y/overlays-data.json`; `l6/final/a11y/axe-{hc,dys}.json`                                          | —                                                                                                                                                                                                                                                                   |
| The OS high-contrast channel alone (`prefers-contrast: more`)                                                                                                                                                                                                                                                                                    | recorded — the app-wide #298 (F) flag: after hydration `data-contrast="normal"` turns the landing's OS block off; normal-mode text still passes AA                                                                                                                                                                                                                                                                                                                                        | `l6/a11y/os-contrast.json`                                                                               | —                                                                                                                                                                                                                                                                   |
| The no-focus-ring directive (#285 (A))                                                                                                                                                                                                                                                                                                           | recorded, never failed — of 124 stops on `/` at 1280, 11 change any computed style on focus (kanban cards' shadow, some rail cards' border, the skip link's reveal); 6 of 89 at 375; 1 of 67 and 1 of 44 on `/features` (the skip link). The accepted WCAG 2.4.7 regression                                                                                                                                                                                                               | `l6/final/a11y/keys.json`                                                                                | —                                                                                                                                                                                                                                                                   |
| **Honesty**                                                                                                                                                                                                                                                                                                                                      |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |                                                                                                          |                                                                                                                                                                                                                                                                     |
| Every factual sentence on `/` and `/features` has a §5 or §5.2 row                                                                                                                                                                                                                                                                               | pass — 833 unique strings walked (visible, hidden, aria-hidden, attributes, head, JSON-LD, demo frames and live regions, states, no-JS); all 317 claim-bearing sentences have a row (the audit: 11 without). 107 of the 115 rows render; A8, K6, Q1, W1 and Y1–Y4 do not, by design. The full table is §10.1                                                                                                                                                                              | `l6/final/claims/out-live/classified.json`; §10.1                                                        | Fixed (#303 (C)): the footer under `claimsGate` and §5.2 rows FT1–FT6; owner: FLAGS (d), (e)                                                                                                                                                                        |
| Banned terms (§4)                                                                                                                                                                                                                                                                                                                                | pass — 0 hits in page copy. "release" appears only in user-written project briefs on the live rails, and "product(s)" only in names, example data and the W2 "Coming soon:" line; "IP Transfer Deed" no longer renders (the landing prints "Ownership transfer deed")                                                                                                                                                                                                                     | `classified.json` (`banned`)                                                                             | Fixed (#303 (C))                                                                                                                                                                                                                                                    |
| "escrow" only in its four slots (#283 (C))                                                                                                                                                                                                                                                                                                       | pass — exactly the §4.6 explainer, FAQ 1's question and answer (and the FAQPage JSON-LD), and the meta description on `/`; "Escrow Terms" no longer renders ("Payment protection terms")                                                                                                                                                                                                                                                                                                  | `classified.json` (`escrow`)                                                                             | Fixed (#303 (C))                                                                                                                                                                                                                                                    |
| No §5.1 omitted claim renders                                                                                                                                                                                                                                                                                                                    | pass — 34 heuristic hits over every string, each one the audit already reviewed, except one new: "Ownership transfer deed" matches the IP-deeds pattern but names the P1 legal document, not a deeds feature                                                                                                                                                                                                                                                                              | `classified.json` (`omitted`)                                                                            | —                                                                                                                                                                                                                                                                   |
| Fee direction; no hard-coded fee                                                                                                                                                                                                                                                                                                                 | pass — the only "on top" phrases are "with nothing on top" and "no fee on top". With the islands' props rewritten in flight to 750 bp, every island re-derives (board £1,850 and 7.5%, payments £1,387.50 and £925, team pay £1,850); the 5% left is server-rendered and follows the server's fee                                                                                                                                                                                         | `l6/final/claims/out-live/walk-fee.json`                                                                 | —                                                                                                                                                                                                                                                                   |
| Live numbers hidden below the threshold; no tile for a null metric                                                                                                                                                                                                                                                                               | pass — `GET /api/public/metrics` reads `platformFeeBp` 500 and every figure null (`minN` 10), and `#numbers` is not rendered; the probe draws no tile for a null in the shipped fixture, partial-null, converted, failed-read and dev-axis hidden/auto cases                                                                                                                                                                                                                              | `walk.json` (`metricsApi`); `probe-converted.json`                                                       | —                                                                                                                                                                                                                                                                   |
| The median prints a true "within" (Y3, #277)                                                                                                                                                                                                                                                                                                     | pass — a 36.04 h median publishes as 36.1 and prints "37 hours" (the audit: "36 hours"); a converted total is dropped (the two-currency probe shows only stages and the median)                                                                                                                                                                                                                                                                                                           | `l6/final/claims/out-live/probe-converted.json`; `live-numbers.test.tsx`, `public-metrics-model.test.ts` | Fixed (#303 (D)): `roundHours` rounds up to the tenth                                                                                                                                                                                                               |
| Y4: the public metrics exclude seed and test data                                                                                                                                                                                                                                                                                                | **FAIL (latent)** — `finance.public_metrics()` reads neither a seed marker nor `finance.inbound_payments.livemode`; the figures are hidden today only because the dev seed has 8 escrows, under `minN` 10                                                                                                                                                                                                                                                                                 | `supabase/migrations/00001265_functions_finance_public_metrics.sql:75-142`; `l6/claims-issues.json` I-04 | Not fixed: #303 FLAG (c), §9 row 47. Y4 is Blocked; the owner chooses an SQL exclusion with a probe and/or refusing a test key in production, or the environmental guarantee                                                                                        |
| §5 proofs still cite their text                                                                                                                                                                                                                                                                                                                  | pass — 299 references resolve, 0 unresolved. Of the audit's 71 moved or changed ranges, 60 now cite exactly the text the writing commit cited; 6 cite a range holding at least 89% of it, where code was edited around it (A7, F1 ×2, F6, H2, N6); N5 points at the rebuilt save path; L1, N2 and N8 were rewritten                                                                                                                                                                       | `l6/final/claims/drift-final.json`, `drift-contain.json`, `proof-refs.txt`                               | Fixed (#303 (F))                                                                                                                                                                                                                                                    |
| The linked help articles ("Learn more", footer, body links)                                                                                                                                                                                                                                                                                      | pass for the content; the shared database lags — all 10 linked pages answer 200. Rendered from the content source (`EDITORIAL_BACKEND_LIVE=false`), none states a §5.1-omitted absolute; the regenerated `00005071_seed_editorial_help.sql` carries the corrected lines and none of the removed ones (editorial content and SQL tests: 24 passed). The shared local database, not reset by this run, still serves the old lines on 7 of the 10 pages until its next `db:reset`            | `l6/final/claims/out-live/articles-content.json`, `articles-live.json`; `l6/final/editorial-tests.log`   | Fixed in content (#303 (E)); the database takes it at the next reset. FLAG (f): unlinked pages still say "before you earn" (the getting-started "Payout-ready before you earn" callout, the Terms draft, "no hold, no work")                                        |
| Coming soon labelled; held rows absent; the terms link withheld; the demos write nothing; the FAQPage equals the visible FAQ                                                                                                                                                                                                                     | pass — W2, X1, X2, X3 and N8 read "Coming soon"; V10 and V11 are absent from the page and the ItemList; `#payment-protection` links only "Get help with payments" (#301 (B), §9 row 8); 0 non-GET requests across every frame walk and interactive pass (only `GET /api/explore/suggest`); the FAQPage's 8 questions and answers equal the visible text (e2e)                                                                                                                             | `walk.json`; `features-1280.json`; `l6/final/e2e-run.log`                                                | —                                                                                                                                                                                                                                                                   |
| `/features`' V9 caption                                                                                                                                                                                                                                                                                                                          | **FLAG (open)** — "See how a task, a job, ongoing work and a session each run." captions no visualizer (#302 (h)); L4 now carries the line the page prints                                                                                                                                                                                                                                                                                                                                | `features-1280.json` (`#run-the-work`)                                                                   | Owner: reword V9, or build its visualizer                                                                                                                                                                                                                           |
| **Leak**                                                                                                                                                                                                                                                                                                                                         |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |                                                                                                          |                                                                                                                                                                                                                                                                     |
| No `lp-` name or `--lp-*` token outside the exempt paths                                                                                                                                                                                                                                                                                         | pass — `lp-leak.test.ts` passes (the landing test run below); a repo grep finds the audit's same 12 source files outside `features/landing/`, every hit allowlisted: the #285 (B) footer family, the three named token exceptions (`hero-search.css`, `changelog.css`), comments, and one file name in `scripts/landing-budget.ts`                                                                                                                                                        | `l6/final/landing-tests.log`; grep over `apps/web`, `packages`, `scripts`, `supabase/functions`          | —                                                                                                                                                                                                                                                                   |
| The client entry's CSS and every non-landing island's CSS, by content in cascade order, against main                                                                                                                                                                                                                                             | pass — the client entry's 5 sheets are byte-identical; of 330 non-landing islands, 329 are byte-identical and DeliveryTour (`/about`) adds one rule, `.abt__more` (L5's link, expected). `TicketView-CTkTUxOI.css` is byte-identical to main's and no `funding-status-*.css` chunk is built (the audit's failure)                                                                                                                                                                         | `l6/final/leak-css.json`                                                                                 | Fixed (#303 (B)): `styles/demos/payments.css` `@import`s `funding-status.css` instead of a JS import                                                                                                                                                                |
| App routes' rendered CSS (16 routes, server-rendered in-process from both builds)                                                                                                                                                                                                                                                                | pass — 15 of 16 link byte-identical CSS (`/explore` 250,794 B, `/@handle` 707,755 B, `/help` 160,865 B, `/legal/terms` 173,571 B); `/about` reads 157,871 → 158,101 B, the `.abt__more` rule. Island sets match main on all 16 and no app route links a landing-owned sheet. Signed out, `/projects`, `/home`, `/messages` and `/settings` redirect to `/login`, so their signed-in sheets are covered by the island comparison                                                           | `l6/final/leak-routes.json`, `leak-ssr-{landing,main}.json`                                              | —                                                                                                                                                                                                                                                                   |
| No landing chunk or sheet is reachable from a non-landing island or route                                                                                                                                                                                                                                                                        | pass — 331 non-landing client entries reach no landing chunk, statically or dynamically, and link none of the 9 landing-owned sheets; 12,824 chunk visits find no `lp-` name outside the footer family and no `--lp-*` token                                                                                                                                                                                                                                                              | `l6/final/leak-graph.json`, `leak-jsnames.json`                                                          | —                                                                                                                                                                                                                                                                   |
| **SEO**                                                                                                                                                                                                                                                                                                                                          |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |                                                                                                          |                                                                                                                                                                                                                                                                     |
| Exactly one h1; headings never skip a level                                                                                                                                                                                                                                                                                                      | pass — one h1 in the HTML sent, without JavaScript and hydrated: "Hire a ready-made team. Pay one stage at a time." and "Everything Projective does"; 38 headings on `/` and 22 on `/features` open with the h1 and skip no level; axe `page-has-heading-one`, `heading-order` and `empty-heading` pass                                                                                                                                                                                   | `l6/final/seo-smoke-serve-full.json`; `l6/final/e2e-run.log`                                             | —                                                                                                                                                                                                                                                                   |
| Title, meta description, canonical, robots and Open Graph per §4.0 / §4.12; "escrow" in the meta description                                                                                                                                                                                                                                     | pass — `/`: "Projective — Hire a ready-made team with payment protection" and §4.0's description, which contains "escrow"; `/features`: §4.12's title and description (no "escrow", by #283 (C)). One canonical each, the page's path with any query dropped (`/?demo=payments` → `/`, `/features?section=money` → `/features`); `index, follow` and no `X-Robots-Tag`; og:type, site_name, title, description and url once each                                                          | `l6/final/seo-smoke-serve-full.json`                                                                     | —                                                                                                                                                                                                                                                                   |
| The head tags sit in `<head>`                                                                                                                                                                                                                                                                                                                    | **FAIL** — every page is served as two documents: Fresh's fallback `<head>` first, then the app's `<html><head>…`, which the browser parses inside `<body>`; title, description, canonical, robots, Open Graph, the Twitter card, viewport and icons all land in `<body>` on `/` and `/features` (and on every app page; main `91948f22` is the same)                                                                                                                                     | `l6/final/e2e-run.log` ("one `<head>`, holding every head tag"); `l6/seo-head-placement.json`            | Not fixed in the track: #303 FLAG (b), §9 row 46. `"jsxPrecompileSkipElements": ["html", "head", "body"]` in `apps/web/deno.json` (patch: `l6/owner-patches/head-placement.patch`; verified on a throwaway main build) with a decision row                          |
| JSON-LD parses: WebSite + SearchAction, Organization, FAQPage (`/`); WebPage + ItemList (`/features`)                                                                                                                                                                                                                                            | pass — one block per page, and it parses. `/`: Organization, WebSite with a SearchAction into `{origin}/explore?q={search_term_string}` (which answers 200), and a FAQPage whose 8 questions and answers equal the visible FAQ byte for byte. `/features`: WebPage, ItemList (15 items, each named as its row's h3, in DOM order), WebSite, Organization. No SoftwareApplication node                                                                                                     | `l6/final/seo-smoke-serve-full.json`; `l6/final/e2e-run.log`                                             | —                                                                                                                                                                                                                                                                   |
| The sitemap lists `/` and `/features`; robots.txt admits both                                                                                                                                                                                                                                                                                    | pass — `/sitemap.xml` answers 200 `application/xml` with 73 locations, the first two `/` and `/features`; `robots.txt` answers 200, no Disallow matches `/`, `/features`, `?demo=` or `?section=`, and it names the sitemap                                                                                                                                                                                                                                                               | `l6/final/seo-smoke-serve-full.json`                                                                     | —                                                                                                                                                                                                                                                                   |
| og:image                                                                                                                                                                                                                                                                                                                                         | recorded — absent on both pages, the owner's asset (§9 row 16); `twitter:card` is `summary`                                                                                                                                                                                                                                                                                                                                                                                               | `l6/final/seo-smoke-serve-full.json`                                                                     | Owner: the asset                                                                                                                                                                                                                                                    |
| **Smoke**                                                                                                                                                                                                                                                                                                                                        |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |                                                                                                          |                                                                                                                                                                                                                                                                     |
| 375 / 768 / 1280 / 1600 × light and dark, both pages: console errors, failed or 404 requests (bad `/test_images` paths), images, horizontal scroll, the scheme                                                                                                                                                                                   | pass — 16 visits under `deno serve`, each scrolled top to bottom: 0 console errors or warnings; 0 failed and 0 404 requests of 2,164; every image decodes with lazy ones forced eager (47 on `/`, 6 on `/features`; every `/test_images` file 200); no horizontal scroll; the chosen scheme applied and the islands hydrated on all 16. The e2e smoke reports no finding, and 4 reduced-motion visits are clean                                                                           | `l6/final/seo-smoke-serve-full.json`; `l6/final/e2e/landing-smoke-report.json`                           | —                                                                                                                                                                                                                                                                   |
| The hero search reaches `/explore` with `q` and `category`, with JavaScript and without                                                                                                                                                                                                                                                          | pass — hydrated at 375 (the category sheet), 768, 1280 and 1600 (the select), and without JavaScript at the same widths, the hero search lands on `/explore?category=freelancers&q=landing+page` and Explore shows the query; the final call to action's search lands on `/explore?category=services&q=design+system` with and without JavaScript                                                                                                                                         | `l6/final/seo-smoke-serve-full.json`; `l6/final/e2e-run.log`                                             | —                                                                                                                                                                                                                                                                   |
| Deep links: `?demo=payments` opens its tab; `?tkv=` answers 303 and keeps the rest                                                                                                                                                                                                                                                               | pass — `/?demo=payments` selects Payment protection and shows only its panel, with and without JavaScript and from `#demo`; `?tkv=` answers 303 to the same address without it, every other parameter kept, on both pages (7 cases), and a browser following `/?tkv=x&demo=payments` lands on the open tab                                                                                                                                                                                | `l6/final/seo-smoke-serve-full.json`; `l6/final/e2e-run.log`                                             | —                                                                                                                                                                                                                                                                   |
| `apps/web/tests/e2e/landing.spec.ts` on the production build (`E2E_LANDING_URL` = the served build)                                                                                                                                                                                                                                              | 6 of 7 tests pass (21 steps): SEO, sitemap and robots, the smoke at all widths in both schemes, the hero search with and without JavaScript, the deep links and the refused move. "Every head tag sits in the document's `<head>`" fails on `/` and `/features` (FLAG (b))                                                                                                                                                                                                                | `l6/final/e2e-run.log`; `l6/final/e2e/`                                                                  | Passes 7 of 7 once FLAG (b) lands                                                                                                                                                                                                                                   |

**LAUNCH VERDICT: NOT CLEARED.** The landing's own work passes: its copy is honest sentence by
sentence (§10.1), its JavaScript is within budget with the app baseline held, it is operable by
keyboard and clean under axe in every state, it shows no motion under either reduced-motion channel,
and it changes no app route's CSS. Launch is blocked by: **(1)** #303 FLAG (a), transport
compression: the throttled-phone LCP fails on both pages as served (3.5 s and 2.7 s) and passes
behind gzip (1.9 s and 1.8 s); **(2)** #303 FLAG (b), the head tags parsed in `<body>` on every page
(canonical, description, robots and social tags are invisible to crawlers that read `<head>`);
**(3)** §9 row 8, the lawyer's review of the payment-protection copy (§4.6 and the FAQ) and of P1's
draft escrow terms, which are still `reviewedAt: null`, so the terms link stays withheld (#301 (B));
**(4)** #303 FLAG (c), Y4: nothing in code keeps seeded or Stripe test-mode money out of the public
numbers, which matters the moment a deployment holds ten or more escrows. (1) and (2) are app-wide,
pre-existing and outside the landing's exempt paths; their patches are ready and each needs an
owner's or architect's OK and a decision row. Before launch, the shared database must also take the
regenerated help seed (`00005071`), or the linked help pages keep the removed absolutes. Waiting on
the owner but not blocking: #303 FLAGS (d)–(f); #301 FLAGS (a)–(k); #302 FLAGS (a)–(e), (g), (h)
((f) is closed by #303 (E)); #298 (A) and (F); og:image (§9 row 16); and the INP risk on the phone's
first keystroke recorded above.

**RE-GATE, 2026-12-11 (#735, PRD-A8): (1) and (2) are fixed; the verdict stays NOT CLEARED.** The
owner ruled #303 FLAG (a) "compress in the app" and asked for PRD-A8 to be finished, which is the
authority for the head-placement fix (b). Verified on a production build of main `462650a8` plus
#735 (`deno task build`, then `deno serve -A --unstable-kv` of `_fresh/server.js` on a local port,
against the live local database). Evidence paths are relative to the session scratchpad
`C:/Users/Ahmed/AppData/Local/Temp/claude/s/443604038383/scratchpad/`.

- **(1) Transport compression: fixed; the LCP budget is not yet shown.** `compression()` gzips HTML,
  CSS, JavaScript, SVG, the sitemap and `/api` JSON, with `Vary: Accept-Encoding` and no
  `Content-Length` (`/`'s HTML 40.8 kB on the wire against 313.0 kB identity; all 25 checks of the
  header matrix pass). It answers identity to a client without gzip (`gzip;q=0`, `identity`, no
  header, each with `Vary`), to a `HEAD`, a `Range` request and a revalidated asset's 304, for PNG
  and ICO files and the legal PDF download, and for a body under 1 KiB of known length (`/logo.svg`,
  the manifest). The chat long-poll answers at once without a tag (200 in 1.0 s, gzip, a weak `ETag`
  and `Vary`) and its hold ends in a bodiless 304 after 31.9 s, the 25 s hold plus its two reads on
  the saturated host (`a8/encodings.json`, `a8/heads.json`). The throttled phone's LCP, re-run on a
  saturated host, reads `/` 4,648 ms and `/features` 3,280 ms median as served, against 5,376 and
  4,004 ms identity on the same build (§7; `a8/lcp.json`): better, still over 2.5 s, and to be read
  again on a quiet host.
- **(2) Head placement: fixed.** With `"jsxPrecompileSkipElements": ["html", "head", "body"]`, `/`,
  `/features`, `/about`, `/legal` and `/explore` as a guest, and `/home` and `/explore` signed in as
  @marisdelacroix, each serve one `<head>` holding the title, viewport, icon and manifest tags and,
  on every public page, the description, canonical, robots, Open Graph and Twitter card tags, with
  none of them in `<body>` (the two `<title>`s inside `/about`'s body are inline-SVG names); none
  logs a console error, and every one hydrates its islands (Preact listeners on 30 to 292 elements)
  (`a8/heads.json`). `landing.spec.ts` against the same build passes 5 of its 7 tests, its
  head-placement test among them; the other two fail on drift older than this change: its signed-in
  redirect step signs in by a bare `POST /api/auth/login`, which the local Turnstile check refuses
  with a 400, and its search test waits for `#get-started input[name="q"]`, which the hero search's
  autocomplete field no longer renders (`a8/e2e-landing.log`). `deno task test:e2e:public` (the five
  fixture gates off) passes the feeds, the PDF, the sitemap, `robots.txt`, the layout-shift budget
  and every page at 375 and 768 px; at 1280 px axe reports one `target-size` finding on every page,
  the header's `.site-header__explore-toggle` (16 × 36 px clear, since `c82008df`), and it reads the
  same with `ds-tokens` placed before or after the stylesheets, as are all 39 tokens' computed
  values (`a8/e2e-public.log`, `a8/cascade.json`).
- **Still blocking launch:** (3) the lawyer's review of the payment-protection copy and P1's draft
  escrow terms (§9 row 8), and §7's phone LCP read on a quiet host. The help seed (`00005071`) must
  still reach the shared database before launch.
- **(4) #303 FLAG (c), Y4: closed by #733** (PRD-A9): the public numbers count real money only.

### 10.1 The claims walk (L6 final)

Walked on the same build in-process (`l6/final/claims/walk.ts`; `sentences.ts` → `analyze.ts` over
`mapping.ts`, with §5.2's FT rows parsed beside §5's): `/` and `/features` at 1280 dark, at 375
light with touch, and without JavaScript; the four demos' reduced-motion frame walks and their
interactive passes (Fair Exit at 25, 50 and 75); seven calculator states; the hero search; the 375
menu and category sheets; the four `/features` dialogs; and every same-origin link. The audit's full
walk with its issue list is `l6/claims.md`; this is the re-run on the fixed tree.

| Measure                                                         | Value                                                                                                                                                                                                      |
| :-------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unique strings                                                  | 833: 317 claim-bearing, 217 labels, calls to action and controls, 168 example data, 93 live data, 38 hidden concatenations                                                                                 |
| Claim-bearing sentences without a §5 or §5.2 row                | 0 (the audit: 11, all in the footer)                                                                                                                                                                       |
| Rows rendered                                                   | 107 of 115; not rendered by design: A8 (hero option 2), K6 (needs a drag), Q1 (alternate FAQ), W1 (held, #302 (B)), Y1–Y4 (the metrics are null, so the section is hidden)                                 |
| Verdicts                                                        | 305 PASS; 8 PASS, labelled Coming soon; 3 PASS on FT2 and FT4 (#303 FLAG (e)); 1 FLAG (V9, #302 (h))                                                                                                       |
| Banned terms · "escrow" outside its slots · §5.1 omitted claims | 0 · 0 · 0                                                                                                                                                                                                  |
| Links                                                           | 72 same-origin links: every one answers 200, except four that send a guest to `/login` (`/projects?create=1`, `/catalogue?create=service`, `/settings`, `/settings/verification`), each route's own answer |

<details>
<summary>Every claim-bearing sentence on <code>/</code> and <code>/features</code> (318 rows)</summary>

|   # | Sentence                                                                                                                                        | Where (page, section)                                                                        | Row                | Status                     | Proof                         | Verdict                                                                      |
| --: | :---------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------- | :----------------- | :------------------------- | :---------------------------- | :--------------------------------------------------------------------------- |
|   1 | Hire a ready-made team.                                                                                                                         | / #hero                                                                                      | A1                 | Shipped                    | valid                         | PASS                                                                         |
|   2 | Pay one stage at a time.                                                                                                                        | / #hero; / #why-different                                                                    | A2                 | Shipped                    | valid                         | PASS                                                                         |
|   3 | Search for a team that's already formed.                                                                                                        | / #hero                                                                                      | A3                 | Shipped                    | valid                         | PASS                                                                         |
|   4 | Work starts only once it's paid for.                                                                                                            | / #hero                                                                                      | B3                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|   5 | They're paid when you approve.                                                                                                                  | / #hero                                                                                      | B2                 | Shipped                    | valid                         | PASS                                                                         |
|   6 | Search freelancers, teams, services and projects                                                                                                | / #hero; / #get-started; /features #get-started                                              | U1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|   7 | 1 task needs £400 to start                                                                                                                      | / #hero                                                                                      | K8                 | Shipped                    | valid                         | PASS                                                                         |
|   8 | Fund all                                                                                                                                        | / #hero                                                                                      | K8                 | Shipped                    | valid                         | PASS                                                                         |
|   9 | One team, not five strangers.                                                                                                                   | / #why-different                                                                             | A1                 | Shipped                    | valid                         | PASS                                                                         |
|  10 | WHO YOU HIRE Five freelancers, hired one by one.                                                                                                | / #why-different                                                                             | Z1                 | Model                      | valid                         | PASS                                                                         |
|  11 | One ready-made team.                                                                                                                            | / #why-different                                                                             | A1                 | Shipped                    | valid                         | PASS                                                                         |
|  12 | They apply, work and get paid together.                                                                                                         | / #why-different                                                                             | A4                 | Shipped                    | valid                         | PASS                                                                         |
|  13 | HOW IT'S PRICED Open-ended hourly billing.                                                                                                      | / #why-different                                                                             | Z2                 | Model                      | valid                         | PASS                                                                         |
|  14 | A fixed price per stage, agreed before work starts.                                                                                             | / #why-different                                                                             | B7                 | Shipped                    | valid                         | PASS                                                                         |
|  15 | WHEN MONEY MOVES Pay up front for the whole job.                                                                                                | / #why-different                                                                             | Z3                 | Model                      | valid                         | PASS                                                                         |
|  16 | The team is paid when you approve it.                                                                                                           | / #why-different                                                                             | B2                 | Shipped                    | valid                         | PASS                                                                         |
|  17 | KEEPING TRACK Chase updates across email and chat.                                                                                              | / #why-different                                                                             | Z4                 | Model                      | valid                         | PASS                                                                         |
|  18 | See every task on one board, from New to Completed.                                                                                             | / #why-different                                                                             | K1                 | Shipped                    | valid                         | PASS                                                                         |
|  19 | TEAM PAY Work out who gets what by hand.                                                                                                        | / #why-different                                                                             | Z5                 | Model                      | valid                         | PASS                                                                         |
|  20 | Team pay splits automatically into each agreed share.                                                                                           | / #why-different                                                                             | N1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  21 | Search for a ready-made team, or post your own project.                                                                                         | / #how-it-works                                                                              | A3, L5             | Shipped                    | valid                         | PASS                                                                         |
|  22 | Your money is held safely.                                                                                                                      | / #how-it-works; / #demo frames (payments); / #demo interactive payments                     | B1                 | Shipped                    | valid                         | PASS                                                                         |
|  23 | Work only starts once it's paid for.                                                                                                            | / #how-it-works; / #demo; / #demo frames (board); +1                                         | B3                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  24 | Each task moves across its stage's board, from Ready to Review.                                                                                 | / #how-it-works                                                                              | K1                 | Shipped                    | valid                         | PASS                                                                         |
|  25 | Not quite right?                                                                                                                                | / #how-it-works                                                                              | M1                 | Shipped                    | valid                         | PASS                                                                         |
|  26 | Ask for changes.                                                                                                                                | / #how-it-works                                                                              | M1                 | Shipped                    | valid                         | PASS                                                                         |
|  27 | If the free rounds run out, extra rounds can be paid for where the terms offer them.                                                            | / #how-it-works                                                                              | M2                 | Shipped                    | valid                         | PASS                                                                         |
|  28 | The team is paid, minus the 5% fee.                                                                                                             | / #how-it-works                                                                              | B2, C1             | Shipped                    | valid                         | PASS                                                                         |
|  29 | Does the task have a next stage?                                                                                                                | / #how-it-works                                                                              | D1                 | Shipped                    | valid                         | PASS                                                                         |
|  30 | Your wallet pays for it straight away when your balance covers it.                                                                              | / #how-it-works                                                                              | D1                 | Shipped                    | valid                         | PASS                                                                         |
|  31 | You can switch this off for any stage.                                                                                                          | / #how-it-works                                                                              | D1                 | Shipped                    | valid                         | PASS                                                                         |
|  32 | Their money clears in 7 days.                                                                                                                   | / #how-it-works; / #demo frames (payments); / #demo live region (payments)                   | E1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  33 | Then they withdraw it to their bank.                                                                                                            | / #how-it-works; / #demo frames (payments); / #demo live region (payments)                   | E2                 | Shipped                    | valid                         | PASS                                                                         |
|  34 | 1 task needs £2,000 to start                                                                                                                    | / #how-it-works                                                                              | K8                 | Shipped                    | valid                         | PASS                                                                         |
|  35 | HELD SAFELY                                                                                                                                     | / #how-it-works; / #payment-protection; /features #money; +3                                 | B1                 | Shipped                    | valid                         | PASS                                                                         |
|  36 | Clearing · 7 days                                                                                                                               | / #how-it-works                                                                              | E1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  37 | after the 5% fee                                                                                                                                | / #how-it-works                                                                              | C1, C4             | Shipped                    | valid / rewritten (#303 (F))  | PASS                                                                         |
|  38 | Withdrawal started                                                                                                                              | / #how-it-works                                                                              | E2                 | Shipped                    | valid                         | PASS                                                                         |
|  39 | Example only.                                                                                                                                   | / #demo; / #pricing; / #demo frames (board); +12                                             | P9                 | Page fact                  | valid                         | PASS                                                                         |
|  40 | No real money moves.                                                                                                                            | / #demo; /features div.lp-features; / #demo frames (board); +11                              | P9                 | Page fact                  | valid                         | PASS                                                                         |
|  41 | Work board                                                                                                                                      | / #demo; /features #run-the-work; /features JSON-LD; +9                                      | K1, B3             | Shipped                    | valid / re-pointed (#303 (F)) | PASS                                                                         |
|  42 | Payment protection                                                                                                                              | / #demo; / #payment-protection; /features #money; +10                                        | B3, B1             | Shipped                    | re-pointed (#303 (F)) / valid | PASS                                                                         |
|  43 | Booking                                                                                                                                         | / #demo; /features #run-the-work; / #demo frames (board); +8                                 | J8, J10            | Shipped                    | valid                         | PASS                                                                         |
|  44 | Team pay                                                                                                                                        | / #demo; / #why-different; /features #money; +10                                             | N1, N4             | Shipped                    | re-pointed (#303 (F)) / valid | PASS                                                                         |
|  45 | Every job you post runs on a board.                                                                                                             | / #demo; /features #run-the-work; /features JSON-LD; +3                                      | K1                 | Shipped                    | valid                         | PASS                                                                         |
|  46 | Work only starts on a task once it's paid for.                                                                                                  | / #demo; / #demo frames (board); / #demo interactive board                                   | K3, B3             | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  47 | Approve a stage, and the task moves on to its next stage.                                                                                       | / #demo; / #demo frames (board); / #demo interactive board                                   | D1                 | Shipped                    | valid                         | PASS                                                                         |
|  48 | Approve, and it moves on.                                                                                                                       | / #demo; / #demo frames (board); / #demo interactive board                                   | D1                 | Shipped                    | valid                         | PASS                                                                         |
|  49 | Pick a single job, an ongoing workflow or a live session.                                                                                       | / #ways-to-work                                                                              | L4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
|  50 | One clear piece of work, delivered in milestones.                                                                                               | / #ways-to-work                                                                              | L1                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
|  51 | Each milestone is paid for as it starts.                                                                                                        | / #ways-to-work                                                                              | L1                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
|  52 | Ongoing work, task by task, across several stages.                                                                                              | / #ways-to-work                                                                              | L2                 | Shipped                    | valid                         | PASS                                                                         |
|  53 | Each task is paid for when someone picks it up.                                                                                                 | / #ways-to-work                                                                              | K7                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  54 | Book time with an expert: one session, a block, or a seat in a group.                                                                           | / #ways-to-work                                                                              | J1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  55 | Your payment is held.                                                                                                                           | / #ways-to-work                                                                              | J2                 | Shipped                    | valid                         | PASS                                                                         |
|  56 | It goes to them 24 hours after each session ends, unless you report a no-show.                                                                  | / #ways-to-work                                                                              | J2                 | Shipped                    | valid                         | PASS                                                                         |
|  57 | For a group seat, that's 24 hours after the last session.                                                                                       | / #ways-to-work                                                                              | J2                 | Shipped                    | valid                         | PASS                                                                         |
|  58 | Need just one thing done?                                                                                                                       | / #ways-to-work                                                                              | L3                 | Shipped                    | valid                         | PASS                                                                         |
|  59 | Start with a single task: one deliverable, one price.                                                                                           | / #ways-to-work                                                                              | L3                 | Shipped                    | valid                         | PASS                                                                         |
|  60 | Money held safely, stage by stage.                                                                                                              | / #payment-protection                                                                        | B1, A2             | Shipped                    | valid                         | PASS                                                                         |
|  61 | This is payment protection (escrow): when you pay for a stage, the money is held safely before any work starts.                                 | / #payment-protection                                                                        | B5                 | Shipped                    | valid                         | PASS                                                                         |
|  62 | Held before work starts                                                                                                                         | / #payment-protection                                                                        | B3                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  63 | Work only starts once the stage is paid for.                                                                                                    | / #payment-protection                                                                        | B3                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  64 | Until then, the task can't move into work.                                                                                                      | / #payment-protection                                                                        | B4                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  65 | Paid when you approve                                                                                                                           | / #payment-protection                                                                        | B2                 | Shipped                    | valid                         | PASS                                                                         |
|  66 | The team is paid when you accept their work or approve the stage.                                                                               | / #payment-protection; / #faq; / JSON-LD                                                     | B2                 | Shipped                    | valid                         | PASS                                                                         |
|  67 | A fair way out                                                                                                                                  | / #payment-protection                                                                        | F1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  68 | If work stops, end the stage with Fair Exit.                                                                                                    | / #payment-protection                                                                        | F1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  69 | The time passed and the work sent in set the least the team has earned, and you can pick more: 0%, 25%, 50%, 75% or 100%.                       | / #payment-protection; / #faq; / JSON-LD                                                     | F2                 | Shipped                    | rewritten (#594)              | PASS                                                                         |
|  70 | After the 48-hour contest window, in which the team can contest the tier, the rest comes back to you, fee-free.                                 | / #payment-protection                                                                        | F4                 | Shipped                    | rewritten (#594)              | PASS                                                                         |
|  71 | Missed sessions                                                                                                                                 | / #payment-protection                                                                        | J3                 | Shipped                    | valid                         | PASS                                                                         |
|  72 | Booked a live session that didn't happen?                                                                                                       | / #payment-protection                                                                        | J3, J5             | Shipped                    | valid                         | PASS                                                                         |
|  73 | Report a no-show, and a Projective reviewer decides.                                                                                            | / #payment-protection                                                                        | J3, J5             | Shipped                    | valid                         | PASS                                                                         |
|  74 | Checked before they take on project work                                                                                                        | / #payment-protection                                                                        | H1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  75 | Stripe checks a person's photo ID and bank details first.                                                                                       | / #payment-protection; / #faq; / JSON-LD                                                     | H1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  76 | Only then can they take paid project work, join a team or withdraw earnings.                                                                    | / #payment-protection; / #faq; / JSON-LD                                                     | H1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  77 | Clears in 7 days                                                                                                                                | / #payment-protection; / #for-freelancers; /features #money; +6                              | E1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  78 | When you approve, the team's money clears in 7 days.                                                                                            | / #payment-protection; / #faq; / JSON-LD                                                     | E1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  79 | Then they can withdraw it.                                                                                                                      | / #payment-protection                                                                        | E2                 | Shipped                    | valid                         | PASS                                                                         |
|  80 | Refunds without fees                                                                                                                            | / #payment-protection                                                                        | G1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  81 | Refunds go straight back into your Projective wallet, with no fee.                                                                              | / #payment-protection; / #faq; / JSON-LD                                                     | G1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  82 | Every penny on record                                                                                                                           | / #payment-protection                                                                        | I1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  83 | Every change to a wallet balance is written to a log that can't be edited or deleted.                                                           | / #payment-protection                                                                        | I1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  84 | Balances are checked against it every night.                                                                                                    | / #payment-protection                                                                        | I2                 | Shipped                    | valid                         | PASS                                                                         |
|  85 | Each payment goes out once, never twice.                                                                                                        | / #payment-protection                                                                        | I3                 | Shipped                    | valid                         | PASS                                                                         |
|  86 | before any work starts                                                                                                                          | / #payment-protection                                                                        | B6                 | Shipped                    | valid                         | PASS                                                                         |
|  87 | You approve                                                                                                                                     | / #payment-protection; /features #money; / #demo frames (payments); +2                       | B2                 | Shipped                    | valid                         | PASS                                                                         |
|  88 | minus the 5% fee                                                                                                                                | / #payment-protection                                                                        | C1                 | Shipped                    | valid                         | PASS                                                                         |
|  89 | Withdraw to bank                                                                                                                                | / #payment-protection; /features #money; / #demo frames (payments); +2                       | E2                 | Shipped                    | valid                         | PASS                                                                         |
|  90 | FAIR EXIT ON A £2,000 STAGE                                                                                                                     | / #payment-protection                                                                        | F5                 | Shipped                    | valid                         | PASS                                                                         |
|  91 | At 50%: the team gets £950.                                                                                                                     | / #payment-protection                                                                        | F5                 | Shipped                    | valid                         | PASS                                                                         |
|  92 | You get £1,000 back, fee-free, when the 48-hour contest window closes.                                                                          | / #payment-protection                                                                        | F5                 | Shipped                    | rewritten (#594)              | PASS                                                                         |
|  93 | Earn together.                                                                                                                                  | / #for-freelancers                                                                           | A4                 | Shipped                    | valid                         | PASS                                                                         |
|  94 | Get paid together.                                                                                                                              | / #for-freelancers                                                                           | A4                 | Shipped                    | valid                         | PASS                                                                         |
|  95 | Join a team or start one.                                                                                                                       | / #for-freelancers                                                                           | A7                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  96 | Apply for work as one unit.                                                                                                                     | / #for-freelancers                                                                           | A7                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
|  97 | A £2,000 stage is approved.                                                                                                                     | / #for-freelancers; / #demo (hidden); / #demo frames (splits); +2                            | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
|  98 | The 5% fee leaves £1,900.00.                                                                                                                    | / #for-freelancers; / #demo frames (splits); / #demo interactive splits; +1                  | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
|  99 | The team keeps 10% in its shared vault: £190.00.                                                                                                | / #for-freelancers; / #demo frames (splits); / #demo live region (splits)                    | N2                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 100 | Owner £570.11                                                                                                                                   | / #for-freelancers                                                                           | N3, N4             | Shipped                    | re-pointed (#303 (F)) / valid | PASS                                                                         |
| 101 | Designer £569.94                                                                                                                                | / #for-freelancers                                                                           | N3, N4             | Shipped                    | re-pointed (#303 (F)) / valid | PASS                                                                         |
| 102 | Developer £569.94                                                                                                                               | / #for-freelancers                                                                           | N3, N4             | Shipped                    | re-pointed (#303 (F)) / valid | PASS                                                                         |
| 103 | Team vault £190.01                                                                                                                              | / #for-freelancers                                                                           | N3, N4             | Shipped                    | re-pointed (#303 (F)) / valid | PASS                                                                         |
| 104 | Any spare penny goes to the vault.                                                                                                              | / #for-freelancers; / #demo frames (splits); / #demo live region (splits); +2                | N4                 | Shipped                    | valid                         | PASS                                                                         |
| 105 | It all adds up.                                                                                                                                 | / #for-freelancers; / #demo frames (splits); / #demo live region (splits); +2                | N4                 | Shipped                    | valid                         | PASS                                                                         |
| 106 | Pay that splits itself                                                                                                                          | / #for-freelancers                                                                           | N1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 107 | When a stage is approved, the team's payment splits automatically into each member's agreed share.                                              | / #for-freelancers                                                                           | N1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 108 | See each share first                                                                                                                            | / #for-freelancers                                                                           | N6                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 109 | Whoever manages the team's money sees each person's share before a payment lands.                                                               | / #for-freelancers                                                                           | N6                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 110 | Every penny adds up                                                                                                                             | / #for-freelancers                                                                           | N4                 | Shipped                    | valid                         | PASS                                                                         |
| 111 | Splits add up to the penny.                                                                                                                     | / #for-freelancers                                                                           | N4                 | Shipped                    | valid                         | PASS                                                                         |
| 112 | Any leftover penny stays in the team vault.                                                                                                     | / #for-freelancers                                                                           | N4                 | Shipped                    | valid                         | PASS                                                                         |
| 113 | Each member's share clears in 7 days.                                                                                                           | / #for-freelancers                                                                           | E1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 114 | Then they can withdraw it to their bank.                                                                                                        | / #for-freelancers                                                                           | E2                 | Shipped                    | valid                         | PASS                                                                         |
| 115 | Workload limits                                                                                                                                 | / #for-freelancers                                                                           | O1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 116 | The board won't let anyone claim a task that would push them past their workload limit.                                                         | / #for-freelancers                                                                           | O1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 117 | Agree who owns the work                                                                                                                         | / #for-freelancers                                                                           | P1                 | Shipped (stored and shown) | valid                         | PASS                                                                         |
| 118 | Every project states up front who owns the finished work: a full transfer, a licence, shared ownership or Projective's partner terms.           | / #for-freelancers                                                                           | P1                 | Shipped (stored and shown) | valid                         | PASS                                                                         |
| 119 | It's written into the project's rules.                                                                                                          | / #for-freelancers                                                                           | P1                 | Shipped (stored and shown) | valid                         | PASS                                                                         |
| 120 | Free to split                                                                                                                                   | / #for-freelancers                                                                           | N7                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 121 | Split evenly or set custom shares, free on every team.                                                                                          | / #for-freelancers                                                                           | N7                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 122 | Coming soon with Pro Team: a finder's fee, or paying everything into the team vault.                                                            | / #for-freelancers; / #demo interactive splits; /features dialog Try it : Team pay           | N8                 | Coming soon                | rewritten (#303 (F))          | PASS (labelled Coming soon)                                                  |
| 123 | Verified by Stripe                                                                                                                              | / #for-freelancers                                                                           | H5                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 124 | Verify with a photo ID, a quick selfie and your bank details.                                                                                   | / #for-freelancers                                                                           | H5                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 125 | Buying, selling and joining teams unlock at 18.                                                                                                 | / #for-freelancers                                                                           | Q2                 | Shipped                    | valid                         | PASS                                                                         |
| 126 | A 5% fee.                                                                                                                                       | / #pricing; / #pricing calculator                                                            | C1                 | Shipped                    | valid                         | PASS                                                                         |
| 127 | You pay the price you see.                                                                                                                      | / #pricing; / #pricing calculator                                                            | C2                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 128 | The fee comes out of the team's payment when it's paid out.                                                                                     | / #pricing; / #pricing calculator                                                            | C3                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 129 | You pay the stage price, with nothing on top.                                                                                                   | / #pricing; / #pricing calculator                                                            | C2                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 130 | There's no fee on refunds.                                                                                                                      | / #pricing; / #faq; / JSON-LD; +1                                                            | C7                 | Shipped                    | valid                         | PASS                                                                         |
| 131 | On a £2,000 stage you pay £2,000.                                                                                                               | / #pricing; / #pricing calculator                                                            | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 132 | The team receives £1,900 after the 5% fee.                                                                                                      | / #pricing; / #pricing calculator                                                            | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 133 | On a £10.50 stage, the fee is 52p and the team receives £9.98.                                                                                  | / #pricing; / #pricing calculator                                                            | C5                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 134 | Clears in 7 days, then they can withdraw it.                                                                                                    | / #pricing; / #pricing calculator                                                            | E1, E2             | Shipped                    | re-pointed (#303 (F)) / valid | PASS                                                                         |
| 135 | We round the fee down to the nearest penny.                                                                                                     | / #pricing; / #pricing calculator                                                            | C6                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 136 | Paying a team?                                                                                                                                  | / #pricing; / #pricing calculator                                                            | N9                 | Shipped                    | valid                         | PASS                                                                         |
| 137 | The team's vault share comes off, then the rest splits into each member's share.                                                                | / #pricing; / #pricing calculator                                                            | N9                 | Shipped                    | valid                         | PASS                                                                         |
| 138 | Projective uses payment protection (escrow).                                                                                                    | / #faq; / JSON-LD                                                                            | B5                 | Shipped                    | valid                         | PASS                                                                         |
| 139 | When you pay for a stage, the money is held safely.                                                                                             | / #faq; / JSON-LD                                                                            | B5                 | Shipped                    | valid                         | PASS                                                                         |
| 140 | Work can't start until it is.                                                                                                                   | / #faq; / JSON-LD                                                                            | B3                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 141 | If work stops, Fair Exit lets you end the stage fairly.                                                                                         | / #faq; / JSON-LD                                                                            | F1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 142 | Who pays the 5% fee?                                                                                                                            | / #faq; / JSON-LD                                                                            | C1, C3             | Shipped                    | valid / re-pointed (#303 (F)) | PASS                                                                         |
| 143 | The team does.                                                                                                                                  | / #faq; / JSON-LD                                                                            | C3                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 144 | A 5% fee comes out of their payment when it's paid out.                                                                                         | / #faq; / JSON-LD                                                                            | C3                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 145 | On a £2,000 stage you pay £2,000, and the team receives £1,900.                                                                                 | / #faq; / JSON-LD                                                                            | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 146 | End the stage with Fair Exit.                                                                                                                   | / #faq; / JSON-LD                                                                            | F1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 147 | The team is paid that share, minus the 5% fee.                                                                                                  | / #faq; / JSON-LD                                                                            | F3                 | Shipped                    | valid                         | PASS                                                                         |
| 148 | The rest comes back to you, with no fee, when the 48-hour contest window closes.                                                                | / #faq; / JSON-LD                                                                            | F4                 | Shipped                    | rewritten (#594)              | PASS                                                                         |
| 149 | Then they can withdraw it to their bank through Stripe.                                                                                         | / #faq; / JSON-LD                                                                            | E2                 | Shipped                    | valid                         | PASS                                                                         |
| 150 | The smallest withdrawal is £10.                                                                                                                 | / #faq; / JSON-LD                                                                            | E3                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 151 | Use the money again, or withdraw it to your bank.                                                                                               | / #faq; / JSON-LD                                                                            | G2                 | Shipped                    | valid                         | PASS                                                                         |
| 152 | Withdrawing needs a bank account set up through Stripe.                                                                                         | / #faq; / JSON-LD                                                                            | E4                 | Shipped                    | valid                         | PASS                                                                         |
| 153 | No.                                                                                                                                             | / #faq; / JSON-LD                                                                            | H2                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 154 | Clients pay by card or from their wallet, with no ID check.                                                                                     | / #faq; / JSON-LD                                                                            | H2                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 155 | People who take on project work are checked instead.                                                                                            | / #faq; / JSON-LD                                                                            | H3                 | Shipped                    | valid                         | PASS                                                                         |
| 156 | A business must be verified before it can spend from its shared business wallet.                                                                | / #faq; / JSON-LD                                                                            | H4                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 157 | A ready-made team applies for a stage of your project as one unit.                                                                              | / #faq; / JSON-LD                                                                            | A5                 | Shipped                    | valid                         | PASS                                                                         |
| 158 | They work together and get paid together.                                                                                                       | / #faq; / JSON-LD                                                                            | A4                 | Shipped                    | valid                         | PASS                                                                         |
| 159 | Every team that applies has at least two members, and everyone paid from it is verified.                                                        | / #faq; / JSON-LD                                                                            | A6                 | Shipped                    | valid                         | PASS                                                                         |
| 160 | When you approve a stage, the team's pay splits automatically into each member's agreed share.                                                  | / #faq; / JSON-LD                                                                            | N1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 161 | Report a no-show once the session has started, and within 24 hours of it ending.                                                                | / #faq; / JSON-LD                                                                            | J3                 | Shipped                    | valid                         | PASS                                                                         |
| 162 | The expert has 48 hours to reply.                                                                                                               | / #faq; / JSON-LD                                                                            | J4                 | Shipped                    | valid                         | PASS                                                                         |
| 163 | Then a Projective reviewer decides: pay the expert, refund you, or split the payment.                                                           | / #faq; / JSON-LD                                                                            | J5                 | Shipped                    | valid                         | PASS                                                                         |
| 164 | Cancel more than 24 hours before the session (for a group, before its first session) and you get a full refund.                                 | / #faq; / JSON-LD                                                                            | J6                 | Shipped                    | valid                         | PASS                                                                         |
| 165 | Cancel later and the expert keeps the payment.                                                                                                  | / #faq; / JSON-LD                                                                            | J7                 | Shipped                    | valid                         | PASS                                                                         |
| 166 | Search for the help you need.                                                                                                                   | / #get-started; /features #get-started                                                       | U1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 167 | Pay safely, one stage at a time.                                                                                                                | / #get-started; /features #get-started                                                       | A2, B1             | Shipped                    | valid                         | PASS                                                                         |
| 168 | The marketplace for collaborative talent and ready-made teams.                                                                                  | / footer.lp-footer; /features footer.lp-footer                                               | FT1                | Shipped                    | new (§5.2), checked           | PASS                                                                         |
| 169 | Safe & easy payments                                                                                                                            | / footer.lp-footer; /features footer.lp-footer                                               | FT2                | Shipped                    | new (§5.2), checked           | PASS (FT2; #303 FLAG (e))                                                    |
| 170 | Hire ready-made teams                                                                                                                           | / footer.lp-footer; /features footer.lp-footer                                               | FT3                | Shipped                    | new (§5.2), checked           | PASS                                                                         |
| 171 | New teams, new features, and the odd good idea.                                                                                                 | / footer.lp-footer; /features footer.lp-footer                                               | FT4                | Model                      | new (§5.2), checked           | PASS (FT4, Model; #303 FLAG (e))                                             |
| 172 | No spam, ever.                                                                                                                                  | / footer.lp-footer; /features footer.lp-footer                                               | FT4                | Model                      | new (§5.2), checked           | PASS (FT4, Model; #303 FLAG (e))                                             |
| 173 | We only use your email for updates.                                                                                                             | / footer.lp-footer; /features footer.lp-footer                                               | FT5                | Shipped                    | new (§5.2), checked           | PASS                                                                         |
| 174 | Every request gets a reference number.                                                                                                          | — (removed with the footer's utility bar, #352)                                              | FT6                | Shipped                    | new (§5.2), checked           | N/A (#352)                                                                   |
| 175 | Projective — Hire a ready-made team with payment protection                                                                                     | / body (hidden); / title                                                                     | A1, B1             | Shipped                    | valid                         | PASS                                                                         |
| 176 | Each stage's money is held safely before work starts.                                                                                           | / #demo (hidden); / #demo frames (payments); / #demo interactive payments                    | B6, B3             | Shipped                    | valid / re-pointed (#303 (F)) | PASS                                                                         |
| 177 | Moving a group session?                                                                                                                         | / #demo (hidden); /features #run-the-work; /features JSON-LD; +3                             | J10                | Shipped                    | valid                         | PASS                                                                         |
| 178 | The 5% fee comes off, then the team's vault share.                                                                                              | / #demo (hidden); / #demo frames (splits); / #demo interactive splits                        | C1, N9             | Shipped                    | valid                         | PASS                                                                         |
| 179 | Try “landing page”                                                                                                                              | / #hero (aria-hidden); / #hero typewriter (aria-hidden)                                      | U2                 | Page fact                  | re-pointed (#303 (F))         | PASS                                                                         |
| 180 | Search teams, services and projects                                                                                                             | / #hero [placeholder]; / #get-started [placeholder]; /features #get-started [placeholder]    | U1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 181 | Example board: work starts once a task is paid for.                                                                                             | / #hero [aria-label]                                                                         | B3                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 182 | Hire a ready-made team and pay one stage at a time. Payment protection (escrow) holds your money safely, and the team is paid when you approve. | / meta description                                                                           | A1, A2, B1, B2     | Shipped                    | valid                         | PASS                                                                         |
| 183 | Hire a ready-made team with payment protection                                                                                                  | / meta og:title                                                                              | A1, B1             | Shipped                    | valid                         | PASS                                                                         |
| 184 | Search freelancers, teams and services. Pay for each stage before it starts. The team is paid when you approve.                                 | / meta og:description                                                                        | U1, B3, B2         | Shipped                    | re-pointed (#303 (F)) / valid | PASS                                                                         |
| 185 | Five freelancers, hired one by one.                                                                                                             | / #why-different                                                                             | Z1                 | Model                      | valid                         | PASS                                                                         |
| 186 | Open-ended hourly billing.                                                                                                                      | / #why-different                                                                             | Z2                 | Model                      | valid                         | PASS                                                                         |
| 187 | Pay up front for the whole job.                                                                                                                 | / #why-different                                                                             | Z3                 | Model                      | valid                         | PASS                                                                         |
| 188 | Chase updates across email and chat.                                                                                                            | / #why-different                                                                             | Z4                 | Model                      | valid                         | PASS                                                                         |
| 189 | Work out who gets what by hand.                                                                                                                 | / #why-different                                                                             | Z5                 | Model                      | valid                         | PASS                                                                         |
| 190 | Try each feature with example data.                                                                                                             | /features div.lp-features                                                                    | P9                 | Page fact                  | valid                         | PASS                                                                         |
| 191 | Times shown in your time zone (London).                                                                                                         | /features #find-and-hire; / #demo frames (booking); / #demo interactive booking; +1          | J8                 | Shipped                    | valid                         | PASS                                                                         |
| 192 | The freelancer is in New York.                                                                                                                  | /features #find-and-hire; / #demo frames (booking); / #demo interactive booking; +1          | J8                 | Shipped                    | valid                         | PASS                                                                         |
| 193 | Search as you type                                                                                                                              | /features #find-and-hire; /features JSON-LD                                                  | U1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 194 | Search people, teams, services and projects, with suggestions as you type.                                                                      | /features #find-and-hire; /features JSON-LD                                                  | U1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 195 | Services & sessions                                                                                                                             | /features #find-and-hire; /features JSON-LD                                                  | J2                 | Shipped                    | valid                         | PASS                                                                         |
| 196 | Book a live session.                                                                                                                            | /features #find-and-hire; /features JSON-LD                                                  | J2                 | Shipped                    | valid                         | PASS                                                                         |
| 197 | Your payment is held until 24 hours after it ends.                                                                                              | /features #find-and-hire; /features JSON-LD                                                  | J2                 | Shipped                    | valid                         | PASS                                                                         |
| 198 | Coming soon: digital products with instant download.                                                                                            | /features #find-and-hire                                                                     | W2                 | Coming soon                | re-pointed (#303 (F))         | PASS (labelled Coming soon)                                                  |
| 199 | Work starts once it's paid for.                                                                                                                 | /features #run-the-work; /features JSON-LD; /features dialog Try it : Work board             | K1, B3             | Shipped                    | valid / re-pointed (#303 (F)) | PASS                                                                         |
| 200 | Timeline                                                                                                                                        | /features #run-the-work                                                                      | T1                 | Shipped                    | valid                         | PASS                                                                         |
| 201 | See every stage on a timeline.                                                                                                                  | /features #run-the-work; /features JSON-LD                                                   | T1                 | Shipped                    | valid                         | PASS                                                                         |
| 202 | Zoom out to months or in to days.                                                                                                               | /features #run-the-work; /features JSON-LD                                                   | T1                 | Shipped                    | valid                         | PASS                                                                         |
| 203 | Pick a time in your time zone.                                                                                                                  | /features #run-the-work; /features JSON-LD; / #demo frames (booking); +2                     | J8                 | Shipped                    | valid                         | PASS                                                                         |
| 204 | Attendees vote.                                                                                                                                 | /features #run-the-work; /features JSON-LD; / #demo frames (booking); +2                     | J10                | Shipped                    | valid                         | PASS                                                                         |
| 205 | See how a task, a job, ongoing work and a session each run.                                                                                     | /features #run-the-work; /features JSON-LD                                                   | L4                 | Shipped                    | rewritten (#303 (F))          | FLAG — #302 (h) open: a caption with no visualizer (L4 now carries the line) |
| 206 | Team room                                                                                                                                       | /features #run-the-work; /features JSON-LD                                                   | R1                 | Shipped                    | valid                         | PASS                                                                         |
| 207 | Chat and share files in one room.                                                                                                               | /features #run-the-work; /features JSON-LD                                                   | R1                 | Shipped                    | valid                         | PASS                                                                         |
| 208 | New messages mask contact details mid-project.                                                                                                  | /features #run-the-work; /features JSON-LD                                                   | R2                 | Shipped                    | valid                         | PASS                                                                         |
| 209 | A £5,000 project in 3 stages                                                                                                                    | /features #money; / #demo interactive payments; /features dialog Try it : Payment protection | B6                 | Shipped                    | valid                         | PASS                                                                         |
| 210 | You pay £1,500 for Stage 1.                                                                                                                     | /features #money; / #demo frames (payments); / #demo interactive payments; +2                | K4                 | Shipped                    | valid                         | PASS                                                                         |
| 211 | It's held safely, marked Funded.                                                                                                                | /features #money; / #demo frames (payments); / #demo interactive payments; +2                | K4                 | Shipped                    | valid                         | PASS                                                                         |
| 212 | Your wallet goes down by exactly £1,500, with no fee on top.                                                                                    | /features #money; / #demo frames (payments); / #demo interactive payments; +2                | C2                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 213 | Pay for each stage before it starts.                                                                                                            | /features #money; /features JSON-LD; /features dialog Try it : Payment protection            | B3, B1             | Shipped                    | re-pointed (#303 (F)) / valid | PASS                                                                         |
| 214 | The team is paid when you approve.                                                                                                              | /features #money; /features JSON-LD; / #demo frames (payments); +2                           | B2                 | Shipped                    | valid                         | PASS                                                                         |
| 215 | Watch a stage payment split into each member's agreed share, to the penny.                                                                      | /features #money; /features JSON-LD; /features dialog Try it : Team pay                      | N1, N4             | Shipped                    | re-pointed (#303 (F)) / valid | PASS                                                                         |
| 216 | Fair Exit & no-shows                                                                                                                            | /features #money; /features JSON-LD                                                          | F1, J3             | Shipped                    | re-pointed (#303 (F)) / valid | PASS                                                                         |
| 217 | If work stops, end the stage fairly.                                                                                                            | /features #money; /features JSON-LD                                                          | F1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 218 | Missed a session?                                                                                                                               | /features #money; /features JSON-LD                                                          | J3, J5             | Shipped                    | valid                         | PASS                                                                         |
| 219 | Report a no-show.                                                                                                                               | /features #money; /features JSON-LD                                                          | J3, J5             | Shipped                    | valid                         | PASS                                                                         |
| 220 | Verification                                                                                                                                    | /features #trust                                                                             | H1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 221 | Stripe checks ID and bank details before anyone takes paid project work.                                                                        | /features #trust; /features JSON-LD                                                          | H1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 222 | Files & sharing                                                                                                                                 | /features #trust; /features JSON-LD                                                          | S1, S2             | Shipped                    | re-pointed (#303 (F)) / valid | PASS                                                                         |
| 223 | Preview files and share links that expire.                                                                                                      | /features #trust; /features JSON-LD                                                          | S1, S2             | Shipped                    | re-pointed (#303 (F)) / valid | PASS                                                                         |
| 224 | Program files like .exe are refused.                                                                                                            | /features #trust; /features JSON-LD                                                          | S3                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 225 | Sell your best work                                                                                                                             | /features #coming-soon; /features JSON-LD                                                    | X1                 | Coming soon                | re-pointed (#303 (F))         | PASS (labelled Coming soon)                                                  |
| 226 | Coming soon: turn great work into a template you can sell, with a share for the client who commissioned it.                                     | /features #coming-soon; /features JSON-LD                                                    | X1                 | Coming soon                | re-pointed (#303 (F))         | PASS (labelled Coming soon)                                                  |
| 227 | Connected tools                                                                                                                                 | /features #coming-soon; /features JSON-LD                                                    | X2                 | Coming soon                | valid                         | PASS (labelled Coming soon)                                                  |
| 228 | Coming soon: link the tools your team already uses.                                                                                             | /features #coming-soon; /features JSON-LD                                                    | X2                 | Coming soon                | valid                         | PASS (labelled Coming soon)                                                  |
| 229 | Tax pot                                                                                                                                         | /features #coming-soon; /features JSON-LD                                                    | X3                 | Coming soon                | valid                         | PASS (labelled Coming soon)                                                  |
| 230 | Coming soon: set money aside for tax automatically.                                                                                             | /features #coming-soon; /features JSON-LD                                                    | X3                 | Coming soon                | valid                         | PASS (labelled Coming soon)                                                  |
| 231 | Projective features — teams, boards and payment protection                                                                                      | /features body (hidden); /features title; /features meta og:title                            | A1, K1, B1         | Shipped                    | valid                         | PASS                                                                         |
| 232 | See everything Projective does: ready-made teams, work boards, booking, team pay and payment protection for every stage.                        | /features meta description; /features meta og:description; /features JSON-LD                 | A1, K1, J8, N1, B1 | Shipped                    | valid / re-pointed (#303 (F)) | PASS                                                                         |
| 233 | “Homepage design” waits in Ready.                                                                                                               | / #demo frames (board)                                                                       | K2                 | Shipped                    | valid                         | PASS                                                                         |
| 234 | Its tag says Needs funding.                                                                                                                     | / #demo frames (board)                                                                       | K2                 | Shipped                    | valid                         | PASS                                                                         |
| 235 | The freelancer tries to start it.                                                                                                               | / #demo frames (board); / #demo live region (board)                                          | K3                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 236 | Your wallet is short, so the board says no.                                                                                                     | / #demo frames (board); / #demo live region (board)                                          | K3                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 237 | You pay for the stage.                                                                                                                          | / #demo frames (board); / #demo live region (board)                                          | K4                 | Shipped                    | valid                         | PASS                                                                         |
| 238 | The tag changes to Funded.                                                                                                                      | / #demo frames (board); / #demo live region (board)                                          | K4                 | Shipped                    | valid                         | PASS                                                                         |
| 239 | Work starts.                                                                                                                                    | / #demo frames (board); / #demo live region (board)                                          | K5                 | Shipped                    | valid                         | PASS                                                                         |
| 240 | The task moves to In Progress, then Review.                                                                                                     | / #demo frames (board); / #demo live region (board)                                          | K5                 | Shipped                    | valid                         | PASS                                                                         |
| 241 | You approve.                                                                                                                                    | / #demo frames (board); / #demo live region (board); / #demo frames (payments); +1           | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 242 | The team receives £1,900.00 after the 5% fee.                                                                                                   | / #demo frames (board); / #demo live region (board)                                          | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 243 | The task moves to its next stage, paid for from your wallet.                                                                                    | / #demo frames (board); / #demo live region (board)                                          | D1                 | Shipped                    | valid                         | PASS                                                                         |
| 244 | If your wallet is short, it waits until you pay for it.                                                                                         | / #demo frames (board); / #demo live region (board)                                          | D2                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 245 | Follow a £5,000 project in three stages.                                                                                                        | / #demo frames (payments); / #demo interactive payments                                      | B6                 | Shipped                    | valid                         | PASS                                                                         |
| 246 | When you approve, the team is paid, minus the 5% fee.                                                                                           | / #demo frames (payments); / #demo interactive payments                                      | B2, C1             | Shipped                    | valid                         | PASS                                                                         |
| 247 | The team works.                                                                                                                                 | / #demo frames (payments); / #demo live region (payments)                                    | B1                 | Shipped                    | valid                         | PASS                                                                         |
| 248 | Your money stays held.                                                                                                                          | / #demo frames (payments); / #demo live region (payments)                                    | B1                 | Shipped                    | valid                         | PASS                                                                         |
| 249 | The team receives £1,425.00 after the 5% fee.                                                                                                   | / #demo frames (payments); / #demo live region (payments)                                    | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 250 | The team · Clearing · 7 days                                                                                                                    | / #demo frames (payments); / #demo interactive payments                                      | E1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 251 | The team · Withdrawal started                                                                                                                   | / #demo frames (payments)                                                                    | E2                 | Shipped                    | valid                         | PASS                                                                         |
| 252 | Stage 2 is paid for from your wallet, so work keeps going.                                                                                      | / #demo frames (payments); / #demo live region (payments)                                    | D1                 | Shipped                    | valid                         | PASS                                                                         |
| 253 | Work stopped on Stage 2?                                                                                                                        | / #demo frames (payments); / #demo live region (payments); / #demo interactive payments; +1  | F2                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 254 | Pick 50%, 75% or 100% done.                                                                                                                     | / #demo frames (payments); / #demo live region (payments); / #demo interactive payments; +1  | F2                 | Shipped                    | rewritten (#594)              | PASS                                                                         |
| 255 | At 50%: the team gets £950.00.                                                                                                                  | / #demo frames (payments); / #demo live region (payments)                                    | F5                 | Shipped                    | valid                         | PASS                                                                         |
| 256 | You get £1,000.00 back, fee-free, when the 48-hour contest window closes.                                                                       | / #demo frames (payments); / #demo live region (payments)                                    | F5                 | Shipped                    | rewritten (#594)              | PASS                                                                         |
| 257 | CANCELLED                                                                                                                                       | / #demo frames (payments); / #demo interactive payments                                      | F6                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 258 | Team receives £950.00 · after the 48-hour contest window, then clears in 7 days                                                                 | / #demo frames (payments); / #demo interactive payments                                      | F3, F5             | Shipped                    | rewritten (#594)              | PASS                                                                         |
| 259 | Back to you £1,000.00 · when the 48-hour contest window closes, no fee                                                                          | / #demo frames (payments); / #demo interactive payments                                      | F4, F5             | Shipped                    | rewritten (#594)              | PASS                                                                         |
| 260 | Times show in your time zone.                                                                                                                   | / #demo frames (booking)                                                                     | J8                 | Shipped                    | valid                         | PASS                                                                         |
| 261 | We tell you the freelancer's too.                                                                                                               | / #demo frames (booking)                                                                     | J8                 | Shipped                    | valid                         | PASS                                                                         |
| 262 | Pick a session time from the freelancer's live availability, shown in your time zone.                                                           | / #demo frames (booking); / #demo interactive booking                                        | J8                 | Shipped                    | valid                         | PASS                                                                         |
| 263 | Offer new times, and it moves only if more than half agree.                                                                                     | / #demo frames (booking); / #demo interactive booking                                        | J10                | Shipped                    | valid                         | PASS                                                                         |
| 264 | Taken times stay on the list, greyed out.                                                                                                       | / #demo frames (booking); / #demo live region (booking)                                      | J9                 | Shipped                    | valid                         | PASS                                                                         |
| 265 | Pick 3 pm.                                                                                                                                      | / #demo frames (booking); / #demo live region (booking)                                      | J2                 | Shipped                    | valid                         | PASS                                                                         |
| 266 | The session is booked, and your payment is held.                                                                                                | / #demo frames (booking); / #demo live region (booking); / #demo interactive booking; +1     | J2                 | Shipped                    | valid                         | PASS                                                                         |
| 267 | Group session?                                                                                                                                  | / #demo frames (booking); / #demo live region (booking)                                      | J10                | Shipped                    | valid                         | PASS                                                                         |
| 268 | The host offers two new times.                                                                                                                  | / #demo frames (booking); / #demo live region (booking)                                      | J10                | Shipped                    | valid                         | PASS                                                                         |
| 269 | Three attendees vote.                                                                                                                           | / #demo frames (booking); / #demo live region (booking)                                      | J10                | Shipped                    | valid                         | PASS                                                                         |
| 270 | 0 of 3 votes · needs 2                                                                                                                          | / #demo frames (booking)                                                                     | J10                | Shipped                    | valid                         | PASS                                                                         |
| 271 | Two of three pick Thursday.                                                                                                                     | / #demo frames (booking); / #demo live region (booking)                                      | J10                | Shipped                    | valid                         | PASS                                                                         |
| 272 | More than half agree, so it moves when voting closes.                                                                                           | / #demo frames (booking); / #demo live region (booking)                                      | J10                | Shipped                    | valid                         | PASS                                                                         |
| 273 | 2 of 3 votes · needs 2                                                                                                                          | / #demo frames (booking)                                                                     | J10                | Shipped                    | valid                         | PASS                                                                         |
| 274 | Add it to Google Calendar, Outlook or any calendar app.                                                                                         | / #demo frames (booking); / #demo live region (booking); / #demo interactive booking         | J12                | Shipped                    | valid                         | PASS                                                                         |
| 275 | Moved to Thu 3:00 pm                                                                                                                            | / #demo frames (booking)                                                                     | J10                | Shipped                    | valid                         | PASS                                                                         |
| 276 | Google Calendar · Outlook Calendar · Apple Calendar · Download .ics                                                                             | / #demo frames (booking)                                                                     | J12                | Shipped                    | valid                         | PASS                                                                         |
| 277 | This team keeps 10% in its vault.                                                                                                               | / #demo frames (splits); / #demo interactive splits; /features dialog Try it : Team pay      | N2                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 278 | See a £2,000 stage payment reach a three-person team.                                                                                           | / #demo frames (splits); / #demo interactive splits                                          | C1, N1             | Shipped                    | valid / re-pointed (#303 (F)) | PASS                                                                         |
| 279 | The rest splits into each member's agreed share, to the penny.                                                                                  | / #demo frames (splits); / #demo interactive splits                                          | N1, N4             | Shipped                    | re-pointed (#303 (F)) / valid | PASS                                                                         |
| 280 | Approve a stage and the team's pay splits into each agreed share.                                                                               | / #demo frames (splits); / #demo interactive splits                                          | N1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 281 | The rest splits three ways: £570.11, £569.94 and £569.94.                                                                                       | / #demo frames (splits); / #demo live region (splits)                                        | N3                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 282 | Try custom shares: 50%, 30% and 20%.                                                                                                            | / #demo frames (splits); / #demo live region (splits)                                        | N5                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 283 | Each share clears in 7 days.                                                                                                                    | / #demo frames (splits); / #demo live region (splits)                                        | E1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 284 | Then members can withdraw it.                                                                                                                   | / #demo frames (splits); / #demo live region (splits)                                        | E2                 | Shipped                    | valid                         | PASS                                                                         |
| 285 | Team receives £950.00 · after the 48-hour contest window, then clears in 7 days.                                                                | / #demo interactive payments; / #demo interactive payments live                              | F3, F5             | Shipped                    | rewritten (#594)              | PASS                                                                         |
| 286 | Back to you £1,000.00 · when the 48-hour contest window closes, no fee.                                                                         | / #demo interactive payments; / #demo interactive payments live                              | F4, F5             | Shipped                    | rewritten (#594)              | PASS                                                                         |
| 287 | Team receives £1,900.00 · after the 48-hour contest window, then clears in 7 days                                                               | / #demo interactive payments                                                                 | F3, F5             | Shipped                    | rewritten (#594)              | PASS                                                                         |
| 288 | Back to you £0.00 · when the 48-hour contest window closes, no fee                                                                              | / #demo interactive payments                                                                 | F4, F5             | Shipped                    | rewritten (#594)              | PASS                                                                         |
| 289 | Team receives £1,900.00 · after the 48-hour contest window, then clears in 7 days.                                                              | / #demo interactive payments; / #demo interactive payments live                              | F3, F5             | Shipped                    | rewritten (#594)              | PASS                                                                         |
| 290 | Back to you £0.00 · when the 48-hour contest window closes, no fee.                                                                             | / #demo interactive payments; / #demo interactive payments live                              | F4, F5             | Shipped                    | rewritten (#594)              | PASS                                                                         |
| 291 | Team receives £1,425.00 · after the 48-hour contest window, then clears in 7 days                                                               | / #demo interactive payments                                                                 | F3, F5             | Shipped                    | rewritten (#594)              | PASS                                                                         |
| 292 | Back to you £500.00 · when the 48-hour contest window closes, no fee                                                                            | / #demo interactive payments                                                                 | F4, F5             | Shipped                    | rewritten (#594)              | PASS                                                                         |
| 293 | Team receives £1,425.00 · after the 48-hour contest window, then clears in 7 days.                                                              | / #demo interactive payments; / #demo interactive payments live                              | F3, F5             | Shipped                    | rewritten (#594)              | PASS                                                                         |
| 294 | Back to you £500.00 · when the 48-hour contest window closes, no fee.                                                                           | / #demo interactive payments; / #demo interactive payments live                              | F4, F5             | Shipped                    | rewritten (#594)              | PASS                                                                         |
| 295 | Held safely.                                                                                                                                    | / #demo interactive payments; / #demo interactive payments live                              | B1                 | Shipped                    | valid                         | PASS                                                                         |
| 296 | Paid for “Homepage design”.                                                                                                                     | / #demo interactive board; / #demo interactive board live                                    | K4                 | Shipped                    | valid                         | PASS                                                                         |
| 297 | It can start now.                                                                                                                               | / #demo interactive board; / #demo interactive board live                                    | K4                 | Shipped                    | valid                         | PASS                                                                         |
| 298 | Team paid · clears in 7 days                                                                                                                    | / #demo interactive board                                                                    | E1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 299 | The team receives £142.50 after the 5% fee.                                                                                                     | / #demo interactive board                                                                    | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 300 | Approved.                                                                                                                                       | / #demo interactive board; / #demo interactive board live                                    | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 301 | The team receives £142.50.                                                                                                                      | / #demo interactive board; / #demo interactive board live                                    | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 302 | It clears in 7 days.                                                                                                                            | / #demo interactive board; / #demo interactive board live                                    | E1                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 303 | Moved “Case study” to In Progress.                                                                                                              | / #demo interactive board; / #demo interactive board live                                    | D1                 | Shipped                    | valid                         | PASS                                                                         |
| 304 | Too late to move this.                                                                                                                          | / #demo interactive booking; / #demo interactive booking live                                | J11                | Shipped                    | valid                         | PASS                                                                         |
| 305 | It starts in under 12 hours.                                                                                                                    | / #demo interactive booking; / #demo interactive booking live                                | J11                | Shipped                    | valid                         | PASS                                                                         |
| 306 | Shares must add up to 100%.                                                                                                                     | / #demo interactive splits; /features dialog Try it : Team pay                               | N5                 | Shipped                    | re-pointed (#303 (F))         | PASS                                                                         |
| 307 | You pay £2,000.                                                                                                                                 | / #pricing calculator; / #pricing calculator live                                            | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 308 | The team receives £1,900.                                                                                                                       | / #pricing calculator; / #pricing calculator live                                            | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 309 | You pay £10.50.                                                                                                                                 | / #pricing calculator; / #pricing calculator live                                            | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 310 | The team receives £9.98.                                                                                                                        | / #pricing calculator; / #pricing calculator live                                            | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 311 | You pay 1p.                                                                                                                                     | / #pricing calculator; / #pricing calculator live                                            | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 312 | The team receives 1p.                                                                                                                           | / #pricing calculator; / #pricing calculator live                                            | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 313 | You pay £5,000.                                                                                                                                 | / #pricing calculator; / #pricing calculator live                                            | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 314 | The team receives £4,750.                                                                                                                       | / #pricing calculator; / #pricing calculator live                                            | C4                 | Shipped                    | rewritten (#303 (F))          | PASS                                                                         |
| 315 | Try “design system”                                                                                                                             | / #hero typewriter (aria-hidden)                                                             | U2                 | Page fact                  | re-pointed (#303 (F))         | PASS                                                                         |
| 316 | Try “motion design”                                                                                                                             | / #hero typewriter (aria-hidden)                                                             | U2                 | Page fact                  | re-pointed (#303 (F))         | PASS                                                                         |
| 317 | Try “mobile app”                                                                                                                                | / #hero typewriter (aria-hidden)                                                             | U2                 | Page fact                  | re-pointed (#303 (F))         | PASS                                                                         |
| 318 | Half its time has passed, so the team has earned at least 50%.                                                                                  | / #demo frames (payments); / #demo live region (payments); / #demo interactive payments; +1  | F2                 | Shipped                    | new (#594)                    | PASS                                                                         |

</details>

<details>
<summary>Every §5 and §5.2 row: where it renders and its proof (115 rows)</summary>

| Row | Status                                                                     | Rendered sentences | Proof on this tree    |
| :-- | :------------------------------------------------------------------------- | -----------------: | :-------------------- |
| A1  | Shipped                                                                    |                  8 | valid                 |
| A2  | Shipped                                                                    |                  4 | valid                 |
| A3  | Shipped                                                                    |                  2 | valid                 |
| A4  | Shipped                                                                    |                  4 | valid                 |
| A5  | Shipped                                                                    |                  1 | valid                 |
| A6  | Shipped                                                                    |                  1 | valid                 |
| A7  | Shipped                                                                    |                  2 | re-pointed (#303 (F)) |
| A8  | Shipped                                                                    |                  0 | not rendered          |
| B1  | Shipped                                                                    |                 14 | valid                 |
| B2  | Shipped                                                                    |                 10 | valid                 |
| B3  | Shipped                                                                    |                 13 | re-pointed (#303 (F)) |
| B4  | Shipped                                                                    |                  1 | re-pointed (#303 (F)) |
| B5  | Shipped                                                                    |                  3 | valid                 |
| B6  | Shipped                                                                    |                  4 | valid                 |
| B7  | Shipped                                                                    |                  1 | valid                 |
| C1  | Shipped                                                                    |                  8 | valid                 |
| C2  | Shipped                                                                    |                  3 | re-pointed (#303 (F)) |
| C3  | Shipped                                                                    |                  4 | re-pointed (#303 (F)) |
| C4  | Shipped                                                                    |                 20 | rewritten (#303 (F))  |
| C5  | Shipped                                                                    |                  1 | rewritten (#303 (F))  |
| C6  | Shipped                                                                    |                  1 | rewritten (#303 (F))  |
| C7  | Shipped                                                                    |                  1 | valid                 |
| D1  | Shipped                                                                    |                  8 | valid                 |
| D2  | Shipped                                                                    |                  1 | re-pointed (#303 (F)) |
| E1  | Shipped                                                                    |                 10 | re-pointed (#303 (F)) |
| E2  | Shipped                                                                    |                  9 | valid                 |
| E3  | Shipped                                                                    |                  1 | re-pointed (#303 (F)) |
| E4  | Shipped                                                                    |                  1 | valid                 |
| F1  | Shipped                                                                    |                  6 | re-pointed (#303 (F)) |
| F2  | Shipped                                                                    |                  4 | re-pointed (#303 (F)) |
| F3  | Shipped                                                                    |                  7 | valid                 |
| F4  | Shipped                                                                    |                  8 | valid                 |
| F5  | Shipped                                                                    |                 17 | valid                 |
| F6  | Shipped                                                                    |                  1 | re-pointed (#303 (F)) |
| G1  | Shipped                                                                    |                  2 | re-pointed (#303 (F)) |
| G2  | Shipped                                                                    |                  1 | valid                 |
| H1  | Shipped                                                                    |                  5 | re-pointed (#303 (F)) |
| H2  | Shipped                                                                    |                  2 | re-pointed (#303 (F)) |
| H3  | Shipped                                                                    |                  1 | valid                 |
| H4  | Shipped                                                                    |                  1 | re-pointed (#303 (F)) |
| H5  | Shipped                                                                    |                  2 | re-pointed (#303 (F)) |
| I1  | Shipped                                                                    |                  2 | re-pointed (#303 (F)) |
| I2  | Shipped                                                                    |                  1 | valid                 |
| I3  | Shipped                                                                    |                  1 | valid                 |
| J1  | Shipped                                                                    |                  1 | re-pointed (#303 (F)) |
| J2  | Shipped                                                                    |                  8 | valid                 |
| J3  | Shipped                                                                    |                  7 | valid                 |
| J4  | Shipped                                                                    |                  1 | valid                 |
| J5  | Shipped                                                                    |                  5 | valid                 |
| J6  | Shipped                                                                    |                  1 | valid                 |
| J7  | Shipped                                                                    |                  1 | valid                 |
| J8  | Shipped                                                                    |                 28 | valid                 |
| J9  | Shipped                                                                    |                 21 | valid                 |
| J10 | Shipped                                                                    |                 12 | valid                 |
| J11 | Shipped                                                                    |                  2 | valid                 |
| J12 | Shipped                                                                    |                  2 | valid                 |
| K1  | Shipped                                                                    |                 12 | valid                 |
| K2  | Shipped                                                                    |                  7 | valid                 |
| K3  | Shipped                                                                    |                  3 | re-pointed (#303 (F)) |
| K4  | Shipped                                                                    |                  6 | valid                 |
| K5  | Shipped                                                                    |                  2 | valid                 |
| K6  | Shipped                                                                    |                  0 | not rendered          |
| K7  | Shipped                                                                    |                  1 | re-pointed (#303 (F)) |
| K8  | Shipped                                                                    |                  3 | valid                 |
| L1  | Shipped                                                                    |                  2 | rewritten (#303 (F))  |
| L2  | Shipped                                                                    |                  1 | valid                 |
| L3  | Shipped                                                                    |                  2 | valid                 |
| L4  | Shipped                                                                    |                  2 | rewritten (#303 (F))  |
| L5  | Shipped                                                                    |                  1 | valid                 |
| M1  | Shipped                                                                    |                  2 | valid                 |
| M2  | Shipped                                                                    |                  1 | valid                 |
| N1  | Shipped                                                                    |                 10 | re-pointed (#303 (F)) |
| N2  | Shipped                                                                    |                  2 | rewritten (#303 (F))  |
| N3  | Shipped                                                                    |                  5 | re-pointed (#303 (F)) |
| N4  | Shipped                                                                    |                 12 | valid                 |
| N5  | Shipped                                                                    |                  2 | re-pointed (#303 (F)) |
| N6  | Shipped                                                                    |                  2 | re-pointed (#303 (F)) |
| N7  | Shipped                                                                    |                  2 | re-pointed (#303 (F)) |
| N8  | Coming soon                                                                |                  1 | rewritten (#303 (F))  |
| N9  | Shipped                                                                    |                  3 | valid                 |
| O1  | Shipped                                                                    |                  2 | re-pointed (#303 (F)) |
| P1  | Shipped (stored and shown)                                                 |                  3 | valid                 |
| P9  | Page fact                                                                  |                151 | valid                 |
| Q1  | Shipped                                                                    |                  0 | not rendered          |
| Q2  | Shipped                                                                    |                  1 | valid                 |
| R1  | Shipped                                                                    |                  2 | valid                 |
| R2  | Shipped                                                                    |                  1 | valid                 |
| S1  | Shipped                                                                    |                  2 | re-pointed (#303 (F)) |
| S2  | Shipped                                                                    |                  2 | valid                 |
| S3  | Shipped                                                                    |                  1 | re-pointed (#303 (F)) |
| T1  | Shipped                                                                    |                  3 | valid                 |
| U1  | Shipped                                                                    |                  9 | re-pointed (#303 (F)) |
| U2  | Page fact                                                                  |                  4 | re-pointed (#303 (F)) |
| U3  | Live metric                                                                |                  5 | valid                 |
| U4  | Live metric                                                                |                 85 | re-pointed (#303 (F)) |
| W1  | Shipped (demo) — **held** off `/features` until the demo exists (#302 (B)) |                  0 | not rendered          |
| W2  | Coming soon                                                                |                  1 | re-pointed (#303 (F)) |
| X1  | Coming soon                                                                |                  2 | re-pointed (#303 (F)) |
| X2  | Coming soon                                                                |                  2 | valid                 |
| X3  | Coming soon                                                                |                  2 | valid                 |
| Y1  | Live metric                                                                |                  0 | not rendered          |
| Y2  | Live metric                                                                |                  0 | not rendered          |
| Y3  | Live metric                                                                |                  0 | not rendered          |
| Y4  | Live metric · **Blocked on #303 (c)**                                      |                  0 | not rendered          |
| Z1  | Model                                                                      |                  2 | valid                 |
| Z2  | Model                                                                      |                  2 | valid                 |
| Z3  | Model                                                                      |                  2 | valid                 |
| Z4  | Model                                                                      |                  2 | valid                 |
| Z5  | Model                                                                      |                  2 | valid                 |
| FT1 | Shipped                                                                    |                  1 | new (§5.2), checked   |
| FT2 | Shipped                                                                    |                  1 | new (§5.2), checked   |
| FT3 | Shipped                                                                    |                  1 | new (§5.2), checked   |
| FT4 | Model                                                                      |                  2 | new (§5.2), checked   |
| FT5 | Shipped                                                                    |                  1 | new (§5.2), checked   |
| FT6 | Shipped                                                                    |                  1 | new (§5.2), checked   |

</details>
