# Copy deck

Every sentence the page prints. `features-catalogue.test.ts` reads the §4.12 table. §4.1, §4.2, §4.3, §4.5, §4.7 and §4.8 belong to sections retired by Decision #349.

Part of [`LANDING.md`](../LANDING.md). Section numbers never change, so cite `LANDING.md §<n>`.

## 4. Copy deck

Rules (#283): reading age 12–14; one idea per sentence; no unexplained acronyms; verbs over nouns;
every demo caption under 15 words. `[A1]` tags point at §5; a sentence without a tag is a label, a
CTA or the page describing its own controls (verified by L2/L3 tests, not the claims table).

**Placeholders.** Every rate, bound and cap is formatted from the live schedule (`PublicMetrics.fees`,
Decision #764), never hard-coded: `{serviceRule}` "3.5% of the stage's price, up to £50 a stage",
`{commissionRule}` "12% on the first £1,000 you pay them, 10% from there to £4,000 and 8% above that"
(`feeWords`, `features/marketing/core/fee-schedule.ts`). Every amount is a computed placeholder, never a
literal, from `stageMoney` over the fee engine (`@projective/types/finance/fee`, which truncates like
SQL): `{pays(minor)}` the price with the service fee in it, `{service(minor)}` that service fee,
`{commission(minor)}` and `{net(minor)}` for a first stage with that team; `{fairExit(minor,
tier).payout}` / `.refund` / `.serviceBack` from the `fn_fair_exit_split` mirror; `{vault}` and
`{shares}` from the `fn_team_split_plan` mirror. The clearing days and the smallest withdrawal are
`features/marketing/core/payout-terms.ts`'s, pinned to the seeds by its test. The literal figures live
only in §5's arithmetic (C4, F5, N2–N5). If the schedule is unavailable, drop each rate and figure: who
pays what stands in words, V1 frame 5, V2 frame 3 and their live regions fall back to "The team is
paid", and the calculator, the worked examples, the Fair Exit figures and V5's amounts hide. Live metrics:
`{totalValueProtected}`, `{stagesDelivered}`, `{medianFundingToApprovalHours}`, `{asOf}`. Money is
GBP, en-GB, pinned with `displayCurrency="GBP"` and `table={null}` (`MoneyView`).

**Banned in page copy:** squad, micro-agency, TVL, CREATE, KYC/KYB, IP, "release", "only paid when
you approve", "until you approve", "virus-checked", "instant payout", "next card", "No bidding".
**"Escrow"** appears only in the §4.6 explainer line, the FAQ, the meta description and the FAQPage
JSON-LD.

### 4.0 Shell, header, meta

| Slot | Guest | Signed in |
| :-- | :-- | :-- |
| Logo | "Projective", link `/`, `aria-label` "Projective home" | same |
| Nav (`aria-label` "Main") | "How it works" `/#how-it-works` · "Explore" `/explore` · "Pricing" `/pricing` · "Features" `/features`. "How it works" is live since L4 (its anchor exists; `core/header.ts` `LANDING_NAV_LINKS`), "Pricing" leads to the plans page since SBP S7 (it was the `/features#pricing` anchor from #349 until `/pricing` was built), "Features" since L5, carrying `aria-current="page"` on `/features` in the bar and the sheet (`isCurrentNavLink`); "Explore" joins the bar from `--bp-lg`, the menu sheet lists every link | same |
| Actions | ThemeToggle (existing label) · "Sign in" `/login` · "Get started" `/join` | ThemeToggle · **"Open app"** `/home` |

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
  `core/faq.ts`'s strings, the very ones the FAQ prints (with the fee schedule or without it), and no SoftwareApplication
  node is emitted.

### 4.1 Hero (`id="hero"`)

**Eyebrow (optional):** Ready-made teams · Payment protection `[A1]` `[B1]` — not set: the h1
already says "ready-made team", and a reader would hear it twice (§2.8).

**Headline options**

| # | h1 | Subline | Note |
| :-- | :-- | :-- | :-- |
| **1 — RECOMMENDED** | **Hire a ready-made team. Pay one stage at a time.** `[A1]` `[A2]` | **Search for a team that's already formed. Work starts only once it's paid for. They're paid when you approve.** `[A3]` `[B3]` `[B2]` | Names both differentiators, keeps "team" in the h1 and leads into the search bar; "held safely" never sits directly before "paid when you approve" here (#281 flag f) |
| 2 | One team for each stage. `[A8]` | Hire a ready-made team that applies, works and gets paid together. Work starts only once it's paid for. `[A4]` `[B3]` | Strong on teams, silent on safety in the h1 |
| 3 | Find your team. Keep your money safe. `[B1]` | Search freelancers, teams and services. Each stage's money is held safely. The team is paid when you approve. `[U1]` `[B1]` `[B2]` | Strong on search, weaker on what makes it different |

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

| Label | Guest | Signed-in client | Signed-in freelancer | Restricted (13–17) |
| :-- | :-- | :-- | :-- | :-- |
| **Hire a team** | `explorePath('teams')` | same | same | same |
| **Offer your skills** | `/join?intent=freelancer` | `/become-partner` | becomes **Find work** → `explorePath('projects')` | hidden |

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

| Row | The old way | With Projective |
| :-- | :-- | :-- |
| Who you hire | Five freelancers, hired one by one. `[Z1]` | One ready-made team. They apply, work and get paid together. `[A4]` |
| How it's priced | Open-ended hourly billing. `[Z2]` | A fixed price per stage, agreed before work starts. `[B7]` |
| When money moves | Pay up front for the whole job. `[Z3]` | Pay one stage at a time. The team is paid when you approve it. `[A2]` `[B2]` |
| Keeping track | Chase updates across email and chat. `[Z4]` | See every task on one board, from New to Completed. `[K1]` |
| Team pay | Work out who gets what by hand. `[Z5]` | Team pay splits automatically into each agreed share. `[N1]` |

### 4.3 How it works (`id="how-it-works"` — keep this exact id)

- h2: **How it works** · subline: From search to payday in six steps.

1. **Find your team.** Search for a ready-made team, or post your own project. `[A3]` `[L5]`
2. **Pay for the first stage.** Your money is held safely. Work only starts once it's paid for.
   `[B1]` `[B3]`
3. **The team gets to work.** Each task moves across its stage's board, from Ready to Review. `[K1]`
4. **Review the work.** Not quite right? Ask for changes. `[M1]` If the free rounds run out, extra
   rounds can be paid for where the terms offer them. `[M2]`
5. **Approve and pay.** The team is paid, minus Projective's commission. `[B2]` `[C1]` Does the task
   have a next stage? Your wallet pays for it straight away when your balance covers it. You can
   switch this off for any stage. `[D1]`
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
  the open tab into view (a `?demo=` deep link included) between two chevrons, "Scroll tabs backward" /
  "Scroll tabs forward" (Decision #791; before it, a trailing fade).
- Tabs: **Work board** · **Payment protection** · **Booking** · **Team pay**

**Work board (`board`)**

- Caption (12 words): Work only starts once it's paid for. Approve, and it moves on. `[B3]` `[D1]`
- SSR description: Every job you post runs on a board, and the prices on it include our service fee.
  Work only starts on a task once it's paid for. Approve a stage, and the task moves on to its next
  stage. `[K1]` `[C2]` `[K3]` `[D1]`
- Poster alt: "Example work board with five columns."
- Frames (fixture "Homepage design", a £2,000 stage):
  1. “Homepage design” waits in Ready. Its tag says Needs funding. `[K2]` (#288 (G): the board shows
     the product's tag, `fundingTagState`, from the start)
  2. The freelancer tries to start it. Your wallet is short, so the board says no. `[K3]`
  3. You pay for the stage. The tag changes to Funded. `[K4]` — second line: You paid
     {pays(200000)}, with a {service(200000)} service fee in it. `[C2]`
  4. Work starts. The task moves to In Progress, then Review. `[K5]`
  5. You approve. The team receives {net(200000)} after a {commission(200000)} commission. `[C4]` —
     without the schedule: "You approve. The team is paid."
  6. The task moves to its next stage, paid for from your wallet. `[D1]` — second line: If your
     wallet is short, it waits until you pay for it. `[D2]`
- Microcopy: drag hint "Drag a card to try starting it." · keyboard help "To move a card: Space to
  pick up, arrow keys to move, Enter to drop, Escape to cancel." · refusal **"Needs funding. Pay for
  this stage before work starts."** `[K3]` · client drops an unclaimed card: "A freelancer starts
  this task by claiming it." `[K6]` · the client's payment "Paid and held safely" `[K4]` with "You paid
  {pays}, with a {service} service fee in it." · approve button **Approve and pay** · paid moment "Team
  paid · clears in 7 days" `[E1]` with "The team receives {net} after a {commission} commission." `[C4]`
  · "Move to…" (only where a card cannot be dragged: a disclosure whose
  lanes are buttons, named "Move to… “{card}”").
- Control rules (#298 (C)): one filled control on the board — the followed task's money action (Pay
  for this stage, later Approve and pay) is tier 1 amber, any other card's tier 4 outlined until it
  is next. The freelancer who claims "Homepage design" is the fixture's Noor, so the card carries an
  assignee in every work lane. A card's accessible name is its title, stage, tag and price; after
  Pay, focus stays on the paid card; a frame's announcement includes its second line.
- Live region: "Moved “{card}” to {lane}." · "Can't start “{card}” yet. It needs funding first." ·
  "Paid for “{card}”. You paid {pays}, with a {service} service fee in it. It can start now." ·
  "Approved. The team receives {net(200000)}. It clears in 7 days." (without the schedule: "Paid for
  “{card}”. It can start now." · "Approved. The team is paid. It clears in 7 days.")

**Payment protection (`payments`)**

- Caption (12 words): Your money is held safely. The team is paid when you approve. `[B1]` `[B2]`
- SSR description: Follow a project in three stages. Each stage's money is held safely before work
  starts. When you approve, the team is paid, minus Projective's commission. `[B6]` `[B3]` `[B2]`
  `[C1]`
- Fixture: wallet £6,000; stages priced £1,500 / £2,000 / £1,500, by a team new to this client. The
  heading reads "A {total the client pays} project in 3 stages" (£5,150) · "{its service fees} of it is
  our service fee." (£150) `[C2]`. Stepper: Held safely → You approve → Team paid → Clears in 7 days →
  Withdraw to bank.
- Frames:
  1. You pay {pays(150000)} for Stage 1. It's held safely, marked Funded. `[K4]` — second line: That's
     £1,500 for the work and a {service(150000)} service fee. Nothing else comes off your wallet. `[C2]`
  2. The team works. Your money stays held. `[B1]`
  3. You approve. The team receives {net(150000)} after a {commission(150000)} commission. `[C4]` —
     without the schedule: "You approve. The team is paid."
  4. Their money clears in 7 days. Then they withdraw it to their bank. `[E1]` `[E2]`
  5. Stage 2 is paid for from your wallet, so work keeps going. `[D1]`
  6. Work stopped on Stage 2? Half its time has passed, so the team has earned at least 50%. Pick
     50%, 75% or 100% done. `[F2]` — second line: At 50%: the team gets
     {fairExit(200000, 50).payout}. You get back {fairExit(200000, 50).refund}, {its serviceBack} of it
     service fee, when the 48-hour contest window closes. `[F5]` `[F4]` (Stage 1 was paid first, so the
     commission here starts at £1,500 in the brackets)
- Fair Exit controls: toggle "Try Fair Exit"; radio label "How much of the stage was done?"; the
  radios offer only the tiers at or above Stage 2's floor (50%, 75%, 100%); results "Team receives
  {x} · after the 48-hour contest window, then clears in 7 days" / "Back to you {y}, {z} of it service
  fee · when the 48-hour contest window closes" `[F3]` `[F4]`; the stage then reads "Cancelled" `[F6]`.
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
- SSR description: See a £2,000 stage payment reach a three-person team. Projective's commission comes
  off, then the team's vault share. The rest splits into each member's agreed share, to the penny.
  `[C1]` `[N1]` `[N4]`
- Fixture: Owner, Designer, Developer; vault 10% (a fixed fixture value, never a control).
- Frames:
  1. A £2,000 stage is approved. Projective's {commission(200000)} commission leaves {net(200000)}. `[C4]`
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

| Tile | Body | Link label → target |
| :-- | :-- | :-- |
| **A single job** | One clear piece of work, delivered in milestones. Each milestone is paid for as it starts. `[L1]` | "Post a single job" → `/projects?create=1` (the Quick-Init modal; a guest signs in and returns via `redirectTo`) |
| **An ongoing workflow** | Ongoing work, task by task, across several stages. Each task is paid for when someone picks it up. `[L2]` `[K7]` | "Browse ongoing work" → `/explore?category=services&model=Pipeline` |
| **A live session** | Book time with an expert: one session, a block, or a seat in a group. `[J1]` Your payment is held. It goes to them 24 hours after each session ends, unless you report a no-show. For a group seat, that's 24 hours after the last session. `[J2]` | "Browse live sessions" → `/explore?category=services&model=Session&model=Group+Session` |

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

| h3 | Body |
| :-- | :-- |
| Held before work starts | Work only starts once the stage is paid for. `[B3]` Until then, the task can't move into work. `[B4]` |
| Paid when you approve | The team is paid when you accept their work or approve the stage. `[B2]` |
| A fair way out | If work stops, end the stage with Fair Exit. `[F1]` The time passed and the work sent in set the least the team has earned, and you can pick more: 0%, 25%, 50%, 75% or 100%. `[F2]` After the 48-hour contest window, in which the team can contest the tier, the rest comes back to you with its part of the service fee. `[F4]` |
| Missed sessions | Booked a live session that didn't happen? Report a no-show, and a Projective reviewer decides. `[J3]` `[J5]` |
| Checked before they take on project work | Stripe checks a person's photo ID and bank details first. Only then can they take paid project work, join a team or withdraw earnings. `[H1]` |
| Clears in 7 days | When you approve, the team's money clears in 7 days, or sooner for a team with a higher Standing: 5 days at Trusted, 4 at Expert and 3 at Elite. Then they can withdraw it. `[E1]` `[E2]` |
| Refunds without fees | Refunds go straight back into your Projective wallet, and your service fee comes back with them. `[G1]` |
| Every penny on record `[I1]` | Every change to a wallet balance is written to a log that can't be edited or deleted. `[I1]` Balances are checked against it every night. `[I2]` Each payment goes out once, never twice. `[I3]` |

- Links: "Read the payment protection terms" → `/legal/escrow-terms`, rendered only once a lawyer
  has reviewed the escrow terms in effect (`reviewedAt` set; `core/protection-terms.ts`) — §9 row
  8's gate, the stricter of the two, until the owner rules (#301 (B)) · "Get help with payments" →
  `/help`.
- The points are one column of labelled rows (a ledger: the h3 a label beside its body from
  `--bp-md`), beside the rail from 1280px — never the grid For freelancers and teams uses (#301
  (D)).
- Figure (as built, L4; the payment protection demo's own words, `core/demos/payments-model.ts`):
  the caption "Where the money is", then the five stops — **Held safely** · before any work starts
  `[B6]` → **You approve** `[B2]` → **Team paid** · minus Projective's commission `[C1]` → **Clears in
  7 days** `[E1]` → **Withdraw to bank** `[E2]` — then "Fair Exit on a £2,000 stage you paid
  {pays(200000)} for" · "At 50%: the team gets {payout} after a {commission} commission. You get back
  {refund}, {serviceBack} of it service fee, when the 48-hour contest window closes." `[F5]` `[F4]`
  (`fairExitSplit`, mirroring `fn_fair_exit_split`). Without the schedule the commission clause and the
  Fair Exit line drop.

### 4.7 The numbers so far (`id="numbers"`)

- h2: **The numbers so far** · subline: Counted from real payments on Projective, as of {asOf}.
  `[Y4]`

| Tile | Figure | Label |
| :-- | :-- | :-- |
| 1 | {totalValueProtected} | **Money protected so far** (P4's currency with its code; never converted, no "approx.": a total P4 converted across currencies, `totalValueProtected.converted`, hides the tile — #301 (A)) `[Y1]` |
| 2 | {stagesDelivered} | **Stages delivered** (footnote follows P4's definition) `[Y2]` |
| 3 | {medianFundingToApprovalHours} hours | Half of approved stages were approved within this time of being paid for. `[Y3]` |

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

| h3 | Body |
| :-- | :-- |
| Pay that splits itself | When a stage is approved, the team's payment splits automatically into each member's agreed share. `[N1]` |
| See each share first | Whoever manages the team's money sees each person's share before a payment lands. `[N6]` |
| Every penny adds up | Splits add up to the penny. Any leftover penny stays in the team vault. `[N4]` |
| Clears in 7 days | Each member's share clears in 7 days. Then they can withdraw it to their bank. `[E1]` `[E2]` |
| Overdue work first | Someone with overdue work on a stage sends it before they claim another task there. `[O1]` |
| Agree who owns the work | Every project states up front who owns the finished work: a full transfer, a licence, shared ownership or Projective's partner terms. It's written into the project's rules. `[P1]` |
| Free to split | Split evenly or set custom shares, free on every team. `[N7]` Coming soon with Pro Team: a finder's fee, or paying everything into the team vault. `[N8]` |
| Verified by Stripe | Verify with a photo ID, a quick selfie and your bank details. `[H5]` |

- Small print: Buying, selling and joining teams unlock at 18. `[Q2]`
- CTAs: **Offer your skills** (§4.1 mapping) · **Find open projects** → `explorePath('projects')`
- Figure (beside the head from `--bp-lg`; the section leads with it, #301 (D)): a still of V5 —
  "Example · a £2,000 stage", V5 frame 1 ("A £2,000 stage is approved. Projective's
  {commission(200000)} commission leaves {net(200000)}.") and frame 2 ("The team keeps 10% in its shared vault: {vault}."), the bar drawn
  from the amounts, the rows to the penny — amounts only, so nothing prints shares on two bases —
  and frame 4 ("Any spare penny goes to the vault. It all adds up."). `[C4]` `[N2]` `[N3]` `[N4]`

### 4.9 Pricing (`id="pricing"`)

- h2: **You pay the price you see. Our fee is already in it.** `[C2]` `[C1]` ("flat" never appears, #281
  flag j)
- Body: Every price we show you includes our service fee: {serviceRule}. `[C2]` The team pays a
  commission out of their payment: {commissionRule}. `[C3]` A refund gives you the service fee back too.
  `[C7]`
- Worked example (SSR, visible without JS): **On a £2,000 stage you pay {pays(200000)}, with a
  {service(200000)} service fee in it. A team new to you receives {net(200000)} after a
  {commission(200000)} commission.** `[C4]`
- The brackets at work: Pay the same team for two more £2,000 stages and their commission is {the
  second's}, then {the third's}. `[C5]`
- Link: **Compare plans** → `/pricing` (the plans live there, so this section names no plan price).
- Calculator (`PricingCalculator.island`): input **Stage price**, prefix "£", hint "Type what one
  stage costs.", default 2000. Rows **You pay** {pays}, with **Stage price** {price} and **Service fee
  (3.5%, up to £50)** {service} under it · "From the stage price:" **Projective commission**
  {commission} · **The team receives** {net}. Notes: "This is your first stage with the team. The
  commission falls as you pay them for more." `[C4]` · "The commission is at least £1. We round both
  fees down to the nearest penny." `[C6]` · "Clears in 7 days, or sooner for a team with a higher
  Standing when you press Approve. Then they can withdraw it." `[E1]` · "Paying a team? The team's vault
  share comes off, then the rest splits into each member's share." `[N9]` · "Example only." `[P9]` (the
  figures are exact for the first stage this client pays this team for, taken as ONE payment; SQL works
  both fees out once per ticket's escrow, so a stage split across tickets, earlier work together or a
  negotiated rate can differ — #301 (E)).
  With no JavaScript the controls' cell reads "Stage price £2,000" as text, and the controls take
  the same cell on hydration (no dead control, no shift). Empty "Type a stage price to see who gets
  what." (also spoken by the live region, and the field is described by it) · invalid "Use numbers
  only, like 2000 or 2000.50." · under the smallest stage price "Stages start at £5." · live region "You
  pay {pays}, with a {service} service fee in it. The team receives {net}."
- As built (L4, #301 FLAG (k)): the band's section header **Pricing**; the quick picks follow a
  **Try:** label — £500 · £2,000 · £5,000, underlined text buttons; the steppers are named "Take
  £100 off the stage price" / "Add £100 to the stage price"; a price above £10,000,000 reads as the
  invalid message (there is no separate one). Without the schedule the panel and both examples are
  omitted.
- **Must not show:** a client total without the service fee in it, the commission on the client's side of
  the sums, card fees or a processing line, a fee on refunds, instant payout, the word "flat".

### 4.10 Common questions (`id="faq"`, `<details>`; FAQPage JSON-LD uses the same text)

1. **Is my money safe? (How escrow works)** — Projective uses payment protection (escrow). When you
   pay for a stage, the money is held safely. Work can't start until it is. The team is paid when
   you accept their work or approve the stage. If work stops, Fair Exit lets you end the stage
   fairly. `[B5]` `[B3]` `[B2]` `[F1]`
2. **Who pays Projective's fees?** — Both sides pay one. Your service fee is {serviceRule}, and it's
   already in every price you see. The team pays a commission out of their payment: {commissionRule}. On
   a £2,000 stage you pay {pays(200000)}, and a team new to you receives {net(200000)}. If a stage is
   refunded, your service fee comes back too. `[C2]` `[C3]` `[C4]` `[C7]`
3. **What if the work stops halfway?** — End the stage with Fair Exit. The time passed and the work
   sent in set the least the team has earned, and you can pick more: 0%, 25%, 50%, 75% or 100%. The
   team is paid that share, minus Projective's commission. The rest comes back to you, with its part of
   the service fee, when the 48-hour contest window closes. `[F1]` `[F2]` `[F3]` `[F4]`
4. **When does the team get paid?** — When you approve, the team's money clears in 7 days. It's sooner
   for a team with a higher Standing: 5 days at Trusted, 4 at Expert and 3 at Elite. Then they can
   withdraw it to their bank through Stripe. There's no withdrawal fee, and the smallest withdrawal is
   £50. `[E1]` `[E2]` `[E3]`
5. **Where do refunds go?** — Refunds go straight back into your Projective wallet, and your service fee
   comes back with them. Use the money again, or withdraw it to your bank. Withdrawing needs a bank
   account set up through Stripe. The smallest withdrawal is £50, unless you're closing your account.
   `[G1]` `[G2]` `[E4]` `[E3]`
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
- With the schedule unavailable (§4): question 2 keeps its words and drops every rate and the example:
  "Both sides pay one. Your service fee is already in every price you see. The team pays a commission out
  of their payment. If a stage is refunded, your service fee comes back too."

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

| Chapter | Tile | One-line description |
| :-- | :-- | :-- |
| Find & hire | V8 Search as you type | Search people, teams, services and projects, with suggestions as you type. `[U1]` |
| | V11 Team builder | **HELD** — not on the page until its demo exists (#302 (B)); it returns with "Sketch the team you need, then find teams like it." `[W1]` |
| | V13 Services & sessions | Book a live session. Your payment is held until 24 hours after it ends. `[J2]` Small print: Coming soon: digital products with instant download. `[W2]` |
| Run the work | V1 Work board | Every job you post runs on a board. Work starts once it's paid for. `[K1]` `[B3]` |
| | V3 Timeline | See every stage on a timeline. Zoom out to months or in to days. `[T1]` |
| | V4 Booking | Pick a time in your time zone. Moving a group session? Attendees vote. `[J8]` `[J10]` |
| | V9 Ways to work | See how a task, a job, ongoing work and a session each run. `[L4]` |
| | V6 Team room | Chat and share files in one room. `[R1]` New messages mask contact details mid-project. `[R2]` |
| Money | V2 Payment protection | Pay for each stage before it starts. The team is paid when you approve. `[B3]` `[B2]` |
| | V5 Team pay | Watch a stage payment split into each member's agreed share, to the penny. `[N1]` `[N4]` |
| | V10 Your currency | **HELD** — not on the page (#281; §5.1) |
| | V12 Fair Exit & no-shows | If work stops, end the stage fairly. `[F1]` Missed a session? Report a no-show. `[J3]` |
| Trust | V16 Verification | Stripe checks ID and bank details before anyone takes paid project work. `[H1]` |
| | V7 Files & sharing | Preview files and share links that expire. `[S1]` `[S2]` Program files like .exe are refused. `[S3]` |
| Coming soon (static) | V14 Sell your best work | Coming soon: turn great work into a template you can sell, with a share for the client who commissioned it. `[X1]` (never "Blueprint") |
| | V15 Connected tools | Coming soon: link the tools your team already uses. `[X2]` (no brand names) |
| | Tax pot | Coming soon: set money aside for tax automatically. `[X3]` |

Every live tile's one-line description is under 15 words (the work order's §2.6: "every visualizer's
caption is under 15 words"; V13's Coming soon line is small print, not the caption); the static
Coming soon tiles have no visualizer. "Every job you post runs on a board" on V1 is held to `[K1]`'s
proof: every client-created archetype, a Task included, has the board (a Task drops only Timeline
and Calendar, `features/projects/core/task-project.ts:38`). A session engagement is a project too
(`project_format` `session`) but has no board (`features/projects/core/session-model.ts:54`), so the
line never says "every project".
