# Redundancy, design-system adoption and read paths: open findings

> **Evaluation, not binding.** What the 2026-10 and 2026-11 audit of duplicated UI, business logic duplicated between client and server, and database round trips and caching found and nobody has
> closed yet. Work orders: [`build-prompts/optimization.md`](../build-prompts/optimization.md).
> Rulings: #341, #404, indexed in [`rulings.md`](rulings.md).
>
> Cited elsewhere as **RED, ADC, MOD**. Short names and file codes: [`README.md`](README.md). Findings `U-01`–`U-30` (UI), `L-01`–`L-20` (logic), `D-01`–`D-31` (reads); package gaps `G-1`–`G-6`; the map `QW- · SC- · DB-`; questions `Q1`–`Q17`.
>
> The full audit, with its evidence, option analyses and fixed findings: `git show d684ae86:documentation/architecture/PROJECTIVE_REDUNDANCY_AND_OPTIMIZATION_AUDIT.md`.
> Section numbers below are that text's.

## Open findings

### 0.3 Premise corrections

| Brief said | Actually | Status |
| :-- | :-- | :-- |
| Active rows must be solid `--surface-2` | §B.4.2 bans translucent fills only on nav-rail items, middle-nav rows and tags. Decision #330 logs the neutral `--tint` active fill as an exception (flag a). | Ruled → E3 Q4: no brand wash on any state fill; the neutral `--tint` step is the rule (WP9) |
| Flag bare `:focus` and focus-ring inconsistencies | Focus rings are removed app-wide by owner directive (`apps/web/styles/global.css` §"NO VISIBLE FOCUS INDICATOR"). Per-selector findings are therefore mostly moot. The policy itself is raised as Q3. | Ruled → E3 Q3: a keyboard-only ring accepted, not built (🧑 the owner's design) |
| The "7-day safety window" | `pending_release_days = 7` is correct (#191), but the value never reaches the client. Every "7" in the UI is a literal (L-15). | See L-15 |

### 1.1 The numbers (as measured 2026-10-29)

| Measure | Value | Reading | Status |
| :-- | :-- | :-- | :-- |
| Feature CSS vs design-system CSS | **94,208** lines in 217 `feat/**/*.css` files, vs **33,512** in `ui/**/*.css` | Features carry **2.8×** more CSS than the system they are meant to consume. This is the largest single bloat signal. | Open → WP8, WP9 |
| Translucent active fills | 27 state rules in features and 30 in `ui/`. About 15 are `--primary` washes on rows and toggles. | §B.4.2 drift. Its scope needs a ruling (Q4). | Ruled → E3 Q4; Open → WP9 |
| Tagified metadata | 98 custom `*pill/chip/tag/badge*` classes. 8 confirmed families carry non-actionable metadata. | The package `Tag`/`Badge` uses (10) are all compliant. | Open → WP9 |
| Ticket money formatter | `formatTicketMoney` hard-codes `"USD"`, `en-US` and `/100`. **15 of 17** product call sites (7 files) pass no currency. | On a GBP project, the board card reads £ and the ticket modal reads $. Yen amounts would be off by 100×. | Partly fixed (QW-1, `660c9658`); `en-US` → WP7 |
| `/wallet` first paint | About **80–100** Supabase requests, about **45** of them duplicates. The wallet context is resolved **7×** (36+ identical reads). | The worst read path. | Open → WP2, WP11 |

### 1.2 Top risks, ranked

| # | Risk | Why it matters | Fix size | Status |
| :-- | :-- | :-- | :-- | :-- |
| 1 | **L-01** `formatTicketMoney` prints USD for every currency | Clients and freelancers see a wrong currency symbol on escrowed amounts, which damages trust on a money path | S | Partly fixed (QW-1, `660c9658`); the `en-US` half → WP7 |

### 2.1 The rulings

| Q | Flag | Question | ADC recommendation | Ruling (FQ Part C) | Decision # | Unblocks | Status |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| Q3 | (c) | No visible focus indicator vs WCAG 2.4.7 (AA) | **A.** A keyboard-only `:focus-visible` ring app-wide, plus forced-colors | E3 ✎ "Yes but not yet": accepted in principle; #245 (a) and FA D20 stand until the owner's design | #341; #245 (a) | U-27, F.1 | Open (no prompt; 🧑 the owner's ring design) |
| Q4 | (d) | Scope of §B.4.2's "solid active state" | **B.** Ban brand washes everywhere; formalise the neutral `--tint` step | E3 Yes | #341 | U-25, SC-8 | Open → WP9 |
| Q5 | (e) | §F.5 split-pane carve-out (its list is stale) | **A.** Ratify "one device, no shadow" and refresh the list | E3 Yes; resolves the new contradiction (e) | #341 | — | Open → WP9 (DS §F.5 still reads "Ruling needed", OPT §0.4) |
| Q7 | (g) | Cache invalidation: TTL vs DB triggers vs notify | **B.** KV version keys bumped by the fat-service writer; TTL as the backstop | N2 ⭐: an ETag long-poll first, comms out of Realtime, KV version keys with the TTL as backstop | #339 (g); #341 (g) | D-14, D-22, DB-4, DB-8 | Partly fixed (version keys: WP10a, `7f6b43d5`; catalogue: WP3b, `0c1e474f`); messaging: MS3 (#591) |
| Q11 | (k) | Tiering policy: memory vs KV vs Postgres | **B + C.** Memory-first; KV only for small global data; aggregate in SQL | E1 ⭐ Q11 B + C, with the placement table in SA | #341 | D-12, D-24, DB-7 | Partly fixed (public read models: WP3b, `0c1e474f`, and WP10b, `f17bad74`; the SA table: WP17, `568d2d22`); `org.skills` unassigned |
| Q15 | (o) | Platform constants on product and marketing surfaces | **A for product (DTO), B for landing (parity test)** | E1 ⭐ Q15 | #341 | L-15, L-19 | Open → O·Q15 (the server read is in: FBP SV2, `d4c4a194`) |
| Q16 | (p) | When may money be a string? | **A + C.** `MoneyView` for every visible figure; lint `formatMoney` | E2 ⭐: strings "only in aria and sentences" | #341; FCA N10 | L-11, L-13, SC-5 | Open → WP7; commit-button labels ruled (#344 (c) → #727) |

### 3.1 Module 1: UI duplication and design-system adoption

| ID | Area / file path | Category | Current → authoritative target | Sev | Remediation and import | Status |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| U-12 | `messaging/components/AutoResponseEditor.tsx:198-288` | UI Duplication | Raw text ×2, `datetime-local` ×2 and a textarea, each with its own geometry and `outline:none; border-color:var(--primary)` focus | Medium | `InputText`, `DateTimePicker`, `Textarea`, `@projective/ui/fields` | Open (no prompt) |
| U-15 | `projects/components/RoleToggle.tsx:46` · `messaging/components/ContactList.tsx:172` · `workspaces/components/ChannelEditDialog.tsx:184` | UI Duplication | Segmented, multiselect and emoji grids without a keyboard model | Medium | `SelectButton` · `Listbox multiple` · `EmojiPicker`. Two are blocked on package gaps G-4 and G-6 (§3.4). | Partly fixed: `ChannelEditDialog` (WP4, `a93dc688`); `ContactList` and `RoleToggle` blocked on G-4, G-6 (no prompt) |
| U-17 | 9 `ResizeFrame`-wrapped raw textareas (SessionBookingModal:388, QuoteRequestModal:157, ContactPopover:200, ShareModalBody:108, PreviewAside:80, InviteLinkLanding:67, OrgInviteLanding:82, ArticleComments:86, FontStage:166) · 5 `type=search` pills · 4 inline-edit inputs · 3 read-only URL fields · 5 radio-card groups · 1 native checkbox (`BasketDrawerRow.tsx:79`) | UI Duplication | Styling drift only. Keyboard and semantics are intact. | Low | `Textarea` (the `ResizeFrame` doc says so) · `InputText` + `IconField` · `InlineEdit` · `InputText readonly` · `RadioGroup` · `Checkbox` | Open (no prompt) |
| U-23 | `checkout/styles/checkout-payment.css:119` (`.cko-contract`, whose CSS comment claims an exception DS does not grant), `:1278`, `:1336` · `checkout-body.css:701` (`.cko-deliver/stage/when`) · `projects/styles/project-sidebar.css:815,1121,1185` (`.sess-next/vote/continue`) · `files/styles/upload-drawer.css:213` (`.fh-dup` inside a drawer) · `catalogue/styles/offer.css:291` | Token Violation | Static facts (key-value lists, stage breakdowns) boxed in tinted, bordered or translucent containers. One of them sits inside an elevated drawer. There are **26** non-state rules with translucent region backgrounds in total. → Spacing plus type registers, and solid ramp tones only. | Medium | Remove the boxes. Region fills move to `--surface-1`/`--surface-2` (§B.4.2, §B.9.2, §B.9.7). | Open → WP9 (SC-7) |
| U-24 | `checkout/components/BasketRow.tsx:218-219`, `BasketEngagement.tsx:202` (`.bsk-row__tag`) · `checkout/components/CheckoutLine.tsx:370-371` (`.cko-tag`, licence and file format; §B.11.2 names both) · `explore/components/cards/ProjectCard.tsx:83` (`.ex-proj__skill`, non-link) · `files/islands/IntegrationsConsole.island.tsx:342,516` (`.ints-kind`) · `view/islands/ReviewsPanel.island.tsx:240-252` (up to 3 trust badges) · `projects/components/ticket/tabs/TicketFinanceTab.tsx:98` (`.tkv-chip`) · `auth/components/PassportCard.tsx:45,62` · `projects/styles/chat-feed.css:115` (day label) | Token Violation | Non-actionable metadata rendered as pills, often with translucent fills. → Inline meta-register text separated by middots | Medium | `MetaLine`, `@projective/ui/display`. Trust badges become inline `--primary` text with a `Tooltip` (§B.11.4). Skills follow `SkillPill` (a link) or become meta text. | Open → WP9 (SC-7); the `PassportCard` instance is gone (IW-D1–D5, `e30b4111`) |
| U-25 | `shell/styles/user-shell.css:244,1029` · `explore/styles/explore-home.css:411` (16% literal) · `messaging/styles/contact-picker.css:253` · `files/styles/files-hub.css:254` (14% literal) · `view/styles/view.css:422` · `projects/styles/submission-review.css:249` · `projects-lane.css:577` · `channel-header.css:170` · `submission-rig.css:53` · `ui/display/styles/tree.css:99,103` | Token Violation | A `--primary` brand wash, `color-mix(in srgb, var(--primary) N%, transparent)`, on selected or active rows, tabs and toggles. → A solid tonal step (§B.4.2), or the neutral `--tint` if Q4 adopts #330's exception generally | Medium | `background: var(--surface-2); color: var(--on-surface)`. A further 10 package components (listbox, menu, multiselect, cascadeselect, command palette, treetable, calendar month and mini, money-flow popover, gantt) wait on Q4. | Ruled → E3 Q4: no brand wash on any state fill, the neutral `--tint` step is the rule; Open → WP9 (SC-8) |
| U-27 | `invites/styles/invite-modal.css:272` · `inspector/styles/viewer-document.css:135` · `ui/navigation/styles/action-menu.css:70` · `ui/calendar/styles/availability-scheduler.css:273` | Token Violation | A bare `:focus` that paints a fill or border on pointer click (15 bare `:focus` in features and 9 in `ui/`; most are `outline:none` under the directive) | Low | `:focus-visible` | Open → WP9; the `invite-modal.css` instance is gone (`8b63f2b0`) |
| U-28 | `auth/styles/auth.css` (24 literals) · 9× `color-mix(var(--primary\|--danger) 88%, black)` (e.g. `profile-skeleton.css:272`, `chat-composer.css:406,426`, `article-view.css:254`) · 42× `border-radius: 50%` · 31 literal `box-shadow` rings · 19 literal durations · 11 `black`/`white` | Token Violation | Hand-mixed hover darkening and hand-built rings | Low | `--primary-hover`/press ramp tones · `--radius-full` · `--elevation-*` · `--dur-*` | Partly fixed (token-only auth sheets: IW-D1–D5, `e30b4111`; WP8, `ec1ead02`: `--radius-full` and the hover ramp); literal shadows and times stay in WP8's baseline |

### 3.2 Module 2: logic duplication between client and server

| ID | Area / file path | Category | Current → authoritative target | Sev | Remediation and import | Status |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| L-01 | `types/projects/board.ts:153` `formatTicketMoney(cents, currency = "USD")` + 15 calls in `feat/projects/components/ticket/{StageInspector,StagePipeline}.tsx`, `tabs/{TicketFinanceTab,TicketDetailsTab}.tsx`, `core/{ticket-view,ticket-model}.ts` | Logic Duplication | `en-US`, `/100` (ignores `currencyExponent`), USD by default, and **no caller passes a currency**. The server board card is formatted with the project currency (`svc/projects/live-board.ts:1339`; `live-board.test.ts:560` asserts `£`), so the card and the modal disagree. A yen amount is off by 100×. **New: in no sibling audit.** → `MoneyView` | **High** | Render with `MoneyView` (`@projective/ui/display`) from `{minor, currency}`. Make `currency` required and route the maths through `currencyExponent` (`@projective/types/finance`). Correct the comment at `live-board.ts:1260` that claims parity. | Partly fixed (required currency, `currencyExponent`: QW-1, `660c9658`); the `en-US` locale and `MoneyView` → WP7 |
| L-07 | `feat/workspaces/core/payout-model.ts:510` (`evenStakes`) vs `svc/workspace/mappers.ts:1146` (`evenSplit`) | Logic Duplication | The even-split rule (floor of 10000/n, remainder to the owner) exists twice | Medium | Move `evenSplit` into `@projective/types/workspace` and import it on both sides | Fixed (WP5a, `7598b916`); the landing demo's copy → O·Q15 (L-19) |
| L-11 | `feat/workspaces/components/PolicyAmount.tsx:38` · `feat/settings/components/sections/billing/PlanBlock.tsx:23` (#252 D11, still unfixed) · `feat/explore/core/filter-config.ts:126,173,202,219` (`symbol: "$"`) | Logic Duplication | These either split the server `display` string by hand (no re-projection on a currency switch, no `data-money` hook) or hard-code `$` | Medium | `MoneyView` (`@projective/ui/display`); the filters read `ctx.state.currency.displayCurrency` | Ruled → E2; Open → WP7 (SC-5); `PlanBlock.tsx` → S·S5 |
| L-13 | 28 `formatMoney(` calls in 16 non-landing files (e.g. `payments/core/stage-funding.ts:48`, `PaidRevisionPayDialog.tsx:57`, `ConsultationModal.tsx:329`, `profile/core/profile-model.ts:380`, `wallet/components/WalletDialogs.tsx:280`, `view/core/simulation.ts:63`) | Logic Duplication | Origin-currency strings that are never converted. Some are legitimate: commit dialogs in the charge currency, and aria or sentence text. The finance audit (#337, N10) overlaps. | Low | `MoneyView` for visible figures. Strings stay only for aria and sentences (Q16). | Ruled → E2; Open → WP7 (SC-5) |
| L-14 | `wallet/components/WalletHero.tsx:205` · `WalletDialogs.tsx:1194` · `shell/core/currency-state.ts:84` | Logic Duplication | The FX rate is formatted at 4 dp in the wallet and 6 dp in `MoneyView`. `spokenLabel` is a byte copy of `MoneyView.tsx:103`. | Low | Export one `fxRateLabel` from `ui/display/core/currency-store.ts` | Partly fixed (WP5a, `7598b916`: one `fxRateLabel` for `MoneyView` and the currency sweep); the wallet's copies → WP7 |
| L-15 | `wallet/core/wallet-home.ts:276,390` · `wallet/components/AnalyticsView.tsx:249` · landing `board-model.ts:109`, `payments-model.ts:67` (`CLEARS_IN_DAYS = 7` ×2) + about 12 more literals | Logic Duplication | The 7-day pending window is a literal everywhere on the client. `pending_release_days` is in no DTO. | Medium | Send `pendingReleaseDays` on the wallet DTO; the landing keeps its literals behind a parity test (Q15) | Partly fixed (the wallet's server read of `pending_release_days`: FBP SV2, `d4c4a194`); Ruled → E1 Q15; the DTO and the literals → O·Q15 |
| L-16 | Hand-built `?tkv=` hrefs: `svc/finance/live-wallet.ts:889` · `svc/scheduling/live-calendar.ts:1046,1382` · `svc/workspace/live-money.ts:681` · `types/projects/workspace.ts:783`. Exclusion lists: `feat/projects/core/ticket-link.ts:76-89` (`EXCLUDED_EXACT` lacks `/features`) vs `routes/(public)/_layout.tsx:16,22` | Logic Duplication | The canonical helper lives in `apps/web`, so packages interpolate by hand. Three lists define where `tkv` is not honoured. | Low | Move `TICKET_PARAM` + `ticketHref()` into `@projective/types/projects` and re-export them from `ticket-link.ts`; export one exclusion set | Partly fixed (WP5a, `7598b916`: `TICKET_PARAM`, `ticketHref`, one exclusion set the public layout shares); `live-wallet.ts` → WP2 step 5; `live-calendar.ts` (:1388, :1812) waits for its open calendar step |
| L-17 | About 10 bp→% formatters (`about/core/metric-format.ts:83`, `checkout/core/checkout-model.ts:408`, `workspaces/core/payout-model.ts:55`, `members-model.ts:380`, `WalletDialogs.tsx:649,923`, `AccountRail.tsx:80`, `AnalyticsView.tsx:59`, …) · $W_i$ formatted 6 ways · ratings and byte sizes formatted by hand | Logic Duplication | Rounding differs per surface | Low | `formatSplitPercent` (`@projective/ui/fields`) or one `formatPercentBp`; `formatBytes` (`@projective/ui/display`); one `formatIntensity` | Partly fixed (WP5a, `7598b916`: one `formatPercentBp`); the wallet and checkout copies → WP7 |
| L-18 | `feat/projects/core/dispute-view.ts:167,191-195` vs `feat/admin/core/dispute-desk.ts:241-244` | Logic Duplication | The dev previews hard-code settlement amounts and 47h, 48h and 72h windows, and the two copies disagree | Low | Read `dispute_*_hours` from the server | Open → O·Q15 |
| L-19 | `feat/landing/core/demos/{payments-model.ts:96,125-131, split-model.ts:110-160, board-model.ts:505-540}` | Logic Duplication | The demos re-implement fair-exit tiers, the team split and Chain Reaction. They are sanctioned simulations, and the fee always comes from the server (`feeBp`), but the tier tables can drift. | Low | Read the tiers from `FairExitTier` (`@projective/types/projects/settlement.ts:138`); see Q15 | Ruled → E1 Q15 B (a parity test); Open → O·Q15 |

### 3.3 Module 3: database roundtrips, persistence and caching

| ID | Area / file path | Category | Current → authoritative target | Sev | Remediation and import | Status |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| D-08 | `feat/shell/islands/UserActions.island.tsx:172-178` → `/api/user/me` + `/api/user/setup` | Missing Cache | Two chrome fetches per page, each re-running the global middleware, cost about 7 uncached Supabase reads per navigation, plus `/api/notifications/summary` every 30 s | **High** | Merge them into one chrome endpoint, cached per tenant 30–60 s via `ArcCache` + `cacheKey(tenantOf(actor))`, with `invalidatePrefix` on profile and preference writes (`@server/services` core cache) | Fixed (WP13, `3ae0cf84`): one cached `/api/user/me` read; the summary poll → COMMS NT6 (#726) |
| D-23 | `svc/../core/cache.ts:428-440` + six copies of a request memo (`workspace-memo.ts:23`, `catalogue-ssr.ts:64`, `calendar-slots.tsx:45`, `files-ssr.ts:61`, `submissions-ssr.ts:35`, `session.ts:57`) | Missing Cache | The shared cache does not coalesce, and the per-request memo is copy-pasted six times. Messaging and wallet have none. | Medium | Move `once()` to `apps/web/utils/request-memo.ts` and adopt it in messaging and wallet SSR; add single-flight to `ArcCache.through` (Q10) | Fixed (WP10a, `7f6b43d5`: single-flight, one `request-memo.ts`); adoption in messaging → COMMS MS2, in the wallet → WP2 |
| D-30 | `svc/projects/ProjectBackendService.ts:1057` (`projects.rows`) | Redundant Query | Reads all of a tenant's projects and pages in JS (cached 30 s) | Low | Acceptable at current scale; keyset when tenant project counts grow | Open (no prompt); acceptable at current scale |

### 3.4 Package gaps: missing primitives, not violations

| ID | Gap | Evidence | Proposal | Status |
| :-- | :-- | :-- | :-- | :-- |
| G-2 | No one-time-code input | `auth/components/OtpField.tsx` fills it | `OtpInput` in `@projective/ui/fields` | Open (no prompt) |
| G-3 | No draggable bottom sheet | `InspectorSheet` builds its own (sanctioned) | `Drawer` snap points | Open (no prompt) |
| G-4 | `Listbox` has no row template | `ContactList` needs avatar + reason + recency rows | An `optionTemplate` slot on `Listbox` | Open (no prompt); blocks U-15's `ContactList` |
| G-5 | No sortable, editable line list | `TaskListEditor` and `catalogue ScopeChecklist` are two app copies | `LineListEditor` in `@projective/ui/fields` | Open (no prompt) |
| G-6 | No icon-only `SelectButton` segment with a per-segment tooltip (likely, unverified) | `RoleToggle` | An `iconOnly` + `tooltip` option shape | Open (no prompt); blocks U-15's `RoleToggle` |

### 4.1 Quick wins: no schema change and no ruling needed

| # | Change | Findings | Effort | Payoff | Priority | Prompt | Status |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| QW-1 | Make `formatTicketMoney`'s `currency` required, route it through `currencyExponent`, thread the board currency through the ticket modal, and stop the optimistic label rebuild | L-01, L-02 | S | Fixes the wrong currency on escrowed amounts | 1 | Wave 0 | Fixed (`660c9658`); L-01's `en-US` half → WP7 |

### 4.2 Structural monorepo cleanups

| # | Change | Findings | Effort | Depends on | Priority | Prompt | Status |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| SC-2 | **Keyboard-complete choices on money paths:** `SelectButton`/`RadioGroup` for the 5 segmented controls; `NumberStepper` for both seat steppers; `Select` for `ServiceModifier` and the header scope pickers; `MegaMenu` for the site header | U-05–U-09, U-13–U-15 | M | G-4 and G-6 for 2 rows | 4 | WP4 | Fixed (U-09's shared picker: `21309eeb`; the rest: WP4, `a93dc688`); U-15's two blocked rows wait on G-4, G-6 (no prompt) |
| SC-4 | **Server-computed capability flags** (`canMove`, `claimable`, `walletCovers`, `pendingReleaseDays`) on the board, wallet and quote DTOs, replacing client re-derivations | L-03, L-06, L-08, L-15, L-20 | M | Q14, Q15 | 5 | WP6; O·Q15 (`pendingReleaseDays`); PM-WP6 (`canMove`) | Ruled → P5 (e) (Q14), E1 Q15; Fixed: `canMove` (PM-WP6, `4be0dc3e`), `claimable` and `walletCovers` (WP6, `fd93578f`); Open → O·Q15 (`pendingReleaseDays`) |
| SC-5 | **Money presentation sweep:** `MoneyView` for `PolicyAmount`, `PlanBlock` and the explore filters; strings only for aria and sentences | L-11, L-13 | M | Q16 | 5 | WP7; S·S5 (`PlanBlock`) | Ruled → E2; Open → WP7 |
| SC-7 | **Anti-tagification and solid states:** `MetaLine` for the 8 metadata families; solid fills for the 26 translucent region backgrounds; remove the static-fact boxes | U-23, U-24 | M | — | 5 | WP9 | Open → WP9 |
| SC-8 | **Active-state fills.** Replace the `--primary` washes; resolve the 10 package components by ruling | U-25 | S–M | Q4 | 5 | WP9 | Ruled → E3 Q4; Open → WP9 |

### 4.3 Database and caching optimisations

| # | Change | Findings | Effort | Schema? | Depends on | Priority | Prompt | Status |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| DB-5 | **One chrome endpoint**, tenant-cached 30–60 s, invalidated on profile and preference writes | D-08 | M | No | Q9 | 5 | WP13 | Fixed (WP13, `3ae0cf84`; Q9 `cdda7adb`); the badge's long-poll → COMMS NT6 (#726) |
| DB-7 | **Reference-data caching** (plans, `platform_params`, `standing_*`, skills) after an RLS check | D-24 | S | No | Q11 | 5 | WP10b | Partly fixed (WP10b, `f17bad74`: plans, `platform_params`, `standing_*`); `org.skills` unassigned |

### 6. Contradictions register

| Topic | Side A | Side B | Status |
| :-- | :-- | :-- | :-- |
| #341 (e): the §F.5 split-pane list | DS §F.5 lists attachment preview, ticket, project-create and submission review | The code: project-create has no `Splitter`; `EventModal`, `SettingsModalBody` and `AssetPicker` are unlisted (Q5) | Ruled → E3 Q5: one tonal step or one hairline, refresh the list; Open → WP9 |

## The work order has landed, the finding is not re-checked

The last sweep left these open, waiting on a prompt that has since landed. Check the code before you
rely on either state; the track's docs sweep closes them.

- §1.1: Field adoption, Menu adoption, /messages/[id] cold
- §1.2: 4
- §2.1: Q8
- §3.3: D-04, D-05, D-06, D-13, D-28
- §4.1: QW-5, QW-11
- §4.3: DB-3, DB-8, DB-9
- §6: HNSW recall, The inbox_tails signature

## Kept designs

### 5. What is healthy, and should be protected

- **Islands are dumb:** 0 database access across 219 islands.
- **Fee previews go through shared helpers** (`platformFeeFor`, `stageCostCents`,
  `ticketTotalCents`), so a preview equals the charge (#187).
- **`ArcCache`'s tenant rule is enforced by its types.** A global key cannot be produced by
  omission. Every Missing Cache remediation above respects it, and public data uses the explicit
  anonymous tenant.
- **Currency resolution is request-scoped** through `AsyncLocalStorage`
  (`apps/web/utils/currency-context.ts`), with the JWT claim read first. This is the model the other
  chrome reads (D-07/D-10/D-11) should copy.
- **Overlays:** every dialog, drawer and tooltip goes through the package or its sanctioned hook
  tier.
- **pgvector:** `fn_nearest` uses the HNSW index with the correct operator class (`vector_ip_ops`
  and `<#>`).
- **Keyset pagination exists** where it matters most: the message feed and the wallet `list_ledger`.

**Status:** Pass (2026-10-29). MOD (2026-11-10) independently finds every package and hand-rolled
overlay portalled through `BodyPortal` and claiming `useOverlayStack`. Re-verified in code on
2026-11-12 at `8a3fd595` for the islands (none imports Supabase, `getUserClient` or a runtime
`@server/` module) and the overlays (the ten app modals and every anchored popup added since,
`GranteePicker` included); the other bullets were not re-checked.

## Closed

Fixed, ruled with nothing to build, superseded, or compliant when audited.

- §0.3: Use withCache with TTLs, The stage fee is "adjusted by Standing", @projective/ui/overlay primitives, The .ui-hit 24px floor, Islands may import Supabase
- §1.1: Feature TS/TSX, Card adoption, Undefined design tokens, Icon bypass, Duplicated rules, Signed-in hydration, Public catalogue, withCache
- §1.2: 2, 3, 5, 6, 7
- §2.1: Q1, Q2, Q6, Q9, Q10, Q12, Q13, Q14, Q17
- §3.1: U-01, U-02, U-03, U-04, U-05, U-06, U-07, U-08, U-09, U-10, U-11, U-13, U-14, U-16, U-18, U-19, U-20, U-21, U-22, U-26, U-29, U-30
- §3.2: L-02, L-03, L-04, L-05, L-06, L-08, L-09, L-10, L-12, L-20
- §3.3: D-01, D-02, D-03, D-07, D-09, D-10, D-11, D-12, D-14, D-15, D-16, D-17, D-18, D-19, D-20, D-21, D-22, D-24, D-25, D-26, D-27, D-29, D-31
- §3.4: G-1
- §4.1: QW-2, QW-3, QW-4, QW-6, QW-7, QW-8, QW-9, QW-10
- §4.2: SC-1, SC-3, SC-6, SC-9, SC-10, SC-11
- §4.3: DB-1, DB-2, DB-4, DB-6, DB-10
- §6: #341 (b), The Overlay export, The invalidation mechanism, Money strings on commit buttons, The app-modal hook count, The N10 citation, Logging the WP7 ambiguity
