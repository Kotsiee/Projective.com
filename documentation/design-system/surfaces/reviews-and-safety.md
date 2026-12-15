# Reviews, reports and the operator desks

Reviews, client trust, reports, blocks, copyright claims and the admin desks.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## `ReviewDialog` + `ReviewReplyThread` + `ReviewsBlock`

_`features/reviews/`, `features/projects/components/overview/`, Decision #487._

How a client reviews what they completed, and how the reviewed side answers. `ReviewsBlock` is the
Overview's aside region "Reviews" (server component, `Block` + `pjd-row` links, no card of its own):
one row per provider the viewer may review — avatar, name, and the state as inline Meta text
(`MetaFacts`: Not reviewed yet · Open until … / Reviewed · Editable until … / Reviewed · Replied /
Review withdrawn / Review window closed …) — each row a link to `?review=<slug>`; nothing renders
while nothing is reviewable. `ReviewDialog` (`islands/`, props `slug`, `items: Reviewable[]`,
`initialOpen`; `Dialog`, 36rem, a bottom sheet below `--bp-md` (`position="bottom"` there, as
`ClientTrustDialog` too); a product review addresses the next buyer and names "its seller" as who
replies, a client review the next freelancer; `visible` a Signal, opened on first
paint when the URL asks, `?review=` dropped with `replaceState` on close) branches on each item's
`reviewStateOf`: **open** and **reviewed** write — a `SelectButton` picker when several providers are
reviewable, `StarRatingInput` (half stars, not clearable), a headline `InputText` (120), the review
`Textarea` (100–5,000) with a tabular counter that says how many characters are still needed —
footer Cancel (tier 5) · **Post review** / **Save changes** (the one fill, teal primary: a core
workflow commit), and for an editable review **Withdraw review** (tier 5, inline-start) which turns
the dialog into its own confirm step (Keep it · **Withdraw review**, `danger`) — one dialog at a time;
**locked** shows the review and its reply under one inline-start hairline and says why it is fixed;
**withdrawn** and **closed** say so; their footer is Close alone. A refusal is the door's sentence in
a `Message` above the footer. `ReviewReplyThread` (`components/`, rendered inside `ReviewsPanel` on
`/view` and `ReviewsList` on `/@handle/reviews`; props `reviewId`, `reply`, `viewer`) is the
reviewed side's one reply under a review — "Reply · <date> · edited" meta line, body at `--measure`,
set off by one inline-start hairline, never boxed — and the viewer's tier-5 text actions: **Reply**
or **Edit reply** (for whoever answers for the target; an inline composer: `Textarea` 1,000, tabular
counter, Cancel · **Post reply** / **Save reply**) and **Edit review** (the author's link to the
dialog). It renders nothing for a guest on an unreplied review. Model: `core/review-client.ts` (the
one fetch), `core/review-state-sim.ts` (the `reviewState` dev axis, `pj.dev.review-state`). Styles:
`styles/reviews.css` (`rv-thread*`, `rv-reply*`, `rv-composer*`, `rv-dialog*`). Since Decision #486 a
provider reviews the client back from the same block and dialog (the lead names the Client Trust
Score), and a review still blind says so: "Hidden until they review you" in the block's Meta line and
"Nobody reads it once … reviews you too, or on …" in the dialog.

## `ClientTrustDialog`

_`features/reviews/components/`, Decision #486 (C)._

The Informed Consent before a freelancer applies to, asks through an invite link to join, or accepts
a hire on a warned client's project. A `Dialog` (32rem, a bottom sheet below `--bp-md`, `visible`
the module Signal `clientTrustOpen`) stating the Client Trust Score in the display register
(`--text-3xl`, `--fw-medium`, tabular, no container) with its unit, a `MetaLine` (N reviews from
freelancers · Warned below 3.00), one lead sentence, an underlined "Read this client's reviews"
link, and a note that the acknowledgement is recorded per project. Footer Cancel (tier 5) ·
**Acknowledge and continue** (the one fill, teal primary). Driven by `core/client-trust.ts`
(`ensureClientTrustConsent(project)` → opens it only for a warned, unacknowledged client and
resolves when it closes; the caller opens its own dialog only after, so one dialog shows at a time;
the messaging slide-over closes first below 1280px). Rendered by `ProjectApplyModal`,
`ConversationContextPanel`, `InviteLinkLanding` and `EmailInvitationLanding`. Dev axis `clientTrust`
(`data-dev-client-trust="warned"`). Styles: `styles/reviews.css` (`ct-dialog*`).

## `DisputeDesk` + `DisputeRulingDialog`

_`features/admin/`, Decision #212._

