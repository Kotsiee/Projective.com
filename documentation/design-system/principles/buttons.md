# Buttons

Which of the 90 typed button combinations is right, press feedback and the contrast invariant.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## B.8 Button Usage Policy (merge gate)

`Button` ships **four variants** (`filled` · `outlined` · `text` · `link`) × **seven shared
severities** (`primary` · `secondary` · `success` · `info` · `warning` · `help` · `danger`) × three
sizes, plus two Button-only severities that each allow one variant — `accent` (`filled` only) and
`neutral` (`outlined` only), B.8.1 / B.8.3 — the filled-only `structural` tone (tier 2, B.8.1), and
`raised` / `rounded` / `iconOnly` / `fluid`. That is a large surface, and a large surface without a
policy is how a screen ends up with four equally-loud buttons and no answer to "what do I do here."
The policy is that **the variant is not a taste choice — it is a declaration of interaction
weight**, and weight is a property of the action, not of the designer's mood.

**B.8.1 Variant by interaction weight.**

| Variant | Weight | Use for |
| :-- | :-- | :-- |
| `filled` | The commitment | The **one** action the view exists to complete — Publish, Sign in, Send |
| `outlined` | A real alternative | A second path a user genuinely picks between (Cancel-with-consequence, a secondary create) |
| `text` | Repeated / in-context | Row actions, list affordances, toolbar verbs, the escape hatch (Cancel) |
| `link` | Navigation | Goes somewhere; never mutates |

