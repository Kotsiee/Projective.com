# Wallet

The hero, the lane and the sheet that swaps under them.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

> **Scoped exception — the `/wallet` hero (Decisions #122 / #123).** At the product owner's direction
> the wallet's balance hero is a luminous gradient — since Decision #680 a deep-charcoal ground lit
> from one corner by the brand teal, with a khatam weave masked into the lit corner. Its five stops
> (`--wlt-aurora-*`, `wallet-tokens.css`) are mixed from mode-invariant tokens (`--scrim`,
> `--on-scrim`, `--primary`, the decorative `--primary-mid`), so the hero is identical in both themes
> and carries no purple or indigo; #680 retired the owner's 2026-09-29 literal cyan · cobalt · violet
> hexes. Decision #123 ran
> it up behind the glass top bar; Decision #681 returns it below the bar and clips it to its own box,
> so no gradient bleeds into the chrome. Since Decision #124 the wallet registers no header band and
> the hero heads every `/wallet*` page — the full balance hero on the overview, a compact banner on
> the other three (§B.4.3 "Hero variants and the board"). It is the only gradient hero in the product and it licenses no other surface,
> save one hue that outlives the old aurora: the violet `--wlt-fund-reserved-hue` marks reserved funds
> off the hero (Decision #337, ruling E3 FA (l); §B.4.3 below), a mark on the sheet and never part of
> the hero's ground. How strongly each glow is laid over the base is a token (`--wlt-hero-*-mix`), set so the hero's
> inks keep 4.5:1 on the resting gradient, and 7:1 under high contrast (§B.4.3). Since Decision #327 a
> team's or a business's hero takes its five stops from the vault's picture (`hero-tint.ts`): the dominant
> colour's hue only, as the corner's light (since Decision #680 no analogous spread walks a blue into
> violet, and the deep and base stops stay near-neutral charcoal), each stop's lightness the palette's own, every stop clamped in linear light to the
> ceiling the hero's white inks need (≥ 4.5:1 solid and soft, bare and on resting and hovered glass —
> Decision #592; pinned in `hero-tint.test.ts` and, over the whole tinted ground, `wallet-contrast.test.ts`),
> written on the hero element and eased in through registered colour properties; the hero's DOM is
> unchanged and a picture that cannot be read leaves the default aurora. Since Decision #438 the hero
> is the ONE home of the scope and of every money action on every `/wallet*` page: a glass scope
> carousel (`‹` · the scope pill · `›` over position dots; drag the balance sideways, ←/→, or the
> pill's dropdown — each a navigation to `?w=`) replaces the overview's ACCOUNTS cards, the action
> pills appear on the compact hero too, and the middle-nav lane carries none — only the wallet's four
> pages and Settings (Decision #789). Since Decision #681 the
> pill is the ONE selector for both axes — `[avatar] Personal · 🇬🇧 GBP ▾` — and its menu switches
> the wallet and the display currency; the hero's corner keeps only the Settings button.

## D.13 Wallet pages — the hero and the lane stay, the sheet swaps (Decision #708)

Moving between the four `/wallet` pages (Overview · Transactions · Analytics · Invoices &
statements) swaps only the sheet. The lane stays mounted: a fixed 56px rail of the four page links,
with Settings at its foot (`mode="fixed-rail"`, §D.2, Decision #789). So does the hero: its aurora, scope pill, currency tabs and money
pills. A swap starts from the lane's page links, the phone's page strip, the overview's "View all",
the cash-flow card's "Analytics", or Back and Forward. The parts are listed in §C.1.

- **At once.** The lane's highlight and the hero turn to the destination as the swap starts: the
  full balance hero for the overview, the compact banner titled with the page elsewhere.
- **After 180 ms.** A swap whose answer has not arrived takes the old sheet out of the flow and draws
  the destination's sheet skeleton under the hero. A quick answer shows no placeholder.
- **The end.** The arriving sheet takes over, the polite status names it, and focus moves to the
  hero's title if it lived in the old sheet.
- **Never under a money flow.** While a top-up, transfer, withdrawal or any other wallet dialog is
  open, nothing swaps: a link loads the ordinary way, and Back or Forward reloads the entry. No
  dialog opens while a swap runs.
- **Full loads.** Another wallet or currency wallet (the scope carousel, the currency tabs), a
  retired deep page, and every link off the wallet.

## What the fixed rail leaves to the sheet (Decision #789)

The wallet's lane is a `MiddleLane` held at its rail, so nothing in it has words but its tooltips. The
blocks the wide lane used to carry live on the sheet at every width:

- **Pots & reserves** is a tile on the overview board (`PotsList`), drawn when a personal wallet holds a
  pot or may open one (`hasPots`).
- **The verification gate** (`VerificationGate`) leads the sheet of every page but the overview, whose
  Upcoming & pending list opens with the same line.
- **Scheduled** has no block of its own: the overview's Upcoming & pending already lists the same money.
- **Settings** at the rail's foot opens Verification & payouts in the settings modal. The hero keeps its
  own Settings button, because below 768px there is no lane.

## The Wallet's in-place navigation

_feature components, Decision #708._

These live in `apps/web/features/wallet/` and are not roster entries; §D.13 describes the behaviour.

- **`WalletBody`** (component) is the frame all four `/wallet` pages render in. It holds the
  persistent `WalletHeroHost`, then `.wlt-frame` (no box: `display: contents`) with the persistent
  `WalletSwap` island and the `wallet-body` Partial. It keys the body's islands by a
  per-request stamp (`walletStamp`; the sync island takes it with a suffix), so a swap always
  remounts them (#51).
- **`WalletHeroHost`** (island, outside the partial) draws `WalletHero`, so the hero and its aurora
  are never remounted by a swap. On `pj:wallet-nav-start` it turns to the destination's banner
  (the full balance hero on the overview, the compact banner elsewhere). It reads the figures the
  arriving body publishes (`walletOverviewLive`, `walletSwitcherLive`, `walletDisplayLive`,
  `walletFlowLive`) and opens the body's dialogs through `openWalletDialog`. Over the failure body
  it draws nothing, because that body carries its own `h1`.
- **`WalletSwap`** (island, outside the partial) owns the swap on the shared engine
  (`startPartialSwap`). Its owner rule is `walletSwapOwns` (`core/wallet-nav.ts`): one of the four
  pages, with the same `?w=` and `?currency=`. Its `hold` is any open wallet dialog. It adds a polite
  "Loading …" line and the sheet's skeleton, gives `#wlt-title` as the focus target, and keeps a
  dialog from opening while a swap runs. Its events go through `partialNavChannel("wallet")`.
- **`WalletNavSync`** (island, inside the partial) is a hidden marker. On mount it announces the
  page that arrived, its label and its cash-flow window on `pj:wallet-nav`.
- **`WalletSheetSkeleton`** is a `SkeletonRegion` shaped like the sheet, drawn the #697 way: `1em`
  lines inside the real type elements. It draws the verification line's place, then the page: the overview's allocation, cash-flow tile, Upcoming & pending and Recent
  transactions; the ledger's head, tools and rows; the analytics board (`AnalyticsBoardSkeleton`,
  whose cash-flow tile is `CashFlowSkeleton`); or the invoices (`InvoicesSkeleton`, billed or not
  from the overview). `InvoicesSkeleton` also stands in for the invoices panel's own first read.
- **`WalletPageNav`** (the phone's strip), the lane's rail and the overview's "View all" and "Analytics" links carry `f-client-nav`, because each points at
  another page of the same wallet.
