# Checkout and funding

Basket, payment, Buy now, funding a stage, currency conversion and the purchase notices.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## `ReportProblemDialog`

_`features/checkout/components/`, FBP DB21._

The order history's tier-5
**Report a problem** on a downloaded product whose sale still clears (`line.problem.canReport`) opens
it: one `Dialog` (props `open: Signal<boolean>`, `title`, `onSend`) with the purchase's title, a
`SelectButton` (The files didn't arrive · The files are faulty), a `Textarea` (4,000), a meta sentence
saying what sending does (the seller's earnings held, an upheld report paying back the wallet that
paid, one report only), a refusal as an assertive `InlineNotice`, and **Not now** (tier 5) · **Send
report** (the primary fill: it opens a case and moves none of the buyer's money, so not the amber).
Once sent the history re-reads, and the line's meta text says where the report stands (Problem under
review · Refunded after review · Problem report dismissed), never as a `Tag`.

## `FundStageDialog`

_`features/payments/components/`, Decision #197._

The client funds a whole
stage — every ticket in it nobody has paid for, claimed or not — from the stage board's money sentence
("{n} tickets need {total} to start." → **Fund stage**; the project board keeps **Fund all**, the
basket hand-off). Props `visible` (a `Signal<boolean>`), `project` (`prj-…`), `stage` (`stg-…` or
row id), `onFunded`. It renders on the shared `Dialog` at `--overlay-w-sm`: the stage name (Meta),
the server's figure (`--text-2xl`, `--fw-medium`, `tabular-nums` — never computed in the island; read
from `GET /api/finance/escrow/quote`), which is the whole of what the client pays, `ServiceFeeLine` under
it (Decision #764), the ticket count, a `SelectButton` **From wallet · By card**
only when the paying wallet covers the stage (else the card alone), one `--text-secondary` sentence
on where the money sits, and one tier-1 `accent` commit (_Fund €X_ or _Continue to payment_). The card
path mounts `StripeElementPanel` (payment mode) on the escrow intent's PaymentIntent and then waits
for the webhook (`PaymentsService.waitForLock`), saying which of locked · declined (nothing charged)
· lock failed (the money is in the wallet) · still clearing happened. A stage with an unpriced ticket,
a finished stage or one with nothing waiting shows a warning `Alert` and no commit (§3 gate 11), and so
does a stage holding a ticket priced below the lowest price work can be funded at. A stage below the
smallest card payment says, beside the card, what the card is charged and that the rest stays in the
wallet (`cardMinimumLine`, `payments/core/service-fee.ts`).
Copy and the method rule live in `payments/core/stage-funding.ts` (tested), shared with the wallet's
**Fund a stage** dialog, which gains the same **From this wallet · By card** choice and now lists
an individual owner's stages on their personal wallet. Not a conversion-lane control: `/projects`
routes are a workspace, not an entity view (§D.7.10). Styles `payments/styles/stage-fund.css`
(`.sfd*`), token-only, no box around static text. **Paying in one's own currency (Decision #436):**
the quote read also answers `funding` (`FundingCharge`). When it converts, the figure is the exact
charge in the payer's billing currency (`funding.charge.display`), with `FundingConversion` directly
under it. The method rule is judged in the charge's currency (`stageFundingPlan(quote, funding)`);
the card is always offered. The figure is a preview: both routes send it (`expectedCharge`) and the
press locks its quote at exactly it. A rate that moved in between is refused, re-read and restated in
a warning `Alert` above the new figure for a second press (`rateMoved`, Decision #730).

## `ServiceFeeLine`

_`features/payments/components/`, Decision #764._

One Meta line under an amount a client is asked to pay for work: "Includes £35.00 service fee", with
the server's rule beside it ("3.5% of each stage's price, up to £50 a stage", `clientFeeNote`). The
amount above it is already the whole of what they pay, so the fee is stated beside it and never
added to it. Props: `fee` (a `MoneyView`; nothing renders for none), `note?`, `align?` (`center`
under a centred figure, `start` under left-aligned copy). Hosts: `FundStageDialog` and
`PaidRevisionPayDialog`. No box. Styles `payments/styles/service-fee.css` (`.svc-fee*`).

## Whose price a project shows

_Decision #764._

One ticket or stage has two figures, and each reader gets theirs: the client the whole cost with the
service fee in it, everyone else the agreed price. The board card, the ticket list, the stage cards
and the ticket footer read `ticketMoney(card, payer)` and
`readerPriceLabel(cents, currency, payer)`; `StageInspector` names the fee beneath its figure; the
Overview's stage rows and the hire dialog's stages carry it too. A field where a price is typed
holds the agreed price. The calendar's "Seat price" is the attendee's whole cost, its note naming
the fee.

## `FundingConversion`

_`features/payments/components/`, Decision #436._

The lines under a funding's charge when its payer pays in their own currency, shared by
`FundStageDialog` and `PaidRevisionPayDialog`. Props: `funding` (`FundingCharge`),
`onPayIn(currency)` (the host re-reads the quote in that currency), `disabled?`, and `align?`
(`center` under a centred figure, `start` under left-aligned copy). It renders Meta lines
(`--text-sm`, `--text-secondary`, `tabular-nums`): `Listed at €90.00 EUR at 1 GBP = 1.17 EUR`,
`Includes the 2.5% conversion fee: £1.92`, or the server's reason when paying in their currency is
not possible now. Under them sits one `link` `Button`, **Pay in EUR instead** (or **Pay in GBP
instead** going the other way), the checkout's `PayInChoice` copy; it is a button here because a
dialog's choice is not an address. All text comes from `fundingConversionOf()`
(`payments/core/funding-charge.ts`, tested), and the figures and labels are the server's. No box.
Styles `payments/styles/funding-conversion.css` (`.fund-fx*`).

## `FundingStatus`

_`features/projects/components/`, Decision #169._

One ticket's payment & work-start line (PRODUCT_MANAGEMENT §3.6): props `funding` (the
server-derived `FundingStatus` from `@projective/types/finance`, never derived in an island), `side`
(`client` · `provider`), `freelancer?`, `dateLabel?`, `compact?`, `pollSlug?` (re-reads the ticket
every 3s while `processing`), `busy?`, and the handlers `onBuyNow` · `onAddToBasket` · `onReview` ·
`onRetry` · `onStart` — a control renders only when its handler is given, except Start work, which
renders DISABLED with the sentence as its `aria-describedby` while the ticket is not funded (§3 gate
11). It draws a lifecycle tag (a solid role fill on the `.pjd-status` recipe, §B.11.3/§B.11.6), one
Body sentence (`aria-live="polite"`, `tabular-nums`) and at most one decision's controls (Buy now
`accent` filled + Add to basket `neutral` outlined; Review / Start work brand filled; Retry from
wallet `accent`), press feedback being `Button`'s own `scale()`. `compact` is the board card's mark:
the tag alone with the sentence in a `Tooltip`, an icon-only check when funded, nothing for the
states the card's column already states. With `kind: "session"` a seat's `in_review` tag reads
**Review window** and its sentences name the 24-hour review window and the days of pending that
follow (Decision #343, ruling C2 (c); `sessionTerms.payoutHours` / `pendingReleaseDays`). Copy,
actions and the dev preview live in `core/funding-ui.ts` (`fundingSentence`, `fundingAction`,
`fundingAskSentence`, `previewFunding`); the Dev Context Switcher's `fundingState` axis forces a
state. The board's and `StageInspector`'s "needs … to start" line reads the server's `fundingAsk`
(O·WP6), never a client sum. It has ONE home per surface: the ticket modal's footer, moved into the
Finances tab while that tab is open, status-only in `StageInspector` (prop `funding?`). The same
change adds `TicketView`'s `onBuyNow?` · `onAddToBasket?` · `onStartWork?` · `fundingBusy?`,
`TicketFinanceTab`'s `funding?`, `TicketCard`'s `side?`, the ticket chain's REPLACING `buy` frame
(`pushTicketBuy`, §B.10.9), `BuyNowTarget.ticket?` (a ticket purchase with the Payment Element in
the modal), and the Overview's `ReadyBlock` ("Ready to start?"). The freelancer's self-claim adds
`TicketView`'s `onClaim?` · `claimBusy?` (a filled **Claim ticket** in the footer actions, passed
only while `viewerCanClaim` holds, which the card's server `claimable: false` withdraws (O·WP6));
`onStart` is now offered only on a CLAIMED ticket, because Start work on an unassigned one is a
`move_ticket` the escrow sync must refuse. Decision #428 adds `inBasket?` and `onOpenBasket?`
(threaded through `TicketView`, which also takes them), and draws Add to basket with
`AddToBasketButton`; `onAddToBasket` now resolves `true` when a line landed. Decision #430 orders
the fund controls **Add to basket** (tier 4) then **Buy now** (tier 1 `accent` filled pill) at the
row's far end, Buy now's glyph a trailing `arrow-right` (a padlock read as locked), and adds `tag?`
(default `true`; `false` drops the line's own tag), `prepaidStages?` (the names of the later stages
already paid for, stated after the sentence — "Design and Build are prepaid.", `prepaidSentence`)
and `basketPicker?` (Add to basket opens it in a popover first). It exports **`FundingTag`** (the
line's tag on its own, same label, tone and dev preview) and
**`useLiveFunding(funding, pollSlug?)`** (the server card superseded by the 3s poll while
`processing`), so `TicketView` reads the facts once and shows the tag in its header beside the
status badge (`.tkv__badges`, `.fst-tag.tkv__fund-tag` at the badge's own 1.5rem / `--text-2xs`
metrics; below 640px the title drops under the two badges) while every one of its funding lines
passes `tag={false}`. The Dev Context Switcher's **Prepaid stages** axis (`prepaidStages`: Auto ·
None · Some · All later) previews the prepaid names (`previewPrepaidStages`; `previewQuote` in the
stage pickers). Decision #556 makes the prepaid names everyone's (the board reads them through
`projects.get_project_prepaid_stages`, ids only), so `prepaidStages?` now carries
`{ stageId, name }[]`, and adds `onRefundStage?(stageId)` with `refundingStageId?`: on the payer's
side only, one `neutral` outlined **Refund {stage}** per prepaid stage at the end of the row (never
a fill: the region's one fill stays Buy now), the stage in flight spinning and the others waiting.
`TicketView` threads it as `onRefundPrepaid?(card, stageId)` · `refundingStageId?`, passed by the
board and the timeline, which toast `prepaidRefundNotice` and re-read the card. The setup stage
editor's price `Field` hint says how many tickets keep the price they were prepaid at
(`prepaidPriceHint`, from `StageSetup.prepaidCount`) when no lock reason takes the hint.

## `StageFundingSelectorDialog` — retired

_Decision #430._

The Decision #428 dialog that stood between the ticket's funding line and Buy now / Add to basket is
gone, with its `fund` frame (`pushTicketFund`) and `projects/styles/stage-funding-selector.css`. Its
stage list lives on as `StagePicker`, inside `BuyNowModal` and the Add to basket popover
(`TicketBasketPicker`), where any stage the server marks `fundable` can be chosen.

## `AddToBasketButton`

_`features/checkout/components/`, Decision #428._

A purchasable's Add to basket and its persistent **In basket** state. Props `inBasket`,
`onAdd → Promise<boolean> | boolean` (`true` when the line landed), `onOpenBasket`, `label?`,
`size?`, `disabled?`. Both states are tier 4 (`neutral` outlined pill) — beside a tier-1 commit,
which keeps the region's one fill (§B.8.1 / §B.8.2; tier 2 shares tier 1's fill since Decision #424,
so a tier-2 Add to basket would put two identical fills in one footer). While the add is in flight
the control is `aria-busy`, not `loading` (which disables the native button and drops focus). In
basket swaps the glyph to `check` and the label, keeps the same `<button>` (focus stays), names
itself "In basket. Open your basket" with `aria-haspopup="dialog"`, and opens the shell's basket
drawer (`openBasketDrawer`, `basket-state.ts`; the basket page when no drawer is mounted) — not a
toggle, so no `aria-pressed`. A landed line settles the control once (`transform: scale(0.94 → 1)`
on `--spring-snappy` over `--dur-slow`, on the wrapper so the Button's own press `scale()` is
untouched) with a six-spark burst at its leading edge (`--space-1` dots in `--primary` / `--accent`,
`--dur-slow`, behind the button, `pointer-events: none`, `aria-hidden`). Both reduced-motion
channels drop the burst (`display: none`) and the settle (`animation: none; transform: none`), held
by `checkout/styles/basket-button.gate.test.ts`. The ticket ids the open basket holds are
`basketTicketIds` (`basket-state.ts`, from the drawer's own read). Styles
`checkout/styles/basket-button.css` (`.bkb*`). Decision #430 adds `picker?(done)` and
`pickerLabel?`: the idle control is then a `Popover` trigger (the `Button`'s `triggerRef`,
`aria-haspopup="dialog"`, `aria-expanded`, placement `top-end`, panel `.bkb-pop`) whose body calls
`done(true)` once its lines landed — the settle and the burst play then, and only then — or
`done(false)` to close.

## The payment step

_`CheckoutPaymentScreen`, `/checkout/payment`, Decision #431._

One native window scroll: no region inside the step scrolls. The main column reads top to bottom:
`CheckoutContractBanner` — unboxed text, a section-header label _Billing & delivery_ with an inline
_Change Details_ link (`?edit=1`), the recipient and one `MetaLine` (billed-to · email · address);
the settlement currency and the FX rate are NOT restated, because `OrderTotals` discloses both
beside the total — then _How you'll pay_: `ExpressCheckoutElement` first (a Meta-register label,
Stripe's buttons, and an **OR** hairline divider only while buttons can show), then
`PaymentMethodChooser`, then the monthly-invoicing action. The rail (`OrderSummaryRail`) ends in its
commit region: `PayGateNotice`, Buy Now, the reassurance line. `SpendLimitNotice` states the
envelope (spent · limit · left) unboxed for every verdict; its refusal sentence is the session's
`spend_limit` blocker, said once in the pay notice. The step draws no tinted blocker box.

## `BuyNowModal`

_`features/checkout/islands/`, Decisions #166, #404, #430, #431._

One purchase checked out in place: a listing (`BuyNowTarget`) or the stages of one project ticket
(`BuyNowTarget.ticket`: `ticketId` · `ref` (`tkt-…`, else the id) · `projectId` (`prj-…`) ·
`onSettled?`). Host election (`host`: `lane` outranks `body`) keeps one panel per page; the board
and the timeline mount `host="body"` and open it as the ticket chain's REPLACING `buy` frame
(§B.10.9). It renders in the profile's two-column `SplitModal` at `--overlay-w-lg` (Decision #431),
its parts the checkout's own so the panel and `/checkout` cannot describe one purchase two ways.
LEFT, on the panel's own surface: `StagePicker` (a ticket only) with the escrow sentence beneath it,
then `PaymentMethodChooser` `compact` (no wallet face) — the whole column a `<fieldset>` disabled
while a commit is in flight. RIGHT, a solid `--surface-1` pane flush with the panel beside one
`--hairline` (stacked under one hairline below a 40rem container), sticky while the left scrolls:
_Your order_ — `OrderLines`, `OrderTotals` and the one `PayGateNotice` (account-level obstacles and
the chosen route's gate; a line's own obstacle stays its line's flag). The footer is the dialog's
own, so the commit never scrolls away: a quiet _Review on the full checkout_ link carrying the same
narrowing · text Cancel · one tier-1 commit (`.bnow__commit`, `accent` filled pill, `tabular-nums`)
whose leading glyph is the state — `lock` at rest, a `ProgressSpinner` while pending (_Taking
payment…_, _Confirming with your bank…_; `aria-busy`, `aria-disabled`, focus kept), then `check`
settling in on `transform: scale(0.6 → 1)` over `--dur-medium` on `--spring-snappy` (no overshoot,
removed under both reduced-motion channels) with the label _Paid_ for `SETTLE_MS` before a ticket's
modal closes (its `onSettled` runs even if the buyer dismisses during the beat) or a listing shows
its outcome. The first read draws `BuyNowInputsSkeleton` / `OrderLinesSkeleton` /
`OrderTotalsSkeleton` (`components/BuyNowSkeleton.tsx`, `Skeleton` `shimmer`, each bar in the real
row's own classes so the row heights hold); a stage change shimmers the ledger's lines and
`OrderTotals pending` figures in place. The outcome is `BuyNowOutcome` in the left column, taking
focus. **Add a payment method** is a second frame of the modal's own
`createModalStack<"buy" | "add-card">`: the purchase's `SplitModal` unmounts while
`AddPaymentMethodModal` shows (one `Backdrop`), and popping back finds the new card chosen. A
ticket's stage change is `BasketService.setTicketStages` (`replaceStages`) then a session read
narrowed `?ticket_id=`, one write at a time and only the newest waiting selection sent next, so a
slower answer never paints over a newer one; the client sums nothing. Styles
`checkout/styles/buy-now.css` (`.bnow*`) over the checkout barrel and `profile-hire.css` for the
frame.

## `PaymentMethodChooser`

_`features/checkout/components/PaymentChoice.tsx`, Decision #431._

ONE
`role="radiogroup"` of payment routes — **Pay by Bank**, first and only where the session offers it
(`bankFirst`, from £250 or €290, Decision #764; sub: "Approve it in your banking app, or use a new
card", so with no card on file it takes the card route's place) · **Projective Wallet** (sub: the wallet's scope noun; meta:
the balance in the buyer's currency only, `tabular-nums`; a balance held in another currency gets an
`FxBreakdown` ⓘ beside the row's radio, never inside it — `Held in USD: …` and the locked rate when
the quote converts that pair, Decision #433) · **Credit / Debit Card** (sub: the chosen card, else how many are on
file) · **Invoice** (only once monthly invoicing is arranged; sub: the statement note) — each a
compact row (`.cko-route__head`: a registry glyph, name and Meta sub) on one `--choice-tray`, the chosen
one raised by `--choice-raised` / `--choice-lift` with its panel inside the same surface and no radio
dot (Decision #790). Only the chosen route expands its panel: the wallet's decorative
`PaymentCard variant="wallet"` face at `--cko-plate-w` (omitted when `compact`; no `currency` code on
the checkout's face, #433 — the row and the ⓘ already say it) beside a tier-4
**Top Up** (and, when short, _Set up automatic top-ups_ and a reload note); the card route's
`CardChooser` (its own radiogroup, card facts as `MetaLine` text — only _Expired_ keeps a tag) and a
tier-4 **Add a payment method**. Every route is choosable, refused or not: a refused route's reason is
said once by the step's `PayGateNotice`, and the chosen route's radio is `aria-describedby` it
(`refusalId`). Props add `provider` and `cardId` (the `(chosenProvider, chosenCardId)` pair, so the
card route can be chosen before a card — `selectCardRoute()`) and `onSelectCardRoute`. Roving
`tabIndex` with arrows that move and select; press `scale(var(--btn-press-scale))`, `transform: none`
under both reduced-motion channels.

## `PayGateNotice`

_`features/checkout/components/`, Decision #431._

The ONE statement of why payment is off, set directly beside the disabled commit on
`/checkout/payment` (above Buy Now in the rail's commit region) and in Buy now's ledger: an unboxed
`InlineNotice` (lock glyph in `--text-secondary`, `--on-surface` text, no fill, no border) with one
line per blocker in the server's own words; a line-scoped blocker links to its row on the basket
step (_Fix in basket_). Its `id` is the commit's `aria-describedby`. It replaces the payment step's
tinted blocker box and its translucent "Pay is off until…" box; `CheckoutBlockers` is retired.

## `DeliveryTermsNotice`

_`features/checkout/components/`, Decision #488, ruling A8._

The required disclosure above Buy Now whenever a paid line is a digital product: an unboxed
`InlineNotice` (the non-refundable-once-downloaded sentence, `DELIVERY_TERMS_COPY`, pending counsel)
and one unticked `Checkbox` whose sentence is its `<label>`. Buy Now stays disabled,
`aria-describedby` this block, until it is ticked, and an express wallet button refuses with the
same reason. Contained only as a required disclosure (§B.11); no fill, no border. A confirmation
download line of a several-file bundle is one outlined `cko-order__act` link per file plus "Open in
Purchases" (`DownloadAction`). `/files?source=purchases` (`PurchasesView`) composes roster pieces
only: `MetaLine` facts, a `Tag` for a refunded purchase's lifecycle status, `InlineNotice` while
files are prepared, and outlined neutral Download links — rows separated by one hairline, never
cards. A source-code purchase adds **Install with npm** (`RegistryAccess`, Decision #656): a
`MetaLine` of the package and version, token rows (the name over a `MetaLine`, a danger text Revoke
that a `ConfirmDialog` confirms), a one-line form (`InputText` and an outlined neutral **Make a
token**), and the shown-once `.npmrc` lines in its one tinted surface, a copyable `<pre>` with
**Copy the lines** and **Done**. `/files?source=shared` (`SharedWithMe`, Decision #570) is the same
shape: per file one `MetaLine` (who, through what, level, date, size) and one outlined neutral
**Open** link to the inspector, hairline rows. A tier drop that would stop share links (409
`links_would_stop`) is confirmed by a `ConfirmDialog` (danger accept "Stop the link(s)…", reject
"Keep it shared") from the Access tab and the hub's privacy control, and in place inside
`ShareDialog` (`.fsh-confirm`: a warning `Message` and the same two buttons), which is already the
one dialog up.

## `CommitAcceptanceDialog`

_`features/legal/components/`, Decision #534, LG3._

The first-commit ask: a `Dialog` (`--overlay-w-sm`) that a claim or funding host opens when its door
answers 409 `legal_acceptance_required`. It stacks over a funding dialog (the overlay stack keeps it
top-most). Its body is one `--leading-relaxed` lead sentence and one unticked `Checkbox` whose
`<label>` reads "I accept the {IP Transfer Deed | Escrow Terms} v{version}", the title linking
`/legal/{slug}` in a new tab. The version is the refusal's, never the client's. The footer has a
text **Cancel** and one fill, disabled until ticked: **Accept and claim** (teal) or **Accept and
fund** (accent pill). Accept closes the dialog and hands the host `{ [document]: version }`, and the
host runs the same commit again. Props: `request` (`Signal<LegalAcceptanceRequired | null>`, set
back to `null` on close) and `onAccept(stamp)`. Hosts: `ProjectBoard`'s claim, `FundStageDialog`,
the wallet's Fund escrow dialog and `PaidRevisionPayDialog`. It is contained only as a required
disclosure (§B.11), with no fill or border of its own.

## `StagePicker`

_`features/checkout/components/`, Decision #430._

Which of a ticket's stages to pay for — the one list `BuyNowModal` and `TicketBasketPicker` share.
Props `quote` (the server's `TicketFundingQuote`), `selected` (`Signal<readonly string[]>`),
`onChange(next)`, `disabled?`, `idPrefix`, `labelledBy`. A stage the quote marks `fundable` gets a
`Checkbox` (its name a `<label for>`, its phase note the `aria-describedby`); a finished, held or
prepaid stage is a static row with a `check` mark and its phase as Meta text — no chips (§B.11).
Notes: _Held in escrow as soon as you pay_ · _Prepaid now · held when the ticket reaches it_ · _Paid
when the ticket reaches it_ · _Held in escrow_ · _Prepaid · held when the ticket reaches it_ ·
_Finished_. With two or more fundable stages a **Select all stages** `Checkbox` leads,
`indeterminate` (`aria-checked="mixed"`) while partial. Prices are `Amount` over the quote's
`MoneyView`s; `PREPAY_TERMS` shows while a later stage is ticked; a blocked quote shows
`TICKET_FUNDING_BLOCK_SENTENCE`. Rows are one subgrid (control · name and note · price) so checkbox
and static rows align; below a 20rem container the price drops under the name. The model is
`checkout/core/stage-picker.ts` (pure, unit-tested); styles `checkout/styles/stage-picker.css`
(`.stp*`), token-only, nothing boxed.

## `TicketBasketPicker`

_`features/checkout/components/`, Decision #430._

The Add to basket popover's body for a ticket listing more than one stage (`needsStageSelector`):
props `project`, `ticket`, `onConfirm(stageIds) → Promise<boolean>`, `onCancel`, `preview?`. It
reads the ticket's quote, opens on the stage the ticket is funded in, and ends in a hairline foot:
Cancel (tier 5 `text`) · **Add to basket** / _Add N stages_ (tier 1 `accent` pill, the overlay's one
fill, `aria-busy` while in flight). A one-stage ticket adds straight away. Styles in
`stage-picker.css` (`.stbp*`).

## `OrderLines` · `OrderTotals`

_`features/checkout/components/`, Decision #430._

The order summary's lines and arithmetic, extracted from `OrderSummaryRail` so the rail and
`BuyNowModal` print one implementation. `OrderLines` (`items`, `empty`, `lineIdPrefix?`): thumbnail,
title, the one detail line, one `Amount` per line, and a closed line's `unavailableReason` as a
warning flag on the line itself (`.cko-rail__flag`, its figure muted). `OrderTotals` (`view`,
`id?`): Items, seller and promo discounts, **Service fee** with its rule as the label's note
(`serviceFeeLine`, only when there is one: a product carries none; it is already inside every line's
price and the total, Decision #764), tax, a contribution only once the server added one, the Order
Total with its ISO code, and — when the charge is in another currency — one meta line under it,
`Charged in USD`, beside an `FxBreakdown` ⓘ (Decisions #153, #433). Every figure is single-currency
(`hideOrigin`). Both compute nothing. When the charge is converted into the buyer's own currency
(`buyerCharge.quote`, Decision #435), the display Order Total and the disclosed conversion fee
(`{marginLabel}`: `2.5% conversion fee` · `£1.92`) become two ordinary rows, and the hero row is
**You pay**. That row holds the exact charge (`Amount exact`, hero), its ISO code and the conversion
`FxBreakdown`. Under it, flush with the row's end, sits one meta line,
`Listed at €90.00 EUR at 1 GBP = 1.17 EUR` (`.cko-rail__listed`). The hero is therefore always the
figure the card is charged, matching Buy now's label, and the `Charged in` line is not drawn.
**`PayInChoice`** (`components/PayInChoice.tsx`) sits under the block in the rail only: a tier-4
`--primary-ink` link, _Pay in EUR instead_ / _Pay in GBP instead_, to the payment step's other
`?pay_in=` address; the order's own currency adds ", with no conversion fee" (Decision #764). When
paying in the billing currency is not possible now, the server's reason is shown as meta text
instead, and nothing at all is shown when the conversion is simply switched off.

## `FxBreakdown`

_`features/checkout/components/FxBreakdown.tsx`, Decision #433._

The ⓘ beside a
figure the buyer reads in their own currency but is charged (`kind="charged"`) or held
(`kind="held"`) in another. It is a 1.5rem `<button type="button" class="cko-fx-trigger">` named "View
currency and exchange rate breakdown", holding `Icon name="info" size="xs"`, with press `scale()`
only. It sits in a `Tooltip variant="surface" toggleOnPress`, so a tap opens it and the
`--z-tooltip` portal keeps it clear of the Buy now modal's and the sticky rail's clip boxes. The panel
holds `fxBreakdownLines()` (`core/checkout-model.ts`, unit-tested): `Charged in USD: US$1,220.00`
(lead, `--on-surface`), `Rate: 1 USD = 0.7874 GBP (locked 1 Aug 2026 00:00 UTC)` only when the
quote converts that currency, and, for a charge, "Your bank may apply its own conversion fee." All
of it is the server's strings. The same sentences are always in the DOM as the trigger's
`aria-describedby`. `pending` shuts the panel and marks the trigger `aria-disabled`. With
`conversion` (Decision #435) the panel holds `conversionBreakdownLines()`: `Charged in GBP: £78.84`,
`Listed at €90.00 EUR`, `Rate: 1 GBP = 1.17 EUR (locked …)` and `2.5% conversion fee: £1.92`.
There is no bank caveat on this path, because the card is charged in the currency the buyer pays
in. `ConfirmPayDialog` states the converted charge as a visible `Charged in USD` row instead,
because it is the moment of consent. With a conversion quote, the dialog's hero figure and its
`Pay …` button are the exact `buyerCharge` with its listed `reference`, and the margin is its own
row. The service fee is a row of the dialog too, and a charge raised to the smallest card payment adds
**Charged to your card** with the note that the rest stays in the wallet (Decision #764). `OrderTotals pending` (Decision #431) swaps every figure for a shimmer `PendingAmount` on the
figure's own money line box (`aria-busy` on the block), so a recompute never shows a stale amount
and never moves a row. `OrderSummaryRail` (both focus steps) never scrolls inside itself: it lists
three lines and folds the rest behind a tier-4 **Show all N items** toggle, its head is the
section-header register with a tier-4 **Change** link, and its column pins under the top bar only
when the viewport is at least 40rem tall, so a rail taller than a short window scrolls with the page.