**The Button Interaction Matrix (owner directive, 2026-10-09, Decision #157).** Weight says how
loud an action is; the matrix says **which fill** a loud action gets, by what the action commits
the person to. A `filled` button takes exactly one of the first three tiers; the last two are the
non-fill weights above, named for the jobs the matrix reserves them for.

| Tier | Fill · ink | Shape | Use for | Examples |
| :-- | :-- | :-- | :-- | :-- |
| **1. Terminal financial / conversion** | `severity="accent"` (Button-only, `filled` only): solid `--accent` · `--on-accent` — the monochrome inversion (§A.1.2, Decision #424) | pill — `rounded` (`--radius-full`) | A commit inside a financial / conversion flow, or the act that starts one | Checkout Pay / Place Order and every checkout commit · the entity-view card's money verb (Buy now · Book session · Reserve seat · Fund Stage 1) · every `/view` conversion dialog's commit (Continue to checkout) · Fund Escrow |
| **2. Primary structural commitment** | `structural` (`filled` only): monochrome inverted, solid `--on-surface` · `--surface` ink (§D.7.7) — the same pair as tier 1 | per surface (§D.7.7: pill) | Commits to structure, not money | Add to project · primary creation triggers (Create project, a create dialog's commit, the pill `LaneCreateButton` a lane outside the six split surfaces keeps) |
| **3. Brand primary** | `severity="primary"`: solid `--primary` · mode-invariant `--on-primary` | the radius ramp (B.8.4) | Major navigation active states (§B.4.2), core workflow commits | Save photo · Attach Selected · profile hero Hire (Decision #183) · a business profile's Message (Decision #244) · a `MiddleLane` footer's primary, as a pill (Decision #782) |
| **4. Neutral outlined** | `severity="neutral" variant="outlined"` (Button-only): `--control-plate` ground · `--control-plate-border` edge · `--on-surface` ink | the radius ramp; icon-only may be a circle (B.8.4) | Utility actions — **mandatory** for them; a structural alternative beside a tier-1 commit | Asset-picker Upload · Show more · Try again · profile media upload · profile Message · Follow · Settings · Share · the entity-view card's Add to basket and cohort waitlist (Decision #424) |
| **5. Ghost / bare** | `text`: transparent · a subtle tonal hover lift; the house ghost is `severity="secondary"`, its label the muted `--secondary-ink` (≥ 4.5:1 on every surface in all four states, PRD-L7), lifting to `--on-surface` on hover and press | the radius ramp | Secondary toolbar tools, escape hatches | Toolbar verbs · Cancel · the basket footer's Checkout pill (B.8.4) · a drawer header's icon-only Save / Share beside Close (Decision #182) |

Tier 2 has no severity of its own: it is the §D.7.7 override `--btn-accent: var(--on-surface);
--btn-on: var(--surface)` on a `filled` Button, which swaps sides with the theme by construction.
The override is spelled `structural`: `<Button structural>` sets `.ui-button--structural`, whose CSS
is exactly that pair, declared after every severity so it wins whatever ramp the Button carries.
`ButtonStructuralTone` types it `filled` only — `structural` with `outlined`, `text` or `link`, or
with the `accent` or `neutral` severity, does not compile. Its hover is the §B.12 zero tonal step
on the border channel: the base ramp blends toward `--on-surface`, which is this fill, so a tonal
step would be a no-op. The press is the shared scale compression. The pair measures **17.14:1**
light / **14.93:1** dark, widening under `data-contrast="high"` (21.00:1 / 19.28:1), and
`theme-engine.test.ts` pins it with the mode-adaptive pairs (≥ 4.5:1 in all four states, ≥ 7:1 in
dark). The pill `LaneCreateButton` wears the same pair (§C.1, Decision #228 (D)); on the six split
surfaces the lane's create is its head's accent icon instead (`presentation="icon"`, Decision
#775), and an empty state's create is tier 3, below.
Since Decision #424 tiers 1 and 2 share one fill — the monochrome inversion — so the tiers are no
longer ranked by hue: tier 1 is the ONE fill of a conversion region and is always a pill (B.8.4),
tier 2 is the one fill of a structural region, and the two never meet in one region (B.8.2). Teal
stays the brand's own navigation and workflow voice (tier 3).

**The tier-1 test, stated once.** Tier 1 is **a commit inside a financial or conversion flow, or
the act that starts one**: every commit of the checkout — Continue, Save details, the Add-card
actions, Pay / Place Order (B.8.4) — the entity-view lane's money verb, which starts a purchase, and
Fund Escrow. The profile's Hire also starts a flow but is held at tier 3 by owner direction
(Decision #183 flag (b)). It is
never borrowed for a commit outside such a flow: a tier-1 "Save" on a settings form teaches the
reader that the commit pill means nothing. Every other statement of tier 1's scope in this document, in
`PRODUCT_SPEC.md` §Visual Identity and in the B.8 gate reads from this sentence. The narrower
reading — tier 1 for the money-moving commit alone (Pay / Place Order, Fund Escrow), with the flow's
other commits in tier 2 — was Decision #157 flag (j), and the owner ruled it the broad way (Decision
#337, ruling E3 D-13): tier 1 marks every act that starts or commits a money flow, everywhere.

**Where tier 1 renders today.** Beyond the checkout (B.8.4) and the entity-view lane's money verb
(§D.7.7):

- the basket summary's **Proceed to Checkout** link (`bsk-summary__cta`) — the act that starts the
  checkout flow;
- the wallet movement dialog (`WalletDialogs.tsx` `MoveDialog`): its **Continue** and its review
  commit — _Fund escrow €X_, _Withdraw €X_, _Transfer €X_, _Split €X_, _Convert £X_ (FBP DB18: the
  margin, rate and rate date are stated in the review before it, every figure a `MoneyView`),
  _Continue to payment_; its review body is `CommitReviewBody` (§C.1, Decision #247). The `/wallet` hero's Top up · Transfer ·
  Withdraw · More pills that open it stay glass under the scoped Wallet exception (#122; ruling E3
  D-13): since Decision #438 they are the one home of every wallet money action and the lane carries
  none, so the dialog's commit is each flow's one tier-1 control (Decision #584);
- a business's Billing module (`/businesses/:h/billing`, Decision #247): ONE **Pay €X** for the
  oldest payable invoice, in the band above the invoice table; every other payable row carries a
  tier-5 **Pay** that opens the same `CommitReview`, whose commit (_Pay €X_, or _Top up the wallet_
  when the wallet does not cover it) is the tier-1 control inside it. The balance band's **Top up**
  (below the floor; it starts the business wallet's top-up and returns to Billing) is tier 1 only
  while no Pay renders, tier 4 beside one — so the page never holds two amber controls;
- the shared `StripeElementPanel`'s **Pay £X** confirm in payment mode — the wallet top-up's card
  step and the `/checkout/payment` card step;
- `FundStageDialog`'s commit — _Fund €X_ from the wallet or _Continue to payment_ (Decision #197);
- `CommitAcceptanceDialog`'s **Accept and fund** (Decision #534); its **Accept and claim** is a
  core-workflow commit, so it stays teal `--primary`;
- `CancelProjectDialog`'s **Settle and cancel** — only when the cancel moves money (a refund or a
  Fair Exit settlement, Decision #467); one that moves nothing is a plain `danger` confirm;
- `PaidRevisionPayDialog`'s **Pay from wallet**, or **Pay by card** when the quote's `walletCovers`
  withholds the wallet (O·WP6; the card path's own commit is the `StripeElementPanel` Pay), and
  `BuyNowModal`'s **Buy now · €X** (Decisions #404, #430);
- the DM context drawer's **Fund escrow & confirm seat** — both the `fund_escrow` link and the
  `confirm_seat` Button;
- the project board footer's **Checkout N** pill (`.brd-rig__action--accent`, a feature-local
  control that takes the accent's zero tonal step and an inset `--on-accent` ring on hover and
  press, B.12.4, Decision #424);
- a business checkout's short-pool **Add money** (`.cko-gate__add`, an anchor in the accent pill's
  classes) — it starts the business wallet's top-up and returns to the checkout (Decision #243). The
  same gate's **Request approval** and its dialog's **Send request** are tier 3: they file a request
  and move no money (Decision #243 (h), ruled by the owner 2026-10-17: the one stated exception to
  "every commit of the checkout" above). Either
  fill is the payment step's commit while it renders: the rail's Buy Now is then not rendered at all
  (`gateTakesCommit`), as for a pending card step (B.8.2), and the rail keeps its pay notice
  (`PayGateNotice`, Decision #431);
- a business's setup step **Add money**, on Home acting as the business (`HomeSetupChecklist`, its
  tone from `setupCtaTone`) — it opens the business wallet's top-up (Decision #248). The console
  Overview no longer draws that checklist: its Readiness Score pill's next step is a text link, never
  a fill (Decision #715). It is tier 1 only
  as the list's ONE fill, the viewer's next step; any other open step's row carries no control, so
  the list never holds two fills or two ambers (`entityChecklist`, unit-tested);
- Settings → Verification & payouts' **Set up payouts** / **Continue setup** — the start of the
  personal Connect account money is transferred to, and only while it is the page's one next step
  (`nextVerificationStep`); otherwise, and as **Update payout details** on a verified account, it
  is tier 4. This widens the tier-1 test above by owner ruling (Decision #225): the identity check
  and a business's KYB on the same page stay tier 3;
- `/admin/ledger`'s `CardRefundDialog` **Refund to card** (FBP MR3, Decision #464) — the operator's
  commit of money going back to a card. The table row's **Refund to card** and the lookup's **Find
  payment** only open the dialog, so they are tier 4;
- `/pricing`'s **Choose {plan}** on the emphasised plan (`PlanCommit`, and a guest's sign-in Choose in
  `PlanColumn`): it starts Stripe Billing Checkout (SBP S4; owner ruling, Decision #619 (a)). Every
  other plan's Choose, **Change plan** and **Manage plan** are tier 4, neutral outlined.

**Commits that stay tier 3 — the "never borrowed" sentence, worked.** Wallet configuration commits
(the payout schedule, recurring-deposit setup, spend request, income smoother, Save card), the
spend-approval **Approve**, **Accept Submission** and **Publish** commit a setting or a workflow
step, not a payment in flight, and keep `severity="primary"`. A business console's Verification
module's one action (_Verify {business}_, _Continue verification_ or _Verify again_) is tier 3 for
the same reason (Decision #242, #225 (A)). A team's or business's **Publish**
(Decision #248) keeps it and never drops to a utility: it is the one filled commit in Settings' page
head (`ConsoleCommit`, since Settings has no header band — Decision #715) on every section while the
entity is a draft (Decision #713 moved a business's off the Overview, whose Readiness Score's Go live
step now links to Settings), and its Lifecycle section says the one-way
consequence beside it. One money-releasing commit, and its
opener, are held non-amber by a component, not by the rule: `ConfirmDialog` / `ConfirmPopup` type `acceptSeverity`
as the shared `Severity`, so _Approve and release_ (`ApproveStageDialog`) cannot take `accent`, and
its opener _Approve Stage_ (`SubmissionActionBar`) stays beside it for consistency (Decision #157
flag (o)). _Book this slot_ (`EventModal`) is no longer a listing's purchase: the schedule leaf it sat
on beside the lane's _Book session_ is retired and `/view/[id]/schedule` 308s to the listing, whose lane
books (Decision #411, superseding flag (q) and S-40). It lives only on `/[handle]/availability`, where
it asks for a discovery call through the call request (`ConsultationModal`) and sells nothing.

**Tier 1 is `<Button severity="accent" rounded>`.** The severity sets the colour only; the pill comes
from `rounded`. `accent` is `filled`-only by type — `ButtonAccentTone` admits only `variant?:
"filled"` — because tier 1 is a FILL: an outlined, text or link accent would be indistinguishable
from `--on-surface` ink and would read as a neutral control, not a commit (Decision #424). A native `<button>` or `<a>` that must carry a ref or an `href` (the profile's Hire,
the basket's Proceed to Checkout, the drawer's fund link) wears the same class set,
`ui-button--accent ui-button--filled ui-button--rounded`, with no local colour overrides.

**Tier 4 is `<Button severity="neutral" variant="outlined">`.** `neutral` is the second Button-only
severity, typed through `ButtonNeutralTone`, which requires `variant: "outlined"` — a neutral
`filled`, `text` or `link` does not compile, because a neutral fill would read as tier 2.
`button.css` sets `.ui-button--neutral { --btn-accent: var(--on-surface); --btn-on: var(--surface) }`
and `.ui-button--neutral.ui-button--outlined { border: var(--fld-bw) solid var(--control-plate-border) }`;
every `outlined` stands on the opaque `--control-plate` (Decision #776, §A.3) and its hover is the
`--tint-soft` lift in `--btn-accent` mixed into that plate, never into `transparent`. **An add
action is tier 4** — "Add question", "Add option", "Add follow-up", a `plus` glyph — never a tier-5
ghost, whose bare rest left it a floating label on a dark surface; `apps/web/utils/control-gates.test.ts`
fails a `text` Button labelled "Add …" or carrying the `plus` glyph. A native element wears
`ui-button--neutral ui-button--outlined` (the profile owner rig's Settings `<a>`). Whether every
`outlined` turns neutral, or only utility actions do while a severity-tinted `outlined` keeps the
weight table's "real alternative" row, is open as flag (l); until it is ruled, utility actions take
the neutral severity and the weight table's `outlined` row is unchanged. The edge is
`--control-plate-border` (`--border-subtle`), used as-is, never re-mixed.

**B.8.2 One filled action per view — and per overlay.** A view's primary action is singular by
definition; the moment there are two, neither is primary and the user reads a fork. The cap counts
**per rendered region a user is deciding within** — a page body, a modal, a drawer, a footer rig
each get one. It does **not** count a `filled` button that is mutually exclusive with another by
render condition (a Publish that swaps to a Pause is one button in two states, not two buttons).

**Right** — `apps/web/features/catalogue/islands/ListingActionRig.island.tsx`: the listing
workspace's footer rig (Decision #304), where exactly one action is `filled` — Publish, icon and
text. Until `publishReadiness` clears it shows a lock, stays focusable but `aria-disabled`, and its
portal `Tooltip` lists what is missing; a press takes the seller to the section that fixes the first
line. Every secondary — Duplicate, Delete (present only while no buyer has engaged, Decision #221),
Archive, and Pause on a live listing — is a tier-4 neutral `outlined` circle with an `aria-label`, a
portal `Tooltip` and `.ui-hit` (§B.8.5). On a published listing the rig holds no fill at all. The save
status — a pip and meta text, with Save now · Retry · Resolve as an underlined text action — sits
at the start, so saving and publishing read together.

**Right** — `apps/web/features/workspaces/components/InviteQueue.tsx:147-236`: four repeated row
actions all `text` (severity distinguishing accept from the rest), and the one utility action
`outlined`. A repeated action is **never** `filled` — a column of filled buttons is a column of
noise, and it makes the row's _content_ the least prominent thing in the row. Two queues fill their
first row's commit and no other; that is logged as a conflict awaiting a ruling (Part F.9).

**Right** — an empty state's create, on every surface (Decision #775). The one control under an
`EmptyState`'s title and line is a tier-3 teal `Button` on the radius ramp, with its glyph: New
listing (Catalogue), New message (Messages), Create a project (Projects), Upload files (Files),
Create a team · Create a business (Teams, Businesses — `tierProps(3)`, `roster-model.ts`). Never
tier 2 there and never `rounded`: the monochrome pill stays the commit of a create dialog and a
conversion rig, so the first thing a new reader is asked to do reads in the brand colour on every
surface. A secondary beside it (New group, Messages) is tier 4.

**Right** — a `MiddleLane` footer (Decision #782, user brief): the teal primary as a **pill**, beside a
`structural` circle for the lane's second job (requests, invitations, a new folder) and a ghost circle
for settings. Left to right: the close toggle, settings, then at the far end the second job and the primary
(Decision #785). It is the one region with two fills. They do not compete, because only the primary carries
words, and the second is an icon-only circle at every width. The pill is this surface's recorded choice
(B.8.4). The rule holds for the footer alone: an `EmptyState`'s create stays on the radius ramp.

**Right** — the workspace roster's one create (`/teams`, `/businesses`; Decisions #245 (k), #789).
Beside the lane, open or closed, the create is the teal primary of the lane's own footer, and the
footer band is the zoom alone. Below `--bp-md` the
frame takes the lane off-canvas, so the band's New becomes the page's tier-3 `<Button>`, or, where
the plan admits none, the band shows the lane's reason as meta text. Beside the collapsed rail, which keeps the create but has no room for the reason, the rig
shows the reason too (`rigLayouts`, `rig-model.ts`). Every layout is in the markup, and the
stylesheet paints one with the frame's own lane query, `@media (max-width: 767px)` copied as
`middle-nav.css` writes it: a `rem` copy would split from the frame's `px` at any browser default
font size but 16px. It is one create in two places, exclusive by render condition: at any width and
any default font size the reader never sees two creates, and never sees none while the plan admits
one.

> **One fill per region, with no hue-ranked exception (Decision #424, retiring #157 (E)).** Decision
> #157 let a terminal commit and a structural commitment both fill one region because amber and
> monochrome ranked them by hue. With tier 1 now the monochrome inversion the two are the SAME fill,
> so the exception is gone: where a region holds a terminal commit and a structural alternative, the
> commit is `<Button severity="accent" variant="filled" rounded>` and the alternative steps down to
> tier 4, `<Button severity="neutral" variant="outlined" rounded>`. The canonical case is the entity
> view's purchase card: the money verb filled, **Add to basket** outlined (§D.7.7). The profile
> action rig's teal **Hire** beside monochrome **Add to project** remains the one owner-directed
> exception scoped to `ProfileRig` (Decision #183 flag (a)), not a precedent; two fills of any other
> pair are the case the cap was written for, and remain a finding.

**Right** — `/checkout/payment` while a card step is pending (`cardStepPending`,
`apps/web/features/checkout/core/card-step.ts`: a `requires_action` result carrying a payment
handoff). The card panel's **Pay £X** is then the only tier-1 commit: the rail's Buy Now block is not
rendered at all, rather than rendered beside it, which also stops a second charge attempt
mid-handoff. Two tier-1 Pay buttons for one payment are the same-colour case, so one of them leaves
the DOM.

**B.8.3 Severity is meaning, never decoration.** Severity encodes what the action _is_ — it is not a
palette. Two rules follow:

- **An irreversible or destructive action takes `severity="danger"`, always.**
  `apps/web/features/workspaces/components/OwnershipTransfer.tsx:120` shipped "Transfer ownership" —
  an irreversible transfer of an entity — styled **identically to a safe primary**. The user's last
  chance to notice was the word "Transfer"; the interface said "this is the normal thing to do
  here." Now `variant="filled" severity="danger"`, a vocabulary the codebase already had and had
  simply not reached for. Read that as the general failure mode: the wrong severity is almost never
  a _misuse_ of the API, it is a _non-use_ of it. This rule and tier 1 of B.8.1 overlap on an
  irreversible but intended money movement — _Approve and release_, _Withdraw_, _Transfer_ — which
  the matrix makes amber; the wallet's movement commits ship as tier 1. Which rule wins is open as
  Decision #157 flag (p); the reading proposed there is that `danger` is for destructive or loss
  actions, and an irreversible financial commit the person intends is tier 1.
- **The destructive fill is the commit; everything that leads to it is `text` (Decision #342).**
  `variant="filled" severity="danger"` is the confirm's accept (`ConfirmDialog` / `ConfirmPopup`
  `acceptSeverity="danger"`, a removal dialog's footer) or a destructive action that commits with no
  confirm and is its region's one fill (B.8.2). The control that OPENS that confirm, and every
  repeated or secondary destructive action, is `variant="text" severity="danger"`: `--danger` ink at
  rest, the `text` variant's danger tint on hover, no border. The ink stays red at rest because a
  hover-only warning does not exist on touch. `outlined` danger is retired: Delete account…, Switch
  to client only, a team's Archive, Report no-show, a member's Remove, the catalogue batch Delete,
  the spend request's Decline and the booking rig's Archive confirm all moved to `text`. A loud
  opener makes the riskiest path on a settings page the most prominent one. The fill belongs to the
  step where the person has already read the consequence. The fill is legal because `--danger` /
  `--on-danger` is the one status ramp held to the filled-control floor: light fill tone 42
  (6.00:1 under white), dark ink tone 10 (7.46:1), and `--danger` ink clears 4.5:1 on every surface
  in all four states. `theme-engine.test.ts` pins all three. `success` / `warning` / `info` keep the
  shared tones (3.17:1 in light), open as Decision #342 flag (a).
- **Do not invent a severity by re-tinting.** The severity pair block (`--x-accent` / `--x-on`) is
  hand-copied across `Button` · `Badge` · `Tag` · `Alert` · `Message` · `Toast`, so a wrong pair
  appears **six times, not once**. `secondary` once paired with `--on-surface` and measured **2.67:1
  light / 1.32:1 dark**; `info` was aliased to `--secondary`, so the generated blue ramp rendered
  nowhere and two severities were visual duplicates. When a severity or ramp changes, all six
  components are in scope for that PR. The rule covers the seven shared severities only: the two
  Button-only rows below exist in `button.css` alone and are not hand-copied anywhere.
- **`accent` and `neutral` are Button-only severities (Decision #157).** Each names a tier of the
  Interaction Matrix (B.8.1) — `accent` the terminal commit (tier 1), `neutral` the utility action
  (tier 4) — not a state, so neither has a meaning on `Badge` · `Tag` · `Alert` · `Message` ·
  `Toast`: an amber tag or alert would borrow tier 1 outside a financial flow and put a fill where
  §B.11.6 forbids one. Neither is in the shared `Severity` union
  (`packages/ui/fields/types/mod.ts`) those five components read; `Button` takes the wider
  `ButtonSeverity` (`Severity | "accent" | "neutral"`), each Button-only member narrowed to its one
  legal variant (`ButtonAccentTone` → `filled`, `ButtonNeutralTone` → `outlined`), and the other five
  severity pair blocks have no row for either. Components that forward a severity to an inner
  `Button` keep the shared type: `ConfirmDialog` / `ConfirmPopup` `acceptSeverity` is `Severity`, so
  a financial commit hosted in one cannot be amber — widening it to `ButtonSeverity` with an
  accept-`rounded` hook is open as Decision #157 flag (o).

**B.8.4 Shape.** `rounded` is the **pill** (`--radius-full`) and is a _shape_, reserved for
chip-like and floating controls; it is deliberately not multiplied by `--radius-scale` (§A.3). Every
other button reads the radius ramp **at its own size** — a `sm` button is not a `lg` button's corner
on a smaller box. `Button` and `ToggleButton` shipped a fixed `--radius-base` at all three sizes,
which is why an `sm` control read visibly rounder than its neighbours. `raised` is a **response**
(hover / drag / active), never a resting state — the same rule §B.9 applies to `Card`. Tier 1 of the
Button Interaction Matrix (B.8.1) is the one place the pill is part of an action's identity rather
than a surface's choice: a tier-1 terminal commit is a pill wherever it renders (Decision #157) —
and since Decision #424, when tier 1 and tier 2 share one fill, the pill is what tells them apart.
Tier 1 does not by itself license `rounded` for any other tier; a pill elsewhere stands on its own
justification — a surface's recorded choice (the §D.7.7 rigs, the §C.1 `LaneCreateButton`) or the
chip-like / floating rule above, under which an icon-only control (a tier-4 Message or Follow
circle) may be round.

> **Scoped exception — the checkout surface (owner-approved, 2026-08-10).** Every CTA and quiet
> action across `/checkout`, `/checkout/details`, `/checkout/payment` and `/checkout/confirmation`
> takes the pill, because the flow's design draws them that way consistently and a single rounded
> rectangle among them reads as a mistake rather than as a distinction. This is a **surface**
> decision, not a relaxation of the rule: the pill still means nothing semantically, it is still not
> multiplied by `--radius-scale`, and it does **not** extend to any other surface (tier 1 of B.8.1
> excepted). A control outside the checkout that wants `rounded` still has to earn it by being
> chip-like or floating. The flow's three dialogs — confirm-and-pay, Save details and Add payment
> method — are inside the exception: their footers pill both the commit and the Back / Cancel escape
> hatch (they took the size-based radius before). Logged in
> root `CLAUDE.md` §8 Decision #70.
>
> **The checkout's commit colour (Decision #153, amended by Decision #157).** Every COMMIT on the
> flow — Continue, Buy Now / Pay, the confirm-and-pay dialog's Pay, Save details and both Add-card
> actions — is `<Button severity="accent" variant="filled" rounded>`: the **global accent pair**
> `--accent` / `--on-accent` (§A.1.2), tier 1 of the Button Interaction Matrix (B.8.1) by the tier-1
> test there — each is a commit inside a financial flow, whether or not that one press moves money
> (flag (j), ruled this broad way by Decision #337, ruling E3 D-13). The basket summary's **Proceed to Checkout** link (`bsk-summary__cta`),
> the act that starts the flow, wears the same class set (`ui-button--accent ui-button--filled
> ui-button--rounded`); it was `ui-button--warning`. The surface's private `--checkout-commit-bg` /
> `-fg` / `-pole` tokens and the `.cko-commit` class are **deleted**; what they proved — a
> commit pair whose label contrast never falls with pressure (§B.12) — moved into the token layer,
> where `theme-engine.test.ts` pins it (the pair itself became the monochrome inversion in Decision
> #424).
> `checkout-commit-tokens.test.ts` is gone with the tokens; `checkout-commit-tier.test.ts`
> (`apps/web/features/checkout/core/`) now covers the markup contract — no private commit token or
> class, no warning-ramp commit, every commit an accent filled pill, and the card-step rule of B.8.2.
> The colour is no longer a checkout exception; the **pill** above still is (Decision #70),
> unchanged.
>
> **The basket footer band defers to the summary card.** On the basket step the band's **Checkout**
> pill is tier 5 ghost — `ui-button--text`, ink `--btn-accent: var(--on-surface)`, no underline —
> not a filled link: it duplicates the summary card's tier-1 commit, and the region holds one fill.
> The band's other ghost actions take the same `--on-surface` ink and hover tint, not `--primary`;
> `danger` toolbar actions keep their hue. The footer rig types its commitment as
> `CtaTier = "accent" | "ghost"`, defaulting to `accent`, so `warning` is no longer a rig commit ramp.
> The band's **Total** yields too (Decision #434): wherever the summary card is a sticky column (the
> rig's `cko-rig` container ≥ 58rem, the same content box `.bsk` measures) the band prints no figure,
> and below that, where the card falls beneath the lines, the band's Total and Checkout keep a
> figure and a route on screen while the reader is in the lines, and each yields while the card's own
> copy is wholly on screen (Decision #747): the Total by `visibility`, keeping the band's height,
> the Checkout by leaving the row. An engagement prints no Subtotal of its own; its rows are one line each
> (checkbox · title and stage · icon-only Save for later / Remove ghost buttons behind portal
> Tooltips, revealed on row hover or focus under `(hover: hover)` · price), and every basket
> thumbnail is a `ProgressiveImage` on the `--radius-base` corner with the kind glyph as its fallback.
> A set-session block's row is titled by how much of it is timed (**2 of 6 sittings scheduled**) and
> lists each chosen time beneath as plain Meta-register text (`Session 1` in `--text-secondary`, the
> time in `--on-surface`, `tabular-nums`), with "4 booked later" among its facts; the checkout rail and
> Buy now (`OrderLines`) state the same count and times. A block is never labelled by its first sitting
> alone (Decision #453).

**B.8.5 Icon-only buttons.** An icon-only button is a control with its label removed, not a control
without one. It must carry **all three**: an `aria-label`, a portal `Tooltip` (§B.6 — never a native
`title`), and a hit target of at least `--fld-hit` (24px, WCAG 2.2 AA 2.5.8) via `.ui-hit` where the
glyph box is smaller. The overlay family shipped close buttons in **four sizes and two shapes** (24
/ 28 / 32 / 36px; `--radius-sm` vs `--radius-full`), the 24px one failing 2.5.8 outright — which is
why the single `--overlay-action-size` now exists (§B.10). The glyph is **not** the hit target
(§B.7.3).

**B.8.6 Action order is fixed.** Secondary and destructive actions lead; the primary is **last in
the inline direction** (rightmost under LtR, and it mirrors for free under `dir="rtl"` because the
row uses logical properties, §A.6). Order is set with `justify-content`, **not** with a spacer —
three modal footers achieved `flex-end` only via an unconditional `flex: 1 1 auto` spacer
(`apps/web/features/projects/styles/ticket-modal.css:331`, `project-create-modal.css:442`,
`submission-review.css:523`), so they were one conditional render away from silently left-aligning
their actions. The ticket modal's is gone: `TicketFooter` orders a leading and a trailing group by
`justify-content` (Decision #414).

> **Merge gate.** A PR is not mergeable if it renders more than one `filled` button in a single
> decision region (other than `ProfileRig`'s owner-directed Hire + Add to project, B.8.2), fills a
> button from outside its Interaction Matrix tier (a tier-1 commit outside a financial / conversion
> flow, B.8.1's tier-1
> test — wallet configuration commits, spend-approval Approve, Accept Submission and Publish stay
> tier 3; a utility action that is not `severity="neutral" variant="outlined"`), puts
> `severity="accent"` or `severity="neutral"` on any component other than `Button`, styles an irreversible action without `severity="danger"`, ships an
> icon-only button lacking `aria-label` + `Tooltip` + a ≥24px target, uses `raised` as a resting
> state, or orders a footer's actions with a spacer instead of `justify-content`.

---

## B.12 Button Feedback & the Contrast Invariant (merge gate)

§B.8 governs **which** button an action gets. This section governs what a button does when a person
actually touches it, and what its label is guaranteed to measure while they are looking at it. The
two belong together because they fail together: a control that does not acknowledge a press invites a
second press, and a control whose label thins out under the cursor is hardest to read in exactly the
moment it is being read.

> **Numbering note.** This is **§B.12**, not §B.11. §B.11 is Anti-Tagification and is referenced by
> name from root `CLAUDE.md` §3 gate 7 and §9, from Part E's "six component laws", and from Part F.
> Renumbering it to make room would have silently redirected five live cross-references.

**B.12.1 Scale-compression baseline.** A pressable control compresses under the pointer:

```css
transform: translateZ(0) scale(var(--btn-press-scale)); /* 0.97 */
transition-duration: var(--dur-press); /* 50ms in; --dur-fast out */
```

Icon-only controls take `--btn-press-scale-icon` (0.92) instead. The deeper step is not decoration:
compression is read **relative to the control's own size**, so 3% off a 96px button is ~3px of travel
while 3% off a 32px square is under a pixel and reads as nothing. The press-in is deliberately shorter
than the release — a press should land under the finger and settle on the way back; equal durations in
both directions read as a twitch. The resting `scale(1)` is **declared**, not implied: a transform
that exists only in `:active` animates from `none`, which is not interpolable with `scale()` in every
engine, and the return then snaps instead of easing.

Reduced motion sets `transform: none !important` under **both** `@media (prefers-reduced-motion:
reduce)` **and** `[data-motion="reduced"]`. These are two different populations — one reads the
operating system, the other is this product's own in-app overlay (§A.5), which a user can set without
touching an OS setting. Zeroing the duration is **not** sufficient, and that is the mistake to avoid:
the token layer already zeroes every `--dur-*` under the media query, which removes the animation but
leaves the compression, so the button still jumps to 97% instantly — which is the motion the setting
was turned on to avoid. The press stays legible through the tonal shift, which is not motion.

**B.12.2 The contrast invariant.** A filled control's label is `--on-<role>` on a `--<role>` fill, the
single most repeated colour relationship in the product. **Every filled pair must measure ≥ 4.5:1 in
every mode and contrast state; a mode-adaptive pair must reach ≥ 7:1 in dark; and the high-contrast
overlay must never narrow a pair.** All three are pinned by test in
`packages/ui/system/core/theme-engine.test.ts` — not asserted in prose, because this relationship
failed silently for months and reading the stylesheet never revealed it.

For a pair free to re-tone per mode, the mechanism is that the role and its `on-` partner must
**straddle mid-tone**. Dark `--primary` / `--on-primary` was once written `fg(55)` / `on(98)` — both
tones _above_ mid — and measured **3.57:1**. Worse, `fgTone` widens a fill upward in dark mode while
`onTone` widens an `on-` role downward, so the two **converged** under `data-contrast="high"` and
measured **1.75:1**: the accessibility setting made the product's most-used control unreadable, the
exact inverse of its job. `--secondary` and `--tertiary` were always written straddled and measure
**7.72:1**, and **14.55:1** under high contrast.

> **The brand pair is exempt from the 7:1 rule, because it is exempt from re-toning.** `--primary` /
> `--on-primary` are mode-invariant by product decision (§A.1.1): one colour in all four states,
> `#007680` on `#ebfdff`, **5.13:1** everywhere. A pair that cannot re-tone cannot straddle in both
> directions, so it is held to the AA floor and to the 3:1 non-text floor against every surface — not
> to AAA. Demanding 7:1 of it would be demanding the thing brand invariance forbids.

> **The accent pair is held to the whole rule — and it is fixed-polarity.** `--accent` /
> `--on-accent` (§A.1.2) re-tones per mode, so unlike the brand pair it owes all three clauses:
> **5.77:1** light, **7.39:1** dark (≥ 7:1), **7.07:1** and **11.63:1** under `data-contrast="high"`
> — wider in both modes, never narrower. Its polarity, however, does not flip with the theme (light
> fill, dark ink, always), so it neither straddles through `fg()` / `on()` nor blends toward
> `--btn-shade`: its widening is written per side, and its hover and press blend toward a
> mode-invariant LIGHT pole (§B.12.4). All four ratios join the pinned set in `theme-engine.test.ts`.

> **Ink is locked at the token layer, never by a literal.** Enforcing the invariant as a hardcoded
> `color: #fff !important` would break **§D.7.7**, the inverted conversion-lane CTA, which is itself a
> merge gate and works by overriding `--btn-on` — and after §A.1.1 it would be wrong on its own terms,
> since the brand ink is a resolved token rather than white. The base rule stays `color:
> var(--btn-on)`; the guarantee lives where it can be measured.

**B.12.3 Zero layout shift.** An interaction may move `transform`, `box-shadow`, `background`,
`border-color` and `color`. It may **not** move `padding`, `margin`, `inset`, `border-width`,
`block-size` or `line-height`. Those resize the box, and a control that resizes on hover drags its
neighbours with it — on a footer rig or a toolbar the whole row reflows under the cursor that is
trying to hit one thing in it. `transform` and `box-shadow` are composited and reserve no space, which
is why they lead the permitted set. A border that appears on hover is the common violation: give it a
resting `transparent` border of the same width and recolour it — which is a real channel, and the one
the brand button spends (§B.12.4).

**B.12.4 Tonal blending, its direction, and when a control cannot afford it.** Hover shifts the fill
by **8%**, active by **12%** — the §B.4 tint ramp (`--tint-soft` → `--tint`) reused rather than
re-invented, so a button's hover reads at the same strength as every other hover in the product.

The blend runs **toward `--btn-shade`** (`--on-surface`), and the direction is load-bearing. Mixing
toward the button's own ink walks both sides of the pair together: measured, a light-mode primary goes
from 5.13:1 at rest to **4.42:1 on hover and 4.12:1 pressed** — under the AA floor, in the state a
reader spends the most time in. `--on-surface` is the pole opposite the _page_, so for any role whose
polarity follows the theme it is also away from the ink, and contrast _rises_ with pressure:
`--secondary` runs 7.72 → 7.91 → 8.00 in dark and 6.13 → 6.69 → 6.99 in light.

**The accent takes the zero step (Decision #424).** Tier 1 is the monochrome inversion (§A.1.2):
its fill IS `--on-surface`, the default pole, so the default blend would be a no-op that reads as a
dead control, and a blend toward any other pole walks the fill toward its own ink. `.ui-button--accent`
therefore carries `--btn-mix-hover` / `--btn-mix-active: 100%` and draws its hover on the border
channel — a 60% `--on-accent` ring at the width the base reserves as `transparent` — exactly as the
structural tone and the brand do; the press is the shared scale compression. Both ratios are
untouched by pressure, at 17.14:1 / 13.83:1 resting (21.00:1 / 17.85:1 under high contrast), and the
fill clears 3:1 on every surface, so the waiver the amber needed (Decision #157 flag (b)) is closed
rather than carried. A feature-local accent control spends the same channel: the project board
footer's `.brd-rig__action--accent` keeps its fill on hover and press and adds an inset `--on-accent`
ring (`box-shadow`, the rig's controls have no border), and the entity view's navigating `CtaLink`
(`a.evp-cta__btn--accent`) does the same.

So the button family has **two pole rules**: `--on-surface` with the 92% / 88% steps for a
theme-following role, and a zero step with the border-channel hover for a fill that has nowhere to
move — the mode-invariant `--primary` (below), the structural tone and the accent.

> **A control with no contrast headroom spends a different channel — it does not spend the last 0.03.**
> The brand fill is mode-invariant (§A.1.1), so the single value it has must be readable under a
> near-white ink *and* findable on a near-black page at once, and in dark it clears both only just:
> 5.13:1 against its ink, **3.05:1** against `--surface-3`. Measured, neither direction is available.
> Darkening toward `--scrim` lifts the label but drops page visibility to 2.69:1 hovered and **2.51:1**
> pressed, under the 3:1 non-text floor. Lightening toward `--on-surface` lifts visibility but drops
> the label to 4.53:1 at 8% and **4.29:1** at 12%. The 8% step passes by 0.03, which is a rounding
> artefact rather than a margin. So `--primary` carries `--btn-mix-hover: 100%` / `--btn-mix-active:
> 100%` — a zero luminance step — and draws its hover on the **border**, a channel with no bearing on
> either ratio, at a width the base already reserves as `transparent` (§B.12.3). The press is carried
> by the scale compression every button shares. The rule this generalises: **when a state cannot be
> afforded in one channel, move it to another; do not shave a floor.**

`filter: brightness()` is **not** an acceptable substitute and was removed from the base button. It is
applied to the rendered element, so it darkens the label and the icon by exactly as much as the fill;
both sides move together, contrast is preserved only by luck, and the result cannot be measured
statically at all, because it depends on whatever the fill happened to resolve to.

> **Merge gate.** A PR is not mergeable if a pressable control gives no press feedback, or gives it by
> a means other than `transform`; if an interaction moves any box-model property; if a hover or active
> state lowers a filled control's label contrast or drops its fill under 3:1 against any surface it can
> sit on; if a filled pair measures below 4.5:1, if a mode-adaptive one measures below 7:1 in dark, or
> if any pair narrows under `data-contrast="high"`; if `--primary`/`--on-primary` differ between any
> two mode/contrast states; if `--accent`/`--on-accent` flips polarity in any state or blends its
> hover or press toward its own ink; or if press feedback survives either reduced-motion channel. The
> light `--accent` fill — **2.42–2.97:1** at rest across `--bg` and `--surface` … `--surface-3`,
> falling to **2.11:1** pressed on `--surface-3`, unchanged under high contrast (§A.1.2) — is a
> logged deviation from the 3:1 clause above and from §B.12.4's no-headroom rule (Decision #157
> flag (b)), not a precedent.