The platform operator's
dispute desk at `/admin/disputes` — rendered only for `security.is_admin()` (the controller 404s
anyone else, so no ruling control ever reaches a non-operator, §3 gate 11). `DisputeDesk`
(`islands/`, props `initial: DisputeQueue`, `preview`) is a page, not a card (§3 gate 6): the display
title with a meta-register lede and a text **Refresh** (it re-reads `GET /api/finance/disputes`), a
warning `Message` while any review is overdue, a `TabMenu` (tablist mode, one `tabpanel`) — Under
review · Awaiting response · Open · All live, each with the server's count as its badge (a count, §3
gate 7) — then one hairline-separated row per case, oldest-due first: the case title (the sitting,
else the engagement, else the purchase on a product case, FBP DB21), one `--text-secondary` meta line (claimant v. respondent · the held amount,
`tabular-nums` · the deadline that applies: ruling due / ruling overdue since / response due /
raised), the claim reason clamped to two lines, a meta evidence count, and a secondary outlined `sm`
**Review**. A row carries a lifecycle `Tag` only on All live (elsewhere the tab already says it) and a
danger **Overdue** `Tag` when the review SLA has passed (a required disclosure). An empty tab is an
`EmptyState` (`sm`). Below `--bp-md` rows stack with the button full-width. `DisputeRulingDialog`
(`components/`, `Dialog` 40rem; props `open: Signal<boolean>`, `item`, `onRuled`) reads the case
(`GET /api/finance/disputes/:id`): the status `Tag` (+ **Overdue**) and an operator sentence, a `dl` of
facts (claimant · provider · session · payment held · raised · response due · under review since ·
ruling due), the attendance-audit line, a ticket case's Evidence Vault line and links (PROJECTS EX3),
the claim and every statement with its evidence links
(`/api/media/proxy/:id`), then — while `canResolve` — the ruling form: a `SelectButton` (Pay the
provider · Refund the attendee · Split; on a product case Pay the seller · Refund the buyer, never
Split, `outcomesFor`) with a one-line hint, a `NumberInput` for the provider's share
in % (0.01–99.99, sent as basis points) on a split, a `Textarea` (2,000) for the reasons both parties
read, the form's first problem as meta text, and **Record ruling**, which opens an in-place confirm
(warning `Message` naming what moves and that it is final, **Back** · danger **Confirm ruling**). A
refusal stays beside the form; a ruling closes the dialog, states the server's notice and re-reads
the queue. The island does no money math: amounts are server-formatted. The `operatorDesk` dev axis
renders sample cases (`previewQueue` / `previewCase`, never fetched; a ruling still meets the
database's refusal). Model: `core/dispute-desk.ts` (tabs, counts, names, deadlines, the form's
validity mirroring `DisputeResolveInputSchema`, the preview). Styles: `styles/dispute-desk.css`
(`ddesk*`, `ddesk-row*`, `ddesk-dlg*`).

## `ReportsDesk` + `ResolveReportDialog`

_`features/admin/`, T&S R3, Decision #632._

