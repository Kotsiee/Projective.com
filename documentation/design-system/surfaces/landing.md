# The landing page

The composites of `/features`, inside the off-system exemption that Part E defines. The page spec is [`flows/LANDING.md`](../../flows/LANDING.md).

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

- **`LandingShell`** (`features/landing/components/LandingShell.tsx`) is the chrome of `/features`
  (alone since `/` became the Explore Home, Decision #349), in place of GuestShell / UserShell (`ROUTING.md`, `(public)/_layout.tsx`): the solid
  `.lp-root` canvas; a skip link to `PAGE_CANVAS_MAIN_ID` (#285 (C)); the app's one guest header,
  `SiteHeader` (Part D; it replaced the landing's own `LandingHeader`, #347), with
  `products={false}` so its Explore megamenu names no Products pillar until W2 (#298 (E)) and "Open
  app" for a signed-in visitor; the `<main>`; and the unchanged `PublicFooter` rendered after
  `.lp-root`, outside it, so neither namespace's tokens reach the other (#285 (B)). `.lp-root` sets
  the package's `--chrome-pinned-h` hook to `--site-header-pinned-h`, `--lp-header-h` reads
  `--site-bar-h` and `--lp-header-inset` reads `--site-header-gap` (the floating bar's bottom edge,
  #348). The `FeatureDemoDialog` island, which `/features` always renders, carries `lp-theme.css`,
  `lp-shell.css`, `lp-faq.css` and `lp-final.css`, since a stylesheet imported by a server component
  never reaches the page. No landing surface draws a grid, spotlight or grain (Decision #349).
- **`DemoStage`** (`features/landing/components/`) is `#demo`, the demo stage (L3): the server
  renders the section header, the one h2, the always-visible stage note and the role note
  (**`DemoStageHeader`**), then the **`DemoHost`** island over **`DemoStageView`**, the stage's
  markup as a pure function of its state — a tablist of four links (`/features?demo=…#demo`, which
  the thin controller renders open with no JavaScript; `/?demo=` answers a `303` there, Decision
  #349) with a roving tab stop and manual activation, one
  `tabpanel` per tab (the closed ones `hidden`), each a straight-on window (`--lp-window`, the
  section's one elevated object) whose viewport reserves its aspect ratio (3 / 4, 4 / 3 from
  `--bp-sm`, 16 / 9 from `--bp-lg`, 2 / 1 from 1280px) around the tab's poster and crawlable
  description, then the caption and "Start again" (named by its own words, #298 (D); it keeps its
  room and shows only while a demo is live). Server-rendered, every tab is its own tab stop; the
  roving tab stop starts once `DemoHost` hydrates (#298), and below `--bp-md` the host scrolls the
  open tab into the strip's view. Each poster (`.lp-demo-poster`, one `role="img"`, `inert`) is a
  server-rendered still of its demo's opening picture drawn by the demo's own parts, handed to the
  island as JSX props (`children` for the board, `paymentsPoster` / `bookingPoster` /
  `splitsPoster`); `DemoHost` carries every demo's stylesheet so a poster is styled with no
  JavaScript. `DemoHost` opens tabs in place (`history.replaceState`, no scroll jump; same-page
  `?demo=` links included), and once the stage nears the viewport imports only the open tab's demo
  module (`components/demos/*.demo.tsx`, outside `islands/`, each its own lazy chunk) and renders it
  with the `core/demos/demo-contract.ts` props: the server's fee schedule, either reduced-motion channel read
  live, the "Start again" count and the stage's one polite live region. Every demo's frame mode and
  controls share `lp-demo.css`'s chrome (`.lp-demo-frames`, `.lp-demo-counter`, `.lp-demo-step`,
  `.lp-demo-btn`, tier 1 `.lp-demo-btn--money` only where money moves, `.lp-demo-note`). The Work
  board (**`BoardDemo`**, with **`BoardPicture`** for its poster and frames and **`BoardTicket`**
  for its faces) is the real `@projective/ui` `KanbanBoard` over the work-board model: its pointer
  drag and keyboard path where a fine pointer and `--bp-md` allow a drag, and otherwise each card's
  own "Move to…" disclosure (lanes as buttons, one lane at a time with a pager below `--bp-md`),
  lanes refusing a card exactly where the model does (`dropRefusalOf`, the product's column lock);
  one filled money control on the board (`moneyLead`, #298 (C)); under either reduced-motion
  channel, six labelled stills with Previous step / Next step. **`PaymentsDemo`** (Payment
  protection, V2; its parts **`PaymentsPicture`**: the stages on the product's funding tag, the five
  stops, the ledger, the Fair Exit results, and the server poster) is a native-range scrubber over
  `payments-model.ts`'s SQL-mirrored release and Fair Exit, "Approve and pay" its one tier 1
  control, "Try Fair Exit" a switch and the tiers native radios. **`BookingDemo`** (V4; its parts
  **`BookingPicture`**: the slot list on the product's `SlotPicker` anatomy, the booked summary, the
  group session's roster, ballot and ending, the frame stills and the poster) runs
  `booking-model.ts` over the product's scheduling rules. **`TeamPayDemo`** (V5; its parts
  **`TeamPayPicture`**: the release, the ledger rows and the poster) drives the product's `SplitBar`
  over `split-model.ts`, the mirror of `fn_team_split_plan`. Each renders its six frames under
  either reduced-motion channel; the money-moving control is tier 1 amber, everything else tier 4 or
  native. Their status text uses the stage's audited `--lp-ok-*` / `--lp-refuse-*` inks inside the
  viewport (§3.3, #298 (F)).
- **`PaymentProtection`** (`features/landing/components/`) is `#protection` on `/features` (Decision
  #349; the Money chapter's row owns `#payment-protection`), a warm band, in the editorial voice (the serif display at `--fw-medium`): the section header, the h2, the
  page body's one "payment protection (escrow)" explainer, the eight points as ONE column of
  labelled rows — a ledger, the h3 a label beside its body from `--bp-md` — and the money's five
  stops as a rail (down the page on a phone, across it between `--bp-md` and 1279px, beside the
  ledger and sticky from 1280px; its stop names in the body sans with lining figures), then the
  Fair Exit example from the `fn_fair_exit_split` mirror, and the links: "Get help with payments"
  and, only once a lawyer has reviewed the escrow terms in effect (`core/protection-terms.ts`, §9
  row 8), "Read the payment protection terms".
- **`Pricing`** (`features/landing/components/`) is `#pricing`, the second warm band:
  `PricingSection`'s serif h2 "You pay the price you see. Our fee is already in it.", the lead, the
  worked example and the same team's next two stages, both from the shared fee engine (`stageMoney`,
  `features/marketing/core/fee-schedule.ts`, truncating like SQL; Decision #764), beside the calculator
  panel — the band's one raised object, since it holds controls. **`PricingCalculator`** (the
  island) renders `PricingCalculatorView`: "Stage price" with its "£" prefix and two steppers in one
  contour, three quick picks as underlined text buttons, then You pay (Stage price · Service fee) · From
  the stage price: Projective commission · The team receives, the rows and the empty / invalid / too-low
  message in one grid cell,
  and a polite live region that speaks every state. Before hydration (and with no JavaScript) the
  controls' cell shows the default price as text in the same cell, so the controls appear without a
  shift and never render dead. Its notes end "Example only." (the figures are exact for a stage paid
  as one payment at the published rates). Without a fee schedule the panel and the examples are omitted.
- **`Faq`** (`features/landing/components/`) is `#faq`: the section header and the h2, then the
  eight questions as native `<details>` (the first open; the same text as the FAQPage JSON-LD, the
  fee question, "Who pays Projective's fees?", naming no rate when the schedule is unavailable), one
  hairline between items,
  a drawn plus that becomes a minus; "More answers in Help" follows the questions in the source and
  on the page alike. No island.
- **`FinalCta`** (`features/landing/components/`) is `#get-started`: the h2 "Find your team." and
  its subline, the shared hero `SearchBar` (Decision #358: the same bar as `/`, `/explore` and
  `/explore?q=`, holding the `/` shortcut as the page's only search), and the calls to action (**`HeroCtas`**, in `FinalCta.tsx` since the
  hero was retired), on the solid canvas — no grid (Decision #349).
- **`FeaturesPage`** (`features/landing/routes/`) is the page controller of `/features` (L5;
  `flows/LANDING.md` §2.5, §2.6, §4.12), behind the thin route `routes/(public)/features.tsx` (a
  `?tkv=` 303 first, then the §4.12 head, the fee schedule from `PublicMetricsService` and the chapter
  `?section=` names). It builds the
  island-bearing parts — each chapter's still, real components only (Find & hire the Booking demo's
  opening picture, `BookingPoster`; Run the work the Work board's real kanban held still,
  `BoardPicture`; Money the Payment protection demo's opening picture, `PaymentsPoster`; Trust and
  Coming soon none, their rows beside their head — #302 (C) retired the placeholder stills), the
  `FeatureDemoDialog`, the demo stage (`DemoStage`, on the tab `?demo=` names), `Pricing` and the
  page's only search (`-final`, which takes `/`, #282 FLAG (a)) — and hands them to
  **`FeaturesPageView`**: the WebPage + ItemList JSON-LD of the printed rows, the page head (the
  section header "Features", the one h1 "Everything Projective does" and the `[P9]` subline on the
  solid canvas), the chapter index, the deep dives that left `/` (the demo stage, `PaymentProtection`,
  `Pricing` and `Faq`, whose FAQPage joins the page's graph — Decision #349), then `FinalCta`. Nothing on the page moves while browsing
  (§2.7).
- **`FeatureIndex`** (`features/landing/components/`) is the editorial chapter index that replaced
  the work order's bento grid (#288: static content is never boxed). **`ChapterNav`** — numbered
  in-page links, one sideways row below `--bp-md` that scrolls between two chevrons while it does not
  fit (an island for that reason, Decision #791), pinned under the bar from it on the canvas's
  solid tone with one hairline; `aria-current="location"` marks the chapter `?section=` names, then
  follows the chapter the reader is in (the island's `chapterAt`) — then five
  **`FeatureChapterSection`**s (`#find-and-hire`, `#run-the-work`, `#money`, `#trust`,
  `#coming-soon`), each a landmark labelled by its display h2 (weight 500; the serif on the warm
  band for Money and Trust, their number `lp-eyebrow--editorial`) under its section-header number,
  holding plain-text rows on one hairline each: **`FeatureRow`** — the h3, the §4.12 line word for
  word, any small print, then "Try it" (tier 4 outlined; named by its visible words, then the title
  visually hidden, "Try it: {title}", #302 (A)) only where L3 built the demo (Work board, Payment
  protection, Booking, Team pay) and "Learn more" (a text link, "Learn more: {title}") only where
  the help centre has the article; **`ComingSoonRow`** — static and muted, its "Coming soon:" lead in
  the stronger ink, no control. From `--bp-lg` a chapter's still (**`ChapterStill`**: the demo
  stage's own window and viewport around a real-component still, `role="img"`, `inert`) holds the
  right column beside the rows. Every control under the pinned chrome keeps a `scroll-margin` that
  clears it when focus scrolls the page (WCAG 2.4.11). The catalogue — chapters, rows, demos, help
  slugs, V10 and V11 held — is `core/features-catalogue.ts`.
- **`FeatureDemoDialog`** (`features/landing/islands/`) is `/features`' "Try it" and the page's
  stylesheet carrier (`lp-features.css`, `lp-feature-dialog.css` and every demo sheet). Each "Try
  it" is server-rendered as a link to the landing's demo stage on its demo (`/?demo=…#demo`), so it
  works with no JavaScript; hydrated, the island makes it a button that opens the app's `Dialog`
  (#171: portal, scrim, focus trap, Escape, focus back to the trigger; marked `lp-portal`) — the
  feature's name and line, the stage note `[P9]` (the intro, which alone describes the dialog), the
  demo in the stage's product viewport with its window flattened (the panel is the one elevated
  surface), "Start again" and "Learn more"; a bottom sheet sized to the demo below `--bp-md` (#302
  (D)), a centred panel from it — and imports only the pressed row's demo module, on the press, with
  the `DemoProps` contract, through the loader it shares with `DemoHost`, falling back to the link's
  address should the chunk fail. It also lands once on the chapter `?section=` names, focusing its
  h2, and keeps the chapter navigation's marker on the chapter the reader is in.
- **`LazyChatHost`** (`features/landing/islands/`) is the landing paths' stand-in for the global
  `ChatPopoutHost` for a signed-in visitor (#286 (A)): it renders and loads nothing until the tab has
  a floating chat open, then imports the real host once and renders it with the same `path`.
- **The old marketing landing is retired.** `features/marketing/components/` `LandingPage`, `Hero`,
  `HowItWorks`, `Testimonials`, `OpenProjectsGrid`, `ProductsMasonry`, `SectionHeading` and the
  landing-only `ProfileCard` / `ProjectCard` / `ServiceCard` / `ProductCard` (the Explore cards of
  the same names are separate files and stay), the `HeroParticles`, `MagneticField`,
  `ProfilesCarousel` and `ServicesCarousel` islands, and `styles/landing.css` are deleted;
  `core/landing-data.ts` keeps only the search-scope vocabulary, and the old landing's head copy and
  graph (`seo.ts` `LANDING_META`, `landingJsonLd`), its `freelancerFloor` price string and the
  `data-magnetic` hooks it read are gone. `SiteHeader`, `PublicFooter`, `SearchBar` (Explore Home's
  hero search), `NewsletterForm`, `RecentlyViewed`, `SchemaInjector` (now always given its graph by
  `JsonLd`) and the carousel helpers stay.
