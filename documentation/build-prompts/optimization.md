# Optimisation build prompts

Read paths, caching, shared rules and the design-system gates. Evidence:
[`audits/optimization.md`](../audits/optimization.md) (RED: `U-*`, `L-*`, `D-*`, `G-*`, `QW-*`, `SC-*`,
`DB-*`; its §2 questions are ADC). Rulings: Decision #341 (E1–E3). Read [`HEADER.md`](HEADER.md) first.

`WP5a` and `WP5b` are IDs here and in the projects track: cite these with an `O·` prefix (#412).

## Order and waits

| Prompt | Closes | Waits for |
| :-- | :-- | :-- |
| **WP2** step 5 | DB-1, QW-4 (D-01, D-02) | Nothing |
| **WP7** | SC-5 (L-11, L-13), FDD N10, L-01's locale half | Nothing. Its 🧑 is ruled (#727). Leaves `PlanBlock.tsx` alone |
| **WP9** | SC-7, SC-8 (U-23, U-24, U-25, U-27) | Nothing. Ruled (#728) |
| **Q15** | L-15, L-18, L-19 | WP2 step 5: both write `live-wallet.ts`, `WalletBackendService.ts` and the wallet DTO |
| **Z1** | The audit | Every prompt above |

No open prompt here writes SQL. Other sessions edit `features/wallet/**` and `features/checkout/**`:
check `git status` before WP7 or WP9.

## Stops

- 🧑 **The keyboard focus ring** (#341 ruling E3 Q3): accepted in principle, the owner's design is
  pending, and no prompt here adds one. Until then #245 (a)'s no-ring rule and the FA D20
  allocation-ring exception stand. When the owner rules, one prompt restores a keyboard-only
  `:focus-visible` ring in `apps/web/styles/global.css`, adds the forced-colors outline
  (DESIGN_SYSTEM §F.1), corrects the cited criterion to WCAG 2.4.7, and settles #412 (e): seven
  catalogue sheets still draw `var(--focus-ring-shadow)` in ten rules.
- **No work package:** U-12 and U-17 (field and tooltip hygiene); G-2, G-3 and G-5 (package
  proposals); G-4 and G-6, which block U-15's `ContactList` and `RoleToggle` rows.

## Track rules

- **Read order:** request memo → `ArcCache` (per isolate, tenant-scoped) → the shared store (global,
  small, optional) → Postgres. Aggregates are computed in Postgres.
- A key for any RLS-scoped read carries its tenant (`cacheKey(tenantOf(actor))`). Never a global key for
  a viewer-scoped answer. Public data uses the explicit anonymous tenant.
- The shared store holds only small global values: under 64 KiB, never tenant-scoped, never awaited on
  the answer path.
- TTL is the guarantee; invalidation is the optimisation. A writer bumps its version key after its write
  commits. A single-flight never caches a rejection.
- A commit button's figure is a `MoneyView` pinned to the charge currency (#727).
- Region fills are solid (`--bg` → `--surface-1` → `--surface-2`): no `color-mix(…, transparent)` on a
  region.

## Prompts

### WP2 — `/wallet` resolves its wallet context once

> **Status 2026-12-11:** steps 1–4 landed in `e43fab18`. `WalletBackendService.home()` resolves the
> wallet context once and runs every projection on it; each handler keeps the lane's part on
> `ctx.state.walletLane`, so the lane reads nothing. Counting tests: one resolution for `/wallet`,
> `/wallet/transactions`, `/wallet/analytics` and `/wallet/invoices`, lane included (before: 6 a
> page, 7–8 with a vault's access or invoices, and 3 more for the lane). The Q13 check found two
> shown figures folded from the 1,000-row window, so WP11 was P0 (the table is in that commit's
> message and the audit's D-03 row); it landed in `e52b1a0e`. Step 5's wait is met: WP5a landed
> ticketHref() in `7598b916`.

```text
PROMPT WP2: /wallet resolves its wallet context once per request, and the Q13 check runs

ROLE: Backend engineer. Code only. You are the only writer of the §B.0 hot file live-wallet.ts
while this runs.

CONTEXT: The overview's held amounts build their ticket link by hand (live-wallet.ts :1225,
`/projects/${slug}/board?tkv=`). WP5a gives that link one home, ticketHref(), and leaves this hot
file to WP2.

WAITS: WP5a merged (met, `7598b916`: ticketHref() in @projective/types/projects).

FILES:
  - packages/backend/services/finance/live-wallet.ts (:1225)

STEPS:
  5. Adopt WP5a's ticketHref() (@projective/types/projects) at live-wallet.ts:1225 (WP5a left this
     hot file to you).

ACCEPTANCE: the held amounts' links are unchanged for a seeded persona.
```

### WP7 — Every visible figure through `MoneyView`

```text
PROMPT WP7: Every visible figure renders through MoneyView, and a gate keeps it so

ROLE: Frontend engineer + tooling. Code + tests + docs.

CONTEXT: PolicyAmount splits the server's display string by hand, and the explore filters
hard-code "$" (L-11). 28 formatMoney( calls in 16 non-landing files print origin-currency strings
that never re-project (L-13). Buy Now (nine figures), FundStageDialog, the WalletDialogs review,
headline and done figures, and the line detail's "Original" render money without MoneyView (FDD
N10, #337; Part C row E2 settles it, so this prompt owns it). formatTicketMoney still formats with
"en-US" after QW-1 (board.ts :157-161). Ruled: MoneyView for every visible figure plus a lint ban on
formatMoney and Intl.NumberFormat; strings only in aria and sentences (Decision #341, ruling E2;
ADC Q16 A + C).

WAITS: F·UI5 merged (met, `6c7269c3`) and S·S5 merged (met; S5 fixes PlanBlock.tsx: leave it); F·UI3 merged
(met, `e8b2ca49`; WalletDialogs.tsx). Not while P·WP6/WP9 are open on the ticket
components or ProjectBoard.island.tsx.

RULED (Decision #727; #344 (c), option (a)): a commit button that shows a figure renders a verb
plus MoneyView exact from {minor, currency} in the charge currency, never converted, so the
screen-share mask (DESIGN_SYSTEM §B.14) covers it. No commit-button label is a formatted string,
and the gate has no commit marker.

FILES:
  - apps/web/features/workspaces/components/PolicyAmount.tsx (:38);
    apps/web/features/explore/core/filter-config.ts (:126, :173, :202, :219; the symbol comes from
    ctx.state.currency.displayCurrency)
  - the L-13 files (grep -rln "formatMoney(" apps/web; landing excluded), among them
    payments/core/stage-funding.ts (:48), projects/components/PaidRevisionPayDialog.tsx (:57),
    profile/components/hire/ConsultationModal.tsx (:329), profile/core/profile-model.ts (:380),
    wallet/components/WalletDialogs.tsx (:280, :676-711, :1193-1194), view/core/simulation.ts (:63)
  - N10: apps/web/features/checkout/islands/BuyNowModal.island.tsx (:380-618),
    apps/web/features/payments/components/FundStageDialog.tsx, the line detail
  - the formatTicketMoney callers: projects/components/ticket/{StageInspector,StagePipeline}.tsx,
    ticket/tabs/{TicketFinanceTab,TicketDetailsTab}.tsx,
    projects/core/{ticket-model,ticket-view}.ts, projects/islands/ProjectBoard.island.tsx; then
    packages/types/projects/board.ts (:157) keeps formatTicketMoney for aria only, or deletes it
  - WP5a's fxRateLabel (@projective/ui/display/money) and formatPercentBp
    (@projective/types/finance/format), landed in `7598b916`: adopt them in the wallet and checkout
    files
  - apps/web/utils/money-strings.gate.test.ts (new; the house *.gate.test.ts pattern)
  - DESIGN_SYSTEM.md: the money-string policy where MoneyView is specified, and its §C.1 row

STEPS:
  1. Inventory every formatMoney(, Intl.NumberFormat, formatTicketMoney( and hard-coded currency
     symbol in apps/web. Exempt: the landing and about pages (#277, #281, #301). A pinned business
     currency (#248) renders MoneyView pinned. Classify each hit: visible figure · aria · sentence ·
     not money (inspector numbers, metrics, the language preview).
  2. Visible figures → MoneyView from {minor, currency}, with its origin disclosure.
  3. Aria and sentence strings stay, each marked on its line or the line above:
     // money-string: aria|sentence|not-money — <why>.
  4. Commit buttons (#727): StripeElementPanel's submitLabel: string gains a figure slot (the verb
     plus {minor, currency}), and its busy label stays a string. Its five callers (BuyNowOutcome,
     CheckoutPaymentScreen.island, FundStageDialog, PaidRevisionPayDialog, WalletDialogs) pass the
     charge figure, never a formatted string, and the two checkout labels drop useMaskFigures().
  5. The gate scans apps/web/**/*.{ts,tsx} (landing and marketing/about excluded) for formatMoney(,
     Intl.NumberFormat and formatTicketMoney(. A hit passes only with a money-string marker on the
     same or the preceding line. It prints file:line for each offence.

ACCEPTANCE:
  - The gate passes, and fails on a planted unmarked formatMoney( (verify, then revert).
  - With the display currency set to EUR on a GBP project, every board, ticket, wallet, checkout and
    Buy Now figure re-projects (screenshots at 1440 and 390, light and dark).
  - grep -rn '"\$"' apps/web/features/explore → no currency-symbol literal.
```

### WP9 — No brand washes, no boxed facts, no metadata pills, one device per split pane

> **Status 2026-12-11:** Open, and runnable: F·UI5 has landed (`6c7269c3`), and F·UI6 step 1 (`05654653`), as
> have PM-WP9 (#604) and WP8 (`ec1ead02`). Ruled (Decision #728): F·UI6 step 1 owned every
> translucent fill in the checkout sheets (`.cko-contract` in `checkout-payment.css`,
> `checkout-body.css`) and the checkout kind labels, so WP9 fixes only the checkout rows WP8's gate
> still lists after it: none under rule (d) or (e) (UI6 cleared 3 brand washes and 15 translucent
> fills). `BasketRow.tsx` and `BasketEngagement.tsx` print their kind labels as MetaLine text;
> `CheckoutLine.tsx`, the third U-24 checkout file, is imported nowhere.
> At `ec1ead02` the gate's rule (d) stands at 51 in 38 sheets, and its
> rule (e) counts every translucent resting fill (250 in 87 sheets): a superset of U-23's 26
> region backgrounds, so WP9 fixes the regions and leaves a status pill's tint to the ratchet.

```text
PROMPT WP9: No brand washes, no boxed facts, no metadata pills, one device per split pane

ROLE: Design-system engineer (CSS + components). CSS + TSX + docs.

CONTEXT: Static facts sit in tinted, bordered or translucent boxes, one of them inside an elevated
drawer, and 26 region backgrounds are translucent (U-23). Non-actionable metadata renders as pills
(U-24). A --primary brand wash marks selected rows, tabs and toggles in about 15 feature rules and
10 package components (U-25). A bare :focus paints a fill or border on pointer click (U-27). Split
panes carry a tint AND a hairline (.tkv__side, .evm__side), .subm-review__aside is translucent, and
§F.5's list is stale (ADC Q5). Ruled: no brand wash on any state fill, and the neutral --tint step
over a known parent (#330) is the sanctioned active fill everywhere (Decision #341, ruling E3 Q4);
a layout region inside an elevated panel carries one tonal step or one hairline, never a shadow and
never both, and the list is refreshed (ruling E3 Q5). Audit SC-7, SC-8.

WAITS: WP8 merged (the gate and its baseline; met, `ec1ead02`); F·UI5 merged (the checkout
components; met, `6c7269c3`); F·UI6 step 1 merged (met, `05654653`; it owned the checkout sheets' fills and kind labels,
Decision #728). PM-WP9 has landed (#604).
Re-read DESIGN_SYSTEM.md from main first.

FILES:
  - U-23: checkout/styles/checkout-payment.css (:119 .cko-contract, whose comment claims an
    exception DESIGN_SYSTEM does not grant; :1278; :1336), checkout/styles/checkout-body.css
    (:701), projects/styles/project-sidebar.css (:815, :1121, :1185), files/styles/
    upload-drawer.css (:213), catalogue/styles/offer.css (:291), and the rest of the 26 that WP8's
    gate lists
  - U-24 → MetaLine (@projective/ui/display): checkout/components/BasketRow.tsx (:218-219),
    BasketEngagement.tsx (:202), CheckoutLine.tsx (:370-371); explore/components/cards/
    ProjectCard.tsx (:83; a skill becomes a SkillPill link or meta text); files/islands/
    IntegrationsConsole.island.tsx (:342, :516); view/islands/ReviewsPanel.island.tsx (:240-252;
    trust badges become inline --primary text with a Tooltip, §B.11.4); projects/components/ticket/
    tabs/TicketFinanceTab.tsx (:98); projects/styles/chat-feed.css (:115)
  - U-25, feature: shell/styles/user-shell.css (:244, :1029), explore/styles/explore-home.css
    (:411), messaging/styles/contact-picker.css (:253), files/styles/files-hub.css (:254),
    view/styles/view.css (:422), projects/styles/{submission-review.css :249, projects-lane.css
    :577, channel-header.css :170, submission-rig.css :53}; package: packages/ui/display/styles/
    tree.css (:99, :103) and the selected states of listbox, menu, multiselect, cascadeselect,
    command palette, treetable, calendar month and mini, the money-flow popover and gantt
  - U-27: inspector/styles/viewer-document.css (:135), packages/ui/calendar/styles/
    availability-scheduler.css (:274). Leave action-menu.css's :focus: it is deliberate (the
    roving focus follows the pointer), so :focus-visible would drop the pointer's row tint.
  - the split panes: the .tkv__side, .evm__side and .subm-review__aside sheets
  - DESIGN_SYSTEM.md §B.4.2 (the two clauses), §B.9.2 / §B.9.3 (the split-pane carve-out), §F.5
    (marked resolved with its ruling, the list refreshed: attachment preview, ticket, submission
    review, EventModal, SettingsModalBody, AssetPicker; project-create removed), and the §C.1 row of
    every package component whose selected state changes

STEPS:
  1. State fills: every brand wash becomes the neutral --tint step over its known parent; where the
     parent is unknown, a solid --surface-2. Add a contrast gate (the business-hue.gate.test.ts
     pattern: parse the mix and compute it over buildScheme) asserting the selected row's text
     keeps at least 4.5:1 on the tinted fill over each parent it sits on, in light, dark and high
     contrast.
  2. Drive WP8's rule (d) baseline to 0.
  3. Region fills: solid ramp tones (--surface-1 / --surface-2). Static facts are unboxed (spacing
     and type registers). Nothing is boxed inside the upload drawer.
  4. Metadata pills → MetaLine. Containers stay only for controls, lifecycle statuses, required
     disclosures and counts.
  5. U-27: :focus → :focus-visible on those fills and borders. Add no ring (#245 (a) stands).
  6. Split panes: one device each, never a shadow (keep the tonal step and drop the hairline, or
     the reverse where the pane shares the panel's tone); .subm-review__aside takes a solid tone.
  7. The DESIGN_SYSTEM edits in FILES, each citing Decision #341, ruling E3 Q4 or Q5.

ACCEPTANCE: WP8's rule (d) count is 0, and its translucent-region count fell for every rule
touched; the contrast gate passes in all four mode and contrast states; screenshots of each touched
surface (checkout summary, project sidebar, the ticket and event modals, explore cards) at 1440 and
390 in light, dark and high contrast.
```

### Q15 — Product constants from the server; the landing pins its literals

```text
PROMPT Q15: The wallet shows the release window the server applies; the landing pins its literals

ROLE: Full-stack engineer. Code only.

CONTEXT: pending_release_days = 7 is correct (#191), but it reaches no DTO, so every "7" in the
product UI is a literal (L-15). The dispute previews hard-code 47, 48 and 72 h windows, and the two
copies disagree (L-18). The landing demos restate the clearing window, the Fair Exit tiers and the
team split (L-19). Ruled: a runtime DTO for product constants (pendingReleaseDays); literals plus a
parity test on the landing (Decision #341, ruling E1 Q15; ADC Q15: A for product surfaces, B for
the landing, whose performance budget is #280's).

WAITS: WP2's home() merged (met, `e43fab18`; hot file live-wallet.ts); WP5a merged (met,
`7598b916`: evenSplit in @projective/types/workspace); F·UI3 merged (met, `e8b2ca49`;
wallet-home.ts); F·UI4 merged (met, `eef09c07`; AnalyticsView.tsx).

FILES:
  - packages/types/finance/wallet.ts (pendingReleaseDays on the wallet DTO) + the wallet read
    (live-wallet.ts or WalletBackendService.home(); read security.platform_params through
    platformParams in services/reference-data.ts, WP10b's 1 h reference memo: the table reads alike
    for every signed-in viewer)
  - apps/web/features/wallet/core/wallet-home.ts (:276, :390), apps/web/features/wallet/components/
    AnalyticsView.tsx (:249), and the other product literals (grep for "7 days", "seven days" and a
    bare 7 in wallet, payments and projects; the landing excluded)
  - apps/web/features/projects/core/dispute-view.ts (:167, :191-195) and
    apps/web/features/admin/core/dispute-desk.ts (:241-244): dispute_response_hours and
    dispute_review_hours (seeded in 00005001 :24-26) from the server
  - apps/web/features/landing/core/demos/{board-model.ts :109, :505-540; payments-model.ts :67,
    :96, :125-131; split-model.ts :110-160} + apps/web/features/landing/core/demos/
    constants.parity.test.ts (new)

STEPS:
  1. The wallet DTO carries pendingReleaseDays from platform_params; every product literal reads it.
  2. The dispute surfaces take the two windows from the server read they already make (add them to
     its DTO, Zod in the same change); the dev previews take them from the same place.
  3. The landing keeps its literals. The parity test parses
     supabase/migrations/00005001_seed_platform_params.sql for pending_release_days and asserts
     both CLEARS_IN_DAYS constants equal it; it asserts the demo tiers equal FairExitTier
     (packages/types/projects/settlement.ts :138) and the demo split equals evenSplit. When P·WP4
     changes Fair Exit (#338 P1), this test makes that session update the demo, as intended.

ACCEPTANCE: changing pending_release_days in a scratch copy of the seed fails the landing test
(verify, then revert); the wallet renders the DTO value (a test with 5 days); no product "7 days"
literal remains outside the landing.
```

### Z1 — Optimisation docs sweep

```text
PROMPT Z1: Optimisation documentation sweep

ROLE: Documentation steward. Runs after every prompt above has merged.

FILES: audits/optimization.md; the #341 decision row (each flag (a)-(q) Resolved with its ruling and
prompt, or Open with an owner); architecture/system-architecture/caching.md; the DESIGN_SYSTEM parts
that hold §B.4.2, §B.9.6, §B.10.1, §B.14, §C.1, §F.1, §F.5 and Part E; ROUTING.md (the /api/user/me
row); database/{finance,projects,org}/Functions.md.

STEPS:
  1. Rollup, not restatement (documentation/CLAUDE.md rule 2).
  2. §F.1: record that a keyboard-only focus ring is accepted in principle (Decision #341, ruling
     E3 Q3) and not built while the owner's design is pending; #245 (a) stands until then.
  3. audits/optimization.md: re-check each "landed, not re-checked" ID against the code. Delete what
     is fixed and add its ID to "Closed"; keep what is open, with an owner: U-12, U-17, G-2 to G-6
     with U-15's ContactList and RoleToggle rows, and anything a prompt deferred. U-09 (21309eeb)
     and U-30 (7ffe91b6) were fixed outside a prompt.

ACCEPTANCE: the audit has no unchecked ID; every #341 flag ends Resolved or Open with an owner; no
withCache, and no "Not built yet" on a built piece, in architecture/system-architecture/.
```