The reviewer desk at
`/admin/reports`, built on the dispute desk's frame: rendered only for `security.is_admin()` (the
controller 404s anyone else). `ReportsDesk` (`islands/`, props `initial: ReportDeskQueue`, `preview`)
is a page, not a card: the display title, a meta lede, a text **Refresh**, a danger `Message` while a
child-safety report waits (a required disclosure), a `TabMenu` Pending · Actioned · Dismissed with the
server's counts as badges, and two `sm` `Select`s filtering by source and by detector (each re-reads the
queue). One hairline-separated row per report: a danger **Child safety** `Tag` on a pending child-safety
report only, the reason as the title, then `--text-secondary` meta lines (where it came from, what it
names, how long ago · the author and their record · when it was resolved) and a neutral outlined `sm`
**Review** (**Open** once resolved). `ResolveReportDialog` (`components/`, `Dialog` 40rem; props `open`,
`item`, `defaults`, `max`, `onResolved`): the origin line, a child-safety danger `Message`, the frozen
evidence as a `dl` (a row's text, or a finding's categories, scores and ids), a neutral outlined
**Open what it names** (the audited `ops.read_report_subject` read, rendered as plain text), the
author and their record, the reporter for the operator only, and while pending the decision: a
`SelectButton` (Dismiss — no violation · Action — violation verified), on Action two `NumberInput`s
(Standing points, lapse in days; started from the reason's default, capped by the dial) with the effect
sentence, a `Textarea` (2,000) for the notes, the form's first problem as meta text and **Record
decision**, which opens an in-place confirm (warning `Message` saying what happens and who is told;
**Back** · **Confirm and penalise** (danger) or **Confirm dismissal**). One filled button at a time. A
resolved report shows its outcome `Tag`, when and the notes. The `reportsDesk` dev axis renders sample
reports (`previewReportQueue`; a decision still meets the database's refusal). Model:
`core/reports-desk.ts`; client: `core/ReportsDeskService.ts`. Styles: `styles/reports-desk.css`
(`rdesk*`, `rdesk-row*`, `rdesk-dlg*`).

## `ReportDialog` + `ReportButton`

_`features/reports/`, T&S R2, Decision #635._

The one way a person reports something. `ReportDialog` (`components/`, `Dialog` 32rem centred, a
bottom sheet under `--bp-md`; props `open: Signal<boolean>`,
`subject: { subjectType, subjectId } | null`): a lede naming the subject ("What's wrong with this
message?") that also says a reviewer looks at every report and the reported person is never told who
reported them, a danger `Message` for a refusal (the sentence for the server's 401 · 404 · 429 ·
503), and a vertical `RadioGroup` of the closed person reasons (`REPORT_REASON_LABELS` over
`PERSON_REPORT_REASONS`, #533), labelled by the lede. No note: the client sends only the subject and
a reason. Footer: a text **Cancel** and the one filled **Send report**, disabled until a reason is
chosen. Filed (or already reported, the server's 409) it says so as a `role="status"` lede with a
meta line (a notice follows the review; nobody is told who reported) and **Done**. `ReportButton`
(`islands/`, props `subjectType`, `subjectId`, `placement` `inline` | `foot`) is a secondary text
`sm` **Report** with the `flag` icon, its `aria-label` naming the subject; `foot` is its own
end-aligned row at the end of a page. It carries no person's id: the caller renders it only when
`canReport` (signed in, not the author) holds where the author is known. Entry points: **Report
message** in `MessageActions` and `MessageContextMenu` (the feed's `FlagIcon`, on someone else's
message that still has its content; `/messages`, project rooms and the pop-out chat), a
`ReportButton` in the submissions crumb bar beside the workflow actions, **Report file** in the
files hub's row menu, the details panel's icon row (`InspectPanel`) and the inspector page's tools
(`access: member` only; `canReportFile` keeps it off a file the viewer owns or manages and off a
drive file), a `foot` line on a person's profile and at the end of a `/view` item's own content (a
service, a product's listing, a project; never in a preview or a simulation), and a text **Report**
in `ReviewReplyThread`'s actions row. Model: `core/report-form.ts` (the nouns, the options,
`canReport`, `canReportFile`, the refusal sentences); client: `core/ReportClient.ts`. Styles:
`styles/report-dialog.css` (`rpt-dlg*`, `rpt-entry`, `rpt-entry--foot`).

## `BlockDialog`, `BlockButton`, `BlockedPeopleList` and `ProfileMoreMenu`

_`features/blocks/`, `features/profile/components/`, Decision #749, PJ-78._

The one way a person blocks or unblocks
another. `BlockDialog` (`components/`, `Dialog` 32rem centred, a bottom sheet under `--bp-md`; props
`open: Signal<boolean>`, `target: { handle, name } | null`, `action: "block" | "unblock"`, `onDone`):
for a block, a lede saying what stops, both ways, and a meta line saying what is removed, what carries
on and that the other person is not told; for an unblock, that contact reopens and that removed files
and follows do not come back. A danger `Message` for a refusal. Footer: a text **Cancel** and the one
filled **Block** (`danger`) or **Unblock** (`primary`). Done, a `role="status"` lede with the server's
sentence, a meta line and **Done**; the done state keeps what landed, so the opener's flip cannot
relabel it. `BlockButton` (`islands/`, props `handle`, `name`, `blocked`) is a secondary text `sm`
**Block** / **Unblock** with the `user-minus` icon beside `ReportButton` in a person's profile foot
(`blk-foot`, one end-aligned row). `ProfileMoreMenu` (props `block`, `userId`, `size`) is the profile
rig's last control, an icon-only outlined `kebab-horizontal` trigger (tooltip "More") opening an
`ActionMenu` with **Report profile** and **Block {name}** (danger) / **Unblock {name}**; the rig renders
it in the hero and in the sticky header band, for a signed-in visitor of another person's profile only.
`ConversationMenu` gains the same row for a 1-1 conversation (`blockCounterpart`), shown once the
viewer's blocks have loaded (the trigger loads them on approach). `BlockedPeopleList` is Settings →
Privacy's Blocked people: one row per person (an `sm` `Avatar`, the name linking to the profile, a
`--text-secondary` meta line "@handle · Blocked 3 Dec 2026" in `tabular-nums`, an outlined `sm`
**Unblock**), rows divided by one hairline, never boxed; empty, a plain line. Shared state:
`core/blocks-store.ts` (the viewer's own blocks only); client `core/BlocksClient.ts`. Styles:
`styles/blocks.css` (`blk-dlg*`, `blk-foot`, `blk-entry`, `blk-list*`).

## Copyright claims

**Copyright claims: `CopyrightNoticeForm`, `TakedownNotice` + `CounterNoticeDialog`, and the desk's
Copyright claim section (MARKETPLACE SC8, Decision #496).** `CopyrightNoticeForm` (`features/legal/
islands/`, prop `listing`) is the public form at `/legal/notice`, inside the legal reading frame
(`WorkspaceFrame`): four groups separated by spacing alone, each headed by the section-header register
(The listing · You · The work · Statements; no box, §B.4) — `FormControl`-wrapped `InputText` /
`Textarea` fields with inline hints, a `SelectButton` (I own the work · I act for the owner), three
`Checkbox` statements and a typed signature — a danger `Message` for a refusal, each field's own
sentence under it, the lazy Turnstile widget (action `notice`, armed on first focus as the newsletter's),
and one filled **Send notice** (full width under `--bp-md`); sent, a `role="status"` heading, lede and
meta line say what happens next. Model and client: `notice/core/notice-form.ts`; styles
`styles/notice.css` (`lgl-notice*`). `TakedownNotice` (`features/catalogue/components/edit/`, props
`slug`, `takedown`) heads a held listing's Edit canvas: a warning `Message` with the title, the
reviewer's reason, a `--text-secondary` meta line (off sale since · it stays paused until a reviewer
lifts the hold · counter-notice sent, tabular figures) and, while the claim is pending and unanswered,
a neutral outlined `sm` **Send a counter-notice**. `CounterNoticeDialog` (`Dialog` 36rem, a bottom
sheet on a phone; props `open`, `slug`, `onSent`): a lede saying the claimant gets a copy, a danger
`Message` for a refusal, name, postal address, why (`Textarea`), two `Checkbox` statements, a typed
signature; a text **Cancel** and the one filled **Send counter-notice**. Styles in
`styles/edit-sections.css` (`cat-takedown*`, `cat-counter*`). In `ResolveReportDialog`, a copyright
claim about a listing or service adds a **Copyright claim** section: the repeat counts as one meta line
(the creator's and the workspace's upheld claims, "shown only"), the notice as a `dl`, the hold (when,
the listing's status, the reason) and the seller's counter-notice as a `dl`, then a `Textarea` and one
button — a filled danger **Take the listing down** while the claim is pending and no hold stands, or a
neutral outlined **Lift the hold** while one does; the Decision section keeps its own filled control.
The `reportsDesk` preview carries a claim sample with a hold, a counter-notice and both counts.

## `CardRefundDialog` + the Unledgered payments section

_`features/admin/`, FBP MR3, Decision #464._

The one money act on `/admin/ledger` (`LedgerHealth` island). The section is a `MetaLine` (how many
payments await reconciliation · how many are refundable to card), a `DataTable` (the problem in
words with the payment's short id · purpose · wallet as its secondary line; Received, Refunded or
asked and Left to refund as `MoneyView exact`; a tier-4 neutral outlined `sm` **Refund to card**, or
meta text "Chargeback open" / "Nothing left" in its place), and a lookup form (`InputText` for a
payment id or `pi_…`, a tier-4 **Find payment**, disabled until the reference is well-formed) for a
top-up support agrees to return. One dialog at a time, replaced in place: `CardRefundDialog`
(`components/`, `Dialog` 34rem, a bottom sheet below `--bp-md`; props `open: Signal<boolean>`,
`payment`, `onRefunded`) reads `GET /api/finance/payments/:id/refund`: a meta line (payment ·
problem · case · settled), a `dl` of three figures (Stripe received · refunded or asked · left to
refund), the payment's refunds as rows (a lifecycle `Tag` · `MoneyView` · who, when, why as meta),
then the form: `MoneyInput` defaulting to the whole of what is left (capped at it), a required
`Textarea` reason (500), the wallet effect as a sentence with inline `MoneyView`s ("Takes £X back
from @owner; £Y would be a platform loss", or that nothing is taken when the ledger never credited
it), and ONE tier-1 accent rounded **Refund to card**, disabled with its first problem as meta text
(`refundProblem`, which mirrors the door, the stale sign-in included). A refusal stays beside the
form; success closes the dialog and the section states the server's notice. The island does no money
math beyond the effect preview (`cardRefundEffect`, `@projective/types/finance`, unit-tested). No
dev axis: the section renders only for an operator, and nothing in it is simulated. Model:
`core/ledger-health.ts` (`unledgeredProblem`, `refundStatus`, `walletLabel`, `refundProblem`,
`canRefund`); client: `core/CardRefundClient.ts`. Styles: `styles/ledger-health.css`
(`ledger-lookup*`, `crf-dlg*`).
