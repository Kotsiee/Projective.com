# Projects, tickets and stages

The ticket modal, stage cards and every project dialog.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## `SubmissionReviewModal` — the revision allotment

_`features/projects/components/`, Decision #167._

Two optional props: `revisions?` (the stage's `SubmissionRevisions` — `used`, `allowed` (`null` =
unlimited), `priceMinor`, `priceLabel` — as the host resolved it, the Dev Context Switcher's
`revisionAllotment` applied) and `onBuyRevision?` (same feedback payload as `onRequestRevision`).
The footer gains one meta line, `.subm-review__allotment` ("1 of 2 free revisions used",
`--text-secondary`, `tabular-nums`; absent when unlimited), beside the hint; the footer wraps below
`--bp-md`. Past the allotment the revision control reads **"Buy a revision · {price}"** and calls
`onBuyRevision` (the host raises the round, then opens Buy Now for a `paid_revision` line through a
`BuyNowModal host="body"` it mounts — since Decision #199 through `PaidRevisionPayDialog` first);
with no price or no handler it stays disabled and the hint says why (§3 gate 11). `revisionIsFree`
(`@projective/types/projects`) and `revisionAllowanceLabel` (`core/submission-model.ts`) are the one
rule and the one sentence. The freelancer's side is a `Message` (success, subtle) in the explorer:
"Paid revision, funded, you can start." Since Decision #213, **Accept & release payment** is the
trigger of a `ConfirmPopup` (`placement="top"`, "Accepting releases this ticket's escrow to the
freelancer now. This cannot be undone." · **Accept & release** / **Not yet**): acceptance moves
money irreversibly (#194), so it is never one click; dismissal is rejection, and `onAccept` fires
only from the popup's accept.

## `PaidRevisionPayDialog`

_`features/projects/components/`, Decision #199._

Opens once a paid round is raised: `open`, `round` (`PaidRevisionRaised`), the route address
(`projectId`, `stageId`, `submissionId`) and `onClose` / `onFunded(message)` / `onAddToBasket`.
Built on the shared `Dialog` with the `subm-modal` classes (no CSS of its own). The note states the
whole of what the client pays, the round's price and the service fee on it, and that it is held in
escrow until the revised work is approved; `ServiceFeeLine` (`align="start"`) breaks the fee out
beneath, and a round below the smallest card payment says what the card is charged (Decision #764).
Footer: **Add to basket** (text) · **Pay by card** (outlined) · **Pay from wallet** (tier 1,
`severity="accent" rounded`, Decision #404), one in flight at a time and the dialog not dismissable
while one is. **Pay from wallet** is offered only when the quote's `walletCovers` is `true`: the
server's answer, judged in the charge's own currency (O·WP6, audit L-20). Otherwise **Pay by card**
is the only method and takes the tier-1 accent; with no quote read, or no flag on it, the wallet is
withheld (`fundingMethods`, `features/payments/core/funding-charge.ts`). The fund door still refuses
a wallet that does not cover the round. Card mounts `StripeElementPanel` ("Pay {price}") and polls
`waitForLock`: `locked` → `onFunded`; declined or lock-failed → back to the choice with the reason;
slow → a status line saying the round opens when the payment clears. On open it reads what the round
charges (`SettlementService.paidRevisionQuote`, Decision #436), and every button waits for that
read. When the round converts, the title and the card's submit name the exact charge in the payer's
billing currency, the note names what escrow holds (the price and the service fee on it), and
`FundingConversion` (`align="start"`) sits under the note. **Pay by card** is off when no card quote
matched. A read that fails leaves the fee engine's own total for the round (`buyerTotalFor`).
`CreateSubmissionModal`'s tickets are now the page's `tickets` (the viewer's open tickets, revision
rounds marked) — the hash-generated `submissionTickets` is gone.

## `CreateStagePopover`

_`features/projects/components/`, Decision #416._

The one surface that
appends a stage, replacing `CreateStageModal`: an anchored `Popover` (`--overlay-w-sm`, `label`
"Create stage", `.proj-stagepop`) holding a `FormControl` form submitted by Enter — **Stage name**
(focused on open through a scope `initialFocusRef`), **CREATE category (optional)** (a `Select` over
the six categories then "Not set", its "?" saying it labels the work and never changes a price) and
**Baseline rate (optional)** (`MoneyInput` in the engagement's currency, withheld on a personal
project or an unknown currency) — then Cancel (tier 5) · **Create stage** (tier 2 `structural`,
loading while the write is out). Props: `open`, `projectId`, `currency`, `trigger?` (the trigger's own
native button through the render-prop: the board and timeline rigs), `anchor?` (`{ kind: "element" }`
for the lane's Discussion ＋ and the collapsed rail's ＋, which close it on a second press;
`{ kind: "point" }` for a board column menu's Add stage, standing where the row was pressed per #407,
the column's corner for a keyboard activation), `placement?`, `onCreated?`. It writes through
`BoardService.createStage`, whose announcement (`stage-events.ts` `lastCreatedStage`) every island
that draws stages splices in; a refusal stays inline (`role="alert"`) with the draft kept. Escape and
an outside press dismiss it.

## `AssignTicketDialog`

_`features/projects/components/`, PROJECTS ST3, Decision #547._

The client's "Assign to…" picker on a Manual stage's Ready ticket, opened from the board's ticket
menu (`ticketMenuModel`'s `canPin` · `assign`). A `Dialog` (Signal `visible`, `width="28rem"`, the
overlay's sheet below `--bp-md`) with a lede (body register, the ticket's title in `<strong>`,
"Nothing is held until then") and one row per live-seat holder (`BoardStageRef.pinnable`): each row
is a `<button class="pin-pick__row">`, the dialog's only bordered element because it is the control,
carrying a `UserAvatar`, the name (`--fw-medium`) and the tickets they hold on the stage in the meta
register (`tabular-nums`, "2 in hand"). No row is disabled for how much somebody holds. A refusal renders as a `Message` under the rows;
the footer is one text Cancel. Press feedback `transform: scale(var(--btn-press-scale))`, removed
under both reduced-motion channels (`styles/pin-picker.css`). Its partners: `StageInspector`'s
`routing` prop (the **Routing** `SelectButton`, Open pull ⇄ Manual, in Stage overview → Operating
settings, with a meta hint; a stage on a planned mode reads its label and selects neither), and the
board card's action slot, which reads "Accept" for a ticket pinned to the viewer, "Assigned by the
client" (meta text, `.brd-pin`) to other freelancers, and "Waiting on {name}" to the client.

## `FairExitDialog`

_`features/projects/components/`, Decision #198._

The reviewer's "End stage (Fair Exit)" confirmation. `SubmissionActionBar` gains `onEndStage` and
renders **End Stage (Fair Exit)** — the `--danger` text button with a new `ExitGlyph`, its word
dropped below 1100px like Delete's (`aria-label` kept) — whenever a stage is in scope
(`WorkflowActions.endStage`: a reviewer on a stage channel or under a stage node; not tied to a
unit, because ending early is for a stage that never reached an acceptance). Built on `Dialog`
(`alertdialog`, 34rem), not `ConfirmDialog`, which closes on accept and cannot hold a disabled or
loading confirm. Props: `open: Signal<boolean>`, `projectId`, `stageId` (uuid or `stg-…`),
`stageName`, `onExited(result, message)`. It owns its read (`GET …/stages/:stageId/fair-exit` on
open; a superseded answer is dropped), its tier (`SelectButton` over 0 · 25 · 50 · 75 · 100 %, only
the tiers at or above the preview's `lowestFloor`, opening on the lowest offered; a sentence instead
of a one-option switch when only 100 % is left — PM-WP4a, Decision #602) and its write. The lede says
only what ending does, plus how a ticket settles when there is a share to choose; `FairExitShareLabel` heads the switch with **Work
delivered** and a `HintPopover` holding how the money splits (floor · commission · service fee) and a
link to the Fair Exit help article, the same words bound as the switch's `aria-describedby`. Under the
tier, `FairExitRaised` names each ticket a higher floor holds up as one meta-register line (title ·
settles at N % · the floor's reason, `tabular-nums`), and one sentence says the escrow waits out its
contest window (`contestHours`) before it settles. The figures are a `dl` of three rows — paid to
the freelancer · platform fee (the commission on that share) · refunded to the client (the unearned
service fee included, Decision #764) — with meta-register terms, `tabular-nums` values and the one
hairline above the refund row; under them a meta line (held amount · tickets that close · prepaid
money returned whole · "this cannot be undone"). Every amount arrives formatted by the server; the
island does no money math (`core/fair-exit-model.ts` only picks the chosen tier's quote and decides
when the confirm may fire). A settled stage, or one with nothing held, shows an info `Message` and a
disabled confirm; a failed read a danger `Message` with **Try again**; a refused exit stays in the
dialog beside the confirm. Initial focus lands on **Keep stage open**. On success the explorer
states the server's notice in its bar and re-reads the page. Styles: `styles/fair-exit.css`. Not a
conversion-lane surface (§3 gate 10 governs entity-view routes only).

## Ticket files and the linked-project file flows

_`features/projects/components/`, Decision #679._

`TicketAttachmentsTab` renders the ticket's real files (`TicketAttachment[]`, the hub's `AssetItem` plus
`sender` and `origin`) in the same `FileCard` grid and `FileTable` list as before. A device upload goes
through `useAttachmentUpload` and joins the card once it is an asset; a library pick joins as it is; the
list view's row menu (`FileTable` `rowActions`) offers **Remove from ticket** (`danger`) to the client
side. Progress, failures and the 50-file ceiling read as `.tkv-note` lines under the workspace; nothing
new is boxed. `ProjectCreateLinkSection` takes `files`, `carried`, `filesError?` and `onCarryChange`,
and under a linked ticket renders **Files to share**: a frameless `fieldset` (`.pjc__carry`) whose legend
sits in the link label's register with an inline meta count, one `Checkbox` per file (none ticked) with
its size as `tabular-nums` meta, unticked rows inert at the cap of 10, and the door's refusal under the
list (`.pjc__carry-error`, `--danger`). `SubmissionActionBar` takes `onCopyBack?`, `copyBusy?` and
`copyTarget?` and renders **Copy to ticket** (the `--soft` button with `TicketGlyph`; its accessible name
adds the ticket's title) for `WorkflowActions.copyBack`: a reviewer on an accepted unit of a project
spun off from a ticket. The explorer states the result as a success `Message` with one underlined
**Open the ticket** link (`.subm-copied__link`). Styles: `styles/project-create-modal.css`,
`styles/submission-actions.css`.

## `CancelProjectDialog`

_`features/projects/components/`, Decisions #456, #467._

The one Cancel
confirmation for a client's brief and a bought service (it replaced `CancelServiceDialog`). Built on
`Dialog` (`alertdialog`, 36rem), like `FairExitDialog`. Props: `open: Signal<boolean>`, `projectId`,
`title`, `kind` (`project` · `service`, the preview's own answer wins), `onCancelled(result,
message)`. It owns its read (`GET /api/projects/:id/cancel` on open; a superseded answer is dropped),
one tier (`SelectButton` over 0 · 25 · 50 · 75 · 100 %, only those at or above that stage's
`lowestFloor`, opening on it) per stage holding claimed work, with its `FairExitRaised` lines and the
contest-window sentence (PM-WP4a), and its write.
The settlement is stated before the commit: "Back to your wallet now" when unclaimed money or a
reservation comes back, then per stage a `dl` of paid for the work delivered · platform fee on that
share · refunded to you, every figure a `MoneyView` of the server's number, then a meta line (tickets that close ·
"this cannot be undone"). `core/project-cancel-model.ts` only picks quotes, words the kind and decides
when the confirm fires; it computes no money. **The commit is the tier-1 accent pill — "Settle and
cancel", `<Button severity="accent" rounded>` — only when cancelling moves money**
(`projectCancelMovesMoney`); an engagement holding nothing cancels through a plain `danger` confirm
("Cancel project" / "Cancel service"). A blocked engagement (`ended` · `dispute` · `sittings` ·
`settling`) shows an info `Message` and no commit; a failed read a danger `Message` with a tier-4
**Try again**; a refused cancel stays in the dialog. Initial focus lands on **Keep project** /
**Keep service**. Entry points: the lane kebab's **Cancel project** / **Cancel service**
(`SidebarHeader`); the feed card's menu (`ProjectCard`, whose actions rest visible under
`hover: none`); below `--bp-md`, where the shell renders no lane, the Overview header band's
**Cancel …** button (`ProjectOverviewHeader`, `data-project-cancel`, answered by the still-mounted
lane island) — moved, never shown beside the lane's; and an archive refused because money is held
(`settle_first`) opens it in the archive's place. Styles: `styles/project-cancel.css`. Not a
conversion-lane surface (§3 gate 10 governs entity-view routes only).

## The ticket-level Fair Exit

_`features/projects/components/`, PM-WP4a, Decisions #594, #602._

`ticket/TicketFairExitDialog` is the reviewer's **End this ticket** (the ticket view's kebab, the
`--danger` tone, last item; shown to the board's reviewer on an open ticket): a `Dialog`
(`alertdialog`) reusing the `fexit` classes, reading `GET …/tickets/:ticketId/fair-exit`, stating
the ticket's floor and its reason, offering only tiers at or above it, a plain sentence and no
confirm for a `blocked` reason, the confirm **End ticket** (`danger`) beside the ghost **Keep ticket
open**, which takes focus. `ticket/TicketFairExitLine` is the window's status block in the ticket's
Finances tab, for both sides: one lifecycle `Tag` (Open · Contested · Settled) and one meta line
(settles at N % · what the freelancer is paid · when the window closes, `tabular-nums`); inside the
window the payee gets a text **Contest** that opens `FairExitContestDialog` (shaped like the dispute
raise form: one required `Textarea` of up to 4,000 characters, a filled primary **Contest the
tier**), and a contested window offers **View dispute**, the existing EX2 frame. `FairExitRaised` is
the shared raised-ticket lines, `FairExitShareLabel` the shared switch heading and its "?".
`hooks/useFairExitWindow` reads `GET …/contest`. The Dev Context
Switcher's `fairExitFloor` and `fairExitWindow` force the floor the dialogs offer and the window
state the line shows. Styles: `styles/ticket-fair-exit.css`.

## `CompleteProjectDialog` and `ReopenProjectDialog`

_`features/projects/components/`, EX1, Decision #546._

The client's Complete confirmation, built on `Dialog` (32rem), and the Reopen confirm, built
on `ConfirmDialog`. `CompleteProjectDialog` props: `open: Signal<boolean>`, `projectId`, `title`,
`kind`, `onCompleted(result, message)`; it reads `GET /api/projects/:id/complete` on open (a superseded
answer is dropped), states what completing does (it closes and opens the reviews; nothing is held, so
no money moves; reopen to extend), then a meta line of what closes (unfunded tickets · open stages ·
"its reviews open"). The commit **Complete project** / **Complete service** is the core workflow fill
(`Button`'s default), never the financial pill, because no money moves; the escape hatch **Not yet**
holds initial focus. A blocked engagement shows an info `Message` in the server's reason
(`core/project-complete-model.ts` words it) and no commit; a failed read a danger `Message` with a
tier-4 **Try again**. `ReopenProjectDialog` props: `visible`, `title`, `kind`, `onAccept`; accept
**Reopen project** / **Reopen service**, reject **Keep it completed**. Entry points: the lane kebab
(`SidebarHeader`'s **Complete …**, only when the detail read's `viewerCanComplete` is true, and
**Reopen …** on a completed engagement for its client side, `canReopenEngagement`); below
`--bp-md`, the Overview header band's buttons (`ProjectOverviewHeader`, `.pjd-head__moved`,
`data-project-complete` / `data-project-reopen`, answered by the still-mounted lane island) — moved,
never shown beside the lane's. Styles: `styles/project-complete.css`. Not a conversion-lane surface.

## `DeleteProjectDialog` and Duplicate project

_`features/projects/components/`, Decision #779._

**Duplicate project** is a kebab item with the `CopyIcon` glyph, no dialog: the lane kebab
(`SidebarHeader`) and the feed card's menu (`ProjectCard`) post `/api/projects/[id]/duplicate` and
open the copy, a draft, at `/projects/[slug]`; a refusal is a danger toast. On a draft brief the
viewer may delete, both menus offer Delete alone, with no Cancel or Archive beside it
(`deleteReplacesArchive` in `@projective/types/projects`): a draft has no work or hire for them to
protect, and if the server still keeps it the dialog hands over to them. **Delete project**
(`--danger`, last) opens `DeleteProjectDialog`, a `Dialog` (`32rem`, `.pdel`) that reads the server's
verdict on open (`projects.project_deletability`) while a meta "Checking…" line holds the space. A
deletable project gets a lede ("Deleting **name** removes it for good, with its stages, tickets,
messages and history. Its files stay in your Files library."), a `FormControl` + `InputText` asking for
the name (trimmed, any case: `confirmsTitle`; Enter confirms), the meta "This cannot be undone", and **Delete permanently**
(`danger`), enabled only once the name matches. A blocked one gets the reason as its lede
(`core/project-delete-model.ts` words it) and, in the commit's place, **Cancel project instead** (when
the viewer may cancel, handing over to the Cancel dialog above) or **Archive project instead**. A
failed read is a danger `Message` with a tier-4 **Try again**; a refused delete stays in the dialog as
a danger `Message`. **Keep project** (secondary) holds initial focus. Props: `open: Signal<boolean>`,
`slug`, `title`, `canCancel`, `onDeleted(slug, message)`, `onFallback(action)`. Styles:
`styles/delete-project.css`. Not a conversion-lane surface.

## The ticket dispute

**The ticket dispute (PROJECTS EX2, Decisions #548, #549): `DisputeCaseDialog` generalised,
`TicketDisputeFrame`, `TicketDisputeLine`, the card's Disputed `Tag`.** `DisputeCaseDialog` also takes
`disputeId` (a case by id) and `raise` (`{ticketId, stageId, ticketTitle, window}`, with no case named:
the form that raises one); `summary` and `workspace` are a session's. On a ticket case it names the sides
"The client" and "The freelancer" (by which side raised it), its facts add the ticket · stage and read
"Clearing earnings at stake" for money already released, and every new figure is a `MoneyView`. The
raise form is one lede saying what happens to the money, one meta line on the 48 hours and the offer, an
`InputText` (what is disputed, 200), the account `Textarea`, the same evidence `FileUpload`, and
**Raise dispute** (tier 1); after it the same dialog reads the new case — one dialog, never two. An
**Offers** section lists each offer as text (who · share · when · accepted or replaced, then each side's
`MoneyView`, `tabular-nums`, and its note), with **Accept and settle** (filled — the region's one
decision) on the standing offer the other side made; below it, while the viewer may offer, a `Slider`
(0–100 %, step 5) previews both sides' amounts through `disputeOfferSplit` (the TS mirror of the
settlement's arithmetic, from the case's `escrowAmounts` and `feeBp`), an optional note `Textarea`
(1,000) and **Send offer** (secondary outlined). `TicketDisputeFrame` is the board's `dispute` frame on
the ticket chain (`pushTicketDispute`, `core/ticket-view.ts`): it replaces the ticket as the one modal
(§B.10.9), keeps `?tkv=`, and goes back to the ticket on close. `TicketDisputeLine` sits in the ticket
view's Finances tab under the funding line: meta text (`--text-secondary`) and one text `sm` button,
**Raise a dispute** or **View dispute**, shown only where `finance.ticket_dispute_state` offers one —
never a box (§3 gate 6). A board card with a live case wears a **Disputed** `Tag` (`danger`, `subtle`,
rounded — a lifecycle status, derived from the dispute row, §3 gate 7). The `ticketDispute` dev axis
(Auto · None · Raisable) previews the line. Styles: `styles/ticket-view.css` (`tkv-dispute*`),
`styles/session-disputes.css` (`dispute-dlg__split`, `dispute-dlg__offer`).
**The Evidence Vault (PROJECTS EX3).** On a ticket case with a vault, an **Evidence Vault** section
(before the ruling) is one `MetaLine` (`xs`: sealed or copying files · frozen when · `SHA-256` and the
hash's first 12 characters, `tabular-nums`, the full hash as its `title`) and one text link, **Download
the case summary (PDF)** (`/api/finance/disputes/:id/summary.pdf`), never a box (§3 gates 6, 7). The
operator's `DisputeRulingDialog` shows the same section with two links: **Open the raw snapshot** (the
vault's JSON, `/api/finance/disputes/:id/vault`, new tab) and the PDF. The labels are
`disputeVaultFacts` (`@projective/types/finance`).

## `SaleRequestsBlock` + `SaleRequestDialog`

_`features/projects/`, MARKETPLACE SC7._

How a maker
asks to sell work made on a released stage and how the client decides. `SaleRequestsBlock` is the
Overview's aside region "Requests to sell" (server component, `Block` + `pjd-row` links, no card of its
own): one row per stage the viewer may sell from or holds a request on, its state as inline Meta text
(`MetaFacts`: You may ask to sell it · Waiting for the client · Granted · Draft ready · Declined ·
Awaiting your decision · 10 % royalty to you), each a link to `?sell=<stage slug>`; nothing renders
with nothing to show. `SaleRequestDialog` (`islands/`, props `slug`, `sales: ProjectSaleRequests`,
`initialStage`; `Dialog`, `--overlay-w-md`, `visible` a Signal opened on first paint when the URL asks,
`?sell=` dropped with `replaceState` on close) branches on the viewer's side. **The maker**: a title
`InputText`, the delivered files as `Checkbox`es (a file with no whole-file fingerprint is listed, not
offered, with its reason as meta text), a `NumberStepper` for the royalty in % with its meaning as
meta text (none on a shared-ownership stage), a note `Textarea`, and **Send request** (or **Create the
draft**) as the one fill; a waiting request shows its facts and a tier-5 **Withdraw request**; a
granted one links **Open the draft** (`/catalogue/<prd-…>`). **The client**: the request's facts, the
maker's note set off by an inline-start hairline (a quote, not a card), what the royalty means, the
files to grant as `Checkbox`es (all by default) and a scope `Textarea`, then **Grant** (the one fill)
beside a tier-5 **Decline**, which turns the dialog into its own step (an optional reason, **Back** ·
**Decline request**). ⚖️ While grants wait for counsel there is no Grant: an `InlineNotice` says so and
Decline stays. A refusal is an assertive `InlineNotice`; every act re-reads the page on the same
`?sell=`. The `saleRequest` dev axis previews each state. Styles: `styles/sale-requests.css`
(`sale-dlg*`).

## `ProjectCreatePricingFields`

_`features/projects/components/`, Decisions #195, #778._

The Quick-Init create modal's money field: one optional baseline price `NumberInput` (`MONEY_FIELD`,
the currency's own exponent and minor-unit step) whose label and hint follow the format
(`BASELINE_PRICE_LABEL` / `BASELINE_PRICE_HINT`: a per-ticket rate or a whole escrow budget), the
label ending "(optional)", in a `FormControl` with its hint behind the "?" (Decision #305). The
currency is never a control here (Decision #778): the field's note row states it as meta,
`createCurrencyLine` ("Priced in GBP, your account currency." or "…, the linked pipeline's
currency."), read with the field through `aria-describedby`; a price below what it can be funded at
says that instead. Props `format`, `currency` (the account's, or a linked pipeline's), `currencySource`
(`account` · `pipeline`), `amount` (MAJOR units, `null` = unpriced), `onAmountChange`,
`field(key)` (the modal's focus-tracking wrapper, keyed `baselineAmountCents` so a server refusal
lands on its field), `amountStatus` and optional `amountError`, which replaces the note as an error
line. Presentational only — the modal owns state and submits the minor amount with the currency.
Token-only; no styles of its own. Enter in the modal's name field moves to the next field, never
creates (`form-keys.ts`, which skips a label's "?" hint button as a stop).

## The ticket modal's create pane, stage rows and footer

_Decision #414._

A ticket being CREATED
composes its stages in the side pane beside the Details tab — the pipeline list (`TicketStagesTab`,
titled "Stages") drilling into `StageInspector` (`nav="back"`: a ghost back arrow, "All stages") — so
the brief and task list on the left and which stages and each one's settings on the right read in
one view; it has no Stages tab while that pane exists (`stagesInPane`), and its stage count is a
figure, not a way in. A saved ticket keeps Recent activity in the collapsible pane beside Details and
the Stages tab with the inspector beside it (`nav="close"`). Below 900px (`useMediaQuery`, where
`.tkv__side` is hidden) the Stages tab returns on both postures and the inspector replaces the list
inside it. A press on a stage card selects the stage and moves focus into the inspector (one
macrotask later); the selected card is a solid `--surface-2` with its name one weight step heavier
(`--fw-semibold`) — fill and ink only, no leading mark (#330; the `::before` bar is retired,
Decision #425). The Details tab's
stage pills became a `.tkv-stagesum` Meta line (`Name £x · Name £y`, §B.11), omitted beside the
create pane. The inspector states the stage's one **Ticket price** as a `Fact` (Decision #769: nothing on
a ticket changes it), and a stage **Due date**
`DatePicker` sits beneath it with its rule behind "?" (`HintPopover`); it and the meta bar's Due are
withdrawn while the engagement does not allow deadline bonuses (`BoardPage.dueDatesEnabled`, #425).
A read-only field (a locked due date, how a stage runs) keeps the label-over-value
shape of the controls beside it (`.tkc-readout`, `--text-sm`), never a Fact grid. The meta bar's Due reads, rather than offers, the latest stage date on a multi-stage
ticket (`ticketDueMode`). The footer is `TicketFooter`: a leading money-and-metrics group and a
trailing status-and-actions group ordered by `justify-content` (§B.8.6 — the `--spacer` span is
gone), on the panel's `--surface` like `ProjectCreateModal` and `SubmissionReviewModal`, with
**Create ticket** tier 2 `structural`. The scrim (`Backdrop` → `useBackdropPress`), Escape and the ×
all dismiss through one guard that asks before unsaved work is thrown away (`ConfirmDialog`, Keep
editing as the reject); Cancel and Discard changes stay direct. The title field takes the heading's
`--fw-semibold`, and the active tab's count pill a solid `--surface-2` (was a translucent `--primary`
wash, §B.11.6).

## The ticket modal's stage cards

_Decision #420._

The stage pane speaks the Kanban card's language: each stage is a `StageCard` — a solid
`--surface-1` on the region's `--surface`, `--radius-base`, `--elevation-low` resting and
`--elevation-medium` on hover, no outline — whose whole surface is the drag handle and the single
tab stop (#94), with no numbered rail, no grip and no remove button. Its body reads like
`TicketCard`: the name, then one Meta line (`Step n` · due) ending in the price
(`tabular-nums`). Two zones split by one hairline hold the cards: **Included in this ticket**, one
row per step, and **Available project stages**. A step whose stages run in parallel is one row of
side-by-side cards (`.tkc-band`, a `repeat(auto-fit, minmax(10rem, 1fr))` grid that stacks when
narrow) under a Meta label `Step n · In parallel` with a trailing hairline — no container, no tint —
and its cards drop `Step n` from their own line (#425). A pointer drop is read against the pane, not
a target: anywhere below the divider takes the stage out, anywhere above it lands on the step rows
(a row's top / bottom 30% is the seam before / after it, its middle runs the stage in parallel with
that step). A press selects a stage in either zone; Shift+click, a middle click, Shift+Enter and the
card's `+` / `−` add or remove it. That `+` / `−` is a full-height control in a reserved end gutter,
sliding in on hover / focus (`--spring-standard`, static under reduced motion, always shown under
`(hover: none)`), press `scale()` only, not a tab stop. The drag ghost is a `DragOverlay` at
`--elevation-high`. Every card carries one `ActionMenu` — a hover/focus-revealed `…` in its top
corner and the same rows on right-click (#222) — with Configure stage, Move up / down, **Run in
parallel with ▸** (every other included stage; the pick joins this card's step, its old step kept
together), **Run sequentially** (while it shares a step) and Include / Remove from ticket, a refused
row disabled with its reason. The inspector's **Runs** (`SelectButton` Sequentially / In parallel,
then a `MultiSelect` of the stages it runs alongside) sets the same thing. A ticket keeps its last
stage, and a claimed ticket's stages all lock with their reason (#291).
