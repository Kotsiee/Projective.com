# Layout notes

How `/features` is composed, and at most how much of it may move at once. The frames of the retired `/` landing page are gone (Decision #349); the numbered notes that still describe a section on `/features` are kept under their old numbers, because the code cites them.

Part of [`LANDING.md`](../LANDING.md). Section numbers never change, so cite `LANDING.md §<n>`.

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

### 2.1 Notes at 375, for the sections `/features` still has

10. **Demo stage** (`#demo`) — the SSR panel holds a descriptive paragraph and a poster per demo
    (crawlable). DemoHost hydrates when the stage scrolls into view; only the active demo's chunk
    loads (≤ 35 KB gzip).
11. **Tablist** — "Work board · Payment protection · Booking · Team pay"; one sideways-scrolling row
    between two chevrons while it overflows (Decision #791), the active tab scrolled into view by the host (with no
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

- **Reduced motion** — every demo becomes a labelled frame sequence with Previous/Next; the board
  mock is its poster; the typewriter shows the static placeholder; the background is the still grid
  and grain (the spotlight at rest in its corner, no lit grid); nothing reveals on scroll.

### 2.2 Notes at 768

11. **Tabs** fit on one row from `--bp-md`; "See everything" moves under the viewport,
    right-aligned.
12. **Viewport** 4/3; the real kanban scrolls sideways inside it (five lanes, ~3.5 visible, fade).
    Drag for `pointer: fine`; the demo's "Move to…" menu only where a card cannot be dragged (`[..]`
    on a coarse pointer). One fill on the board: Pay, while the followed task waits for it; Case
    study's Approve is outlined until it is next (#298 (C)).

15. **The eight points** sit in two columns. **As built (L4):** one ledger column instead, the h3 a
    label beside its body from `--bp-md` (#301 (D)); the two-column grid is For freelancers and
    teams' shape, not this one's.
16. **Diagram** runs horizontally. **As built (L4):** the rail of stops runs across the page from
    `--bp-md` to 1279px, under the ledger.

21. **Calculator** — input and quick picks left, results right; the quick picks wrap under the
    input. **As built (L4):** the copy and the panel stack until `--bp-lg`; the panel splits into
    controls and rows once it is 36rem wide (its own container), as it is here.
22. **Final CTA** — inline picker, static placeholder, no `/` hint (only the hero instance takes the
    shortcut, #282). **As built (L4):** the two calls to action sit on one centred row from
    `--bp-md`.

### 2.3 Notes at 1280, and the demo tabs

11. **Tabs** left, "See everything Projective does" right on the same row; a `?demo=` deep link
    opens the right tab in the server render.
12. **Viewport** 16/9 at the container width; all five lanes visible; drag is the main input; the
    refusal toast sits inside the viewport, never over the page.

15. **Text** capped at `--lp-measure`; the diagram column is a static SVG. **As built (L4):** the
    head and the ledger on the left, the rail of stops (real text, §2.1 note 17) beside them, sticky
    while the rows pass, never scroll-linked.
16. **The Fair Exit line** is static and its figures mirror `fn_fair_exit_split` (fee on the earned
    share only); the interactive version lives in V2 and on `/features`.

20. **The calculator panel** is the one raised object in the pricing band; the results column is
    right-aligned `tabular-nums`. **As built (L4):** the copy and the panel side by side from
    `--bp-lg`; the panel's notes end "Example only." (#301 (E)).
21. **FAQ** — h2 in a narrow left column, the `<details>` list right; answers at `--lp-measure`.
    **As built (L4):** from `--bp-lg`; "More answers in Help" sits under the questions, not in the
    left column as drawn above, so the page's order and the tab order agree (#301 (F)).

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

## 2.5 `/features` at 375 (L5)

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

## 2.6 `/features` at 1280 (L5)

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

## 2.7 Animation budget (at most two moving things in any viewport)

| Viewport state | `~1~` | `~2~` | Held still |
| :-- | :-- | :-- | :-- |
| Hero, first paint (about 0.6s, once) | The headline's blur-fade (CSS, §3.6) | The typewriter, if its first turn begins | Everything else is final at first paint |
| Hero at rest, ≥ `--bp-md` | Background: the B7 spotlight, following a fine pointer only (B1 retired by #288) | The hero timeline: typewriter and board loop take turns, never together | The search field (a static contour; B9 retired by #288) |
| Hero, search focused | Background | None (the field's contour changes colour, never position) | Typewriter gone while typing; board loop paused |
| Hero, suggestions open | Background | None | Board loop paused under the panel |
| Hero, paused by the visitor (≥ `--bp-md`) | Background only | None | Typewriter shows the static placeholder; board loop holds its current frame |
| Hero at rest, < `--bp-md` | None (no fine pointer: the background is still) | Typewriter | Board poster (static by design) |
| How it works, scrolling (from `--bp-md`) | The sticky window's step: a cross-fade at `--lp-dur-base`; coins, fills and clearing days follow the scroll where supported | None | Spotlight paused (hero offscreen); board loop paused (< 50% visible) |
| Demo stage | The active demo, while an interaction plays | "Team paid" burst, at most once per interaction | Background (static below the hero) |
| Ways to work, rails, protection, numbers, for freelancers, pricing, FAQ (every section after the demo; #301 (G)) | None | None | No autoplay, no count-up; the calculator updates instantly |
| Final CTA | B7 spotlight (pointer only, from `--bp-md`) | None | Grid and grain (static) |
| `/features`, browsing | None | None | Posters and chapter nav (static) |
| `/features`, dialog open | The open demo | None | The page behind (paused) |
| Reduced motion (either channel) | None | None | Everything: the headline paints final, static grid, poster board, frame-stepped demos |

WCAG 2.2.2: the headline's reveal runs once, for about 0.6 seconds, and never under either
reduced-motion channel; the spotlight moves only with the pointer; the hero timeline stops after one
cycle per example and on any interaction with the hero. That timeline (up to six typewriter examples
taking turns with a board loop of `--lp-dur-demo` steps and `--lp-dur-demo-hold` pauses) runs well
past 5 seconds beside other content, so from `--bp-md` a visible **Pause the example** toggle
(`aria-pressed`, outside the inert theatre, drawn in the 768 / 1280 / 1600 frames) stops both the
typewriter and the board loop until pressed again. Below `--bp-md` the theatre is a static poster
and the typewriter is the only hero motion; its whole run is capped at 5 seconds, after which the
static placeholder shows, so no control is needed there.
