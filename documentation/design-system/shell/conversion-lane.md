# The conversion lane

The lane is the transaction on every public entity page.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## D.7 The Conversion Lane — public entity view pages (merge gate)

`/view/[entity]` and `/[handle]/view/[item]` are the product's evaluation-and-purchase surface. The
transaction has ONE home on the page — a bounded purchase card in the frame's end column — and the
evaluation has another — a single editorial column — so the two can never disagree about what is
sold or what it costs (Decision #424, ratifying the in-page column `EntityViewPage` has rendered
since September and superseding this section's earlier "no right-hand card" rule).

**D.7.1 The purchase card is the page's END column, sticky and bounded.** At a content width of
**1024px** and up (`@container evp-body`, so the authenticated rail and the guest gutter are both
already paid for) the `.evp-frame` is two tracks: the editorial column, `minmax(0, 1fr)`, and the card,
`--evp-lane-w` (22.5rem / 360px), separated by `--evp-frame-col-gap` (`--space-7`). The listing's
**header spans both tracks** — the top line (Back + the Meta line, D.7.8), then the title, byline and
summary — and the media row and the card **start on the same line** beneath it, so the stage and the
price are both above the fold at 1440 × 900 (Decision #673). The frame, the rails row and the reviews
row are capped at `--evp-page-max-w` — the stage's own maximum + the gap + the card, 1208px — and
centred: at the full content box (Decision #524, which #673 amends) the bounded 800px stage left the
rest of a 1fr column as a void between the media and the card. Prose keeps its own `--evp-measure`
cap inside the column, and the guest header band reserves the card's track from the page's computed
edge (`max(--space-5, (100vw − --evp-page-max-w) / 2)`). A listing with no media keeps the card
beside the header from the first row (`--nomedia`). The card is
`position: sticky` at the shell's pin line (`--evp-pin-top`: the top bar plus `--space-5` signed in,
the guest header band's line for a guest) and is **content-sized: no `max-block-size`, no
`overflow-y: auto`, never an inner scrollbar** — the key terms (Delivery, Revisions, Protection) and
the action stack are always reachable. It is `background: var(--surface-1)`, `border-radius:
var(--radius-xl)`, `padding: var(--space-5)` — a commerce panel, not a boxed region of static content
(§B.9.7). The old objection to a right rail — a fourth track squeezing the media — no longer applies:
the shell lane is not rendered on a listing (`viewLaneFor` returns `null`, D.7.5), so the frame
pays for two tracks, not four. A project's `ProjectLane` takes the same column, the same `.evp-card`
and the same pin line (Decision #523).

**D.7.2 The card IS the transaction, and it carries no identity.** One component (`EntityLane`) in
one place for a signed-in buyer and a guest alike. Its anatomy is fixed, top to bottom:

1. **Price, with the kebab.** The converted local figure through `MoneyView` (`tabular-nums`), which for
   work is the buyer's total with the client's service fee in it, and that fee on a Meta line of its own
   (`ServiceFeeNote`, "Includes £35.00 service fee", Decision #764; a product carries none); the
   creator's original currency beneath it in Meta register (`Listed at £76.99 GBP`, the checkout's own
   words for that figure, Decision #435) — two registers, one
   figure, never two equally weighted numbers; a discount is a third Meta line, never a chip. Every
   SECONDARY action lives behind the overflow kebab at the row's end: _Share listing · Save · Add to
   collection… · Request custom scope_. **There is no identity band** — the creator's avatar, name,
   crest and rating are said once, in the editorial column's byline (D.7.3), and repeating them 200px
   away was the duplication this section exists to forbid.
2. **Stage / seat summary.** A pipeline's or staged one-off's stages as compact quick-jump rows
   (ordinal · name over its floor price · chevron), **capped at four**: a longer run folds the rest
   into one "N more stages" jump into the body's stage ledger, which is what keeps the card bounded. A
   cohort's ONE seat meter (the hero no longer repeats it).
3. **Key terms.** The summary ledger — Delivery, Stage, Format, Revisions, Response, and Protection
   where the format escrows — as inline Meta rows (§B.11.2), one hairline above. **One fact, one
   row** (Decision #673): a session or cohort states its shape from the structured facts
   (`core/lane-terms.ts` — _Sessions · 6 × 45 min_, _Session · 60 min_, _Sessions · 45 min each_)
   in place of the free-text Delivery line and the composed Format line, which said the same thing
   twice in different words; a 1-on-1 block adds _Schedule · Session 1 when you book_ (the rest then
   or after checkout) and an ongoing listing _Schedule · One at a time_. No row states a cadence
   ("fortnightly") — no listing carries one as data. **Protection is the format's own**
   (`protectionFor`): a pipeline _Held in escrow · Fair Exit_ (released as each stage is approved); a
   session _Held in escrow_ (refundable until the notice window before each session — the 24-Hour
   Rule; Fair Exit is a stage mechanism and never a sitting's); a cohort the same, timed from the
   first session. The phone buy bar's shield line is the same protection as one sentence. The
   body's session ledger uses the same shape row, so the card and the body never word it apart.
4. **The action stack — one fill.** Tier 1, the money verb as the accent pill (`<Button
   severity="accent" variant="filled" rounded fluid>`: **Buy now** · **Book session** · **Reserve
   seat** · **Continue** · **Add to projects**); tier 4, **Add to basket** where the listing has a
   basket line (`severity="neutral" variant="outlined" rounded`, Decision #424 — it was a second fill);
   tier 5, **one** ghost, _Message seller_ / _Contact_, the single sanctioned exception to "secondary
   actions live in the kebab" because asking a question is something a buyer does on the way to
   buying. A second ghost action is a finding. **When _Contact me_ is the card's only secondary** —
   no basket line, and a primary that is not the outlined waitlist control — it takes the tier-4
   shape instead, `severity="neutral" variant="outlined" rounded fluid` (`ContactPopover`
   `variant="outlined"`), so the stack reads fill → outline rather than fill → faint text (Decision
   #673). Beside an outlined basket line or waitlist primary it stays the ghost, so two outlined pills
   never compete. _Apply to project_ is tier 3 teal (§D.7.7).
5. **A cohort is never a dead end.** With no cohort enrolling, or the open one full, the primary is
   `join_waitlist` — a tier-4 neutral outlined pill, **Notify me when a cohort opens** / **Join the
   waitlist**, writing `projects.waitlists` through `POST /api/services/waitlist` — with the state
   beside it as a Meta sentence. It replaced a disabled "No cohort open" / "Cohort full" pill that
   looked pressable until read. A group session offers **no custom quote** anywhere (Decision #521):
   no _Request a private cohort_ link, no _Request custom scope_ in the kebab, no quote row in Contact.
6. **Decision #520 amendments.** Helper text — a refused reason, a note, the draft-archive hint, the
   proposal-cost disclosure, the phone bar's escrow note — sits ABOVE the primary it qualifies.
   **Add to projects** opens `PipelineBriefModal` (the `SplitModal` frame: the buyer's requirements
   and the seller's intake on the left, the stages at their own prices with nothing due on the right,
   **Open Projects** as the footer's one primary, which creates the draft with its brief and opens it);
   once a draft exists the primary is **Open project →** with a circular icon-only ghost **Remove
   draft** (`archive-box`, behind the same confirmation) beside it. `CtaButton`'s opt-in `spark` plays a
   one-shot adornment on press — six `--primary` sparks off the pill's edges and an icon nudge,
   `transform` + `opacity` only on `--dur-slow` / `--spring-standard`, removed under both
   reduced-motion channels — reserved for commitment verbs that move no money (Apply to project, Add
   to projects, Open Projects); a money verb never bursts. The lane column is capped at the viewport
   below the pin line, so the commit is never cut off; the project lane keeps its single inner
   scroller.
7. **Decision #521 amendments.** The purchase card is head · body · footer: only `.evp-card__body`
   scrolls, and the footer's action stack stays on screen. A right-click (or the ContextMenu key /
   Shift+F10) anywhere on the card — or the project lane — opens the kebab's rows with the rig's own
   controls above them (`LaneContextMenu`, rows from the CTA mirror, so each runs the rig's handler);
   any highlighted text keeps the browser's menu. In LIGHT mode the tier-1 fill inside `.evp-cta` is
   the brand `--primary` / `--on-primary` pair (`--accent` re-scoped there); dark mode keeps the
   monochrome inversion. Once the reader scrolls past `.evp-frame` — the lane has scrolled off — the
   condensed header band offers, in this order, the contact control as a small tier-5 GHOST button
   (glyph + label, muted ink, a neutral tint on hover — on a service the lane's own `ContactPopover`,
   so it opens the same Contact me panel; Message client on a brief) and then the rig's primary as a
   small filled pill at the band's inline end (`EntityFrameProbe` → `pastFrame`; Decision #524).
   Below 768px the ghost keeps only its glyph, its label visually hidden and offered by a
   `whenTruncated` Tooltip, so the title keeps its room. Before that the band carries none, so the
   transaction is never on screen twice. The media stage is a snap track
   of every gallery item, scrubbed by a mouse drag (`attachDragScroll`: past 5px a press is a drag and
   its click is swallowed) or a swipe, synced with the thumbnails; a click on a still slide opens the
   lightbox, and the zoom glyph is gone. Every form field in `/view` is a `@projective/ui` control
   (`Textarea`, `InputText`, `MoneyInput`, `NumberInput`, `FileUpload`), each with a placeholder — the
   quote's _Rough budget_ shows the listing's current price (`quotePlaceholder`).
8. **Decision #522 amendments.** _Apply to project_ opens `ProjectApplyModal` in the `SplitModal`
   frame: the inputs on the left — the stage as pills (`SelectButton`, the stage's name without its
   order number, its ticket price and open seats as the sub-line), the role, **Apply as** only when the
   viewer has a team to apply as, the cover note — and the chosen opening on the right (`OfferLedger`
   with `applyLedger`). The kebab is an `ActionMenu` (`LaneMenu`), so Save is ONE split row: press it
   to save, or open its submenu to file the listing into a list or a new one; the right-click menu
   shares the model. A cohort's seat meter reads the offer's real remaining seats; the seat field is
   `NumberInput` capped at them, and a count past them is refused at submit, never trimmed. A buyer
   holding several seats sees `SeatShare` in the card body (their seats, who claimed the shared ones,
   Share → one link with Copy and Turn off). The quote dialog asks the seller's own questions under the
   scope (follow-ups open under the answer that reveals them; a number's field and slider move
   together), runs a tighter rhythm (`--sbk-gap-section: var(--space-4)`, collapsed hint rows), and
   states the seller's guide price for the answers in its footer when a question is priced.

**D.7.3 The editorial column is for evaluation.** Everything that helps a reader _decide_ lives in one
column that fills the frame beside the card (Decision #524), its prose capped at the reading measure: the category and format as ONE middot Meta line above the title (never
pills, §B.11.2); the title in the Display register (`--text-3xl`, `--fw-medium`, `--tracking-tight`);
the byline — avatar, name linking to `/@handle`, `VerificationStampBadge`, compact rating, earned
signals as text — the ONLY place the creator is named; the summary; then the full-width **16:10** media
stage (`view-transition-name: ex-hero-media`) with its thumbnail strip beneath; then the body sections,
separated by `--space-7` above an `--text-xs` uppercase section header and `--space-3` below it
(§B.4.1): **What you get** (the unboxed checklist with `--primary` checks, §B.9.8), **Stages & scope**
for a staged listing (hairline rows, expandable inline, never cards), the format's own sections, and
the rails; the reviews follow the frame. It carries **no price and no purchase control** on desktop —
the offer has exactly one home. The earlier 50/50 media-beside-hero split squeezed the text into a
~450px column on a 1440px screen and is gone.

**D.7.4 Below 1024px of content the duty transfers; it does not duplicate.** The card is
`display: none` and a single body-side transactional block (`EntityBuyBar`: price, the seat meter,
the same rig) is revealed **exactly where the card is not**, so the two are mutually exclusive by
`display` and only ever one is in the accessibility tree. Both derive their offer from the same
server-resolved object and their tones from the same `BookingCtaRig`, so they cannot drift. This is
the same pattern as the `/wallet` header switcher (§8 Decision #63): **a duty removed from one region
is re-homed in another, never rendered twice.**
For a restricted (13–17) viewer (Decision #192) the duty is an EXPLANATION, not a transaction: the lane
and the body-side block each hold one unboxed `InlineNotice` ("Buying services and selling work unlock
on your 18th birthday…", `RESTRICTED_REFUSAL`) instead of the price and the Buy / Book / Apply controls
(`RestrictedLaneNotice`, `placement` `lane` | `body`, the body one riding `.evp-buybar`'s
breakpoint) — still one region at a time, and no control that would only be refused (§3 gate 11).

**D.7.5 Resolution is a per-URL slot resolver, and it dispatches on the item's type.**
`viewLaneFor(url, authed)` is a member of the `laneFor` / `middleNavHeaderFor` / `middleNavFooterFor`
/ `checkoutChromeFor` family: pure, synchronous, evaluated by the `(public)` and `[handle]` layouts,
returning `null` for a URL it does not own. It must never be an island — a client-resolved lane
cannot paint on the first SSR byte and would flash an empty rail on every navigation. It dispatches
by the **resolved item type**, not by a query string: an article gets the table of contents as its
shell lane (an article has no transaction); every other archetype — the five commerce bodies and a
project — answers `null`, because its card is the page's own END column (`EntityLane` / `ProjectLane`,
D.7.1), resolved by `EntityViewPage` from the SAME server-resolved offer on the first byte. No
`.ui-middle-nav__lane` is constructed, so the frame pays no shell track for it; `viewOwnsLaneSlot`
tells the `[handle]` layout the view owns the decision even when the answer is `null`.
`?type=` in the URL is presentational SEO only and never decides what renders.

**D.7.6 The scroll-migrated sticky header.** Once the body hero passes under the sticky chrome, the
middle-nav header band reveals a condensed identity: the title (capped at **24ch** with native
truncation), the seller line (avatar · `@handle` · verification crest · compact rating), the
archetype label as unboxed text, and **one contact control**.

Four things about it are rules rather than choices:

- **It carries no purchase control.** `.guest-shell__subheader` is `display: none` at ≤767px while
  `.ui-middle-nav__header` still renders there, so a CTA in this band would exist for a signed-in
  phone user and not for a guest one — and would sit alongside the body transactional block, which
  owns the offer below `--bp-md`. Two primaries on one phone screen is the §D.7.4 duty-transfer
  conflict. Contacting the seller is not a purchase, so the one control here is safe.
- **The reveal is `min-block-size` + `max-block-size`, never `block-size`.** The band sits in the
  frame's grid context, which overrides an explicit height; only the min/max logical constraints are
  honoured. Recorded in `profile-skeleton.css`, verified twice.
- **The band root must carry `.pf-stickyhead`.** That is load-bearing, not cosmetic reuse: the guest
  shell keys its glass underlay, hairline and elevation off the literal selector
  `.guest-shell__subheader:has(.pf-stickyhead[data-condensed="true"])`. A band that drops the class
  renders unstyled for guests **while looking correct when signed in**, which is the worst shape a
  regression can take.
- **The probe measures once on mount, before any event.** A deep link into the middle of a page, a
  restored scroll position, or a throttling environment must still resolve the correct initial state.

**The probe, the signal and the back control are the SHELL's, shared by every surface that registers
a band** (`apps/web/features/shell/{core/migrating-header.ts,hooks/useMigratingHeader.ts,components/MigratingBack.tsx,styles/migrating-back.css}`,
Decision #112). One `headerCondensed` signal and one `useMigratingHeader(anchor)` hook — the entity
view attaches it to its hero (a zero-height sentinel as the hero's last child), the profile to its
hero's action rig — so the two surfaces condense on one rule: the band reveals when the anchor's
bottom edge passes under the line the band itself pins to (measured off the band element, never a
token), leaves one band-height lower in the authenticated frame (the hysteresis below), and never
condenses at all where no band is rendered (a guest phone, whose sub-header is `display: none`) —
which is what lets the page keep its own back control there without a per-shell CSS exception.

**The way out is ONE control with two homes.** `MigratingBack` renders the Explore tree's contextual
`ExploreBackNav` as the page copy (arrow + "Back", in the meta register, near the top of the content
area) and as the band copy (the compact circle, §B.6, with the destination in a portal `Tooltip` +
`aria-label`). The probe's write withdraws the page copy with `visibility` on
`:root[data-header-condensed]` — its box left in place, so nothing shifts on the crossing — in the
same instant `.pf-stickyhead`'s own `visibility` gating reveals the band copy, so a keyboard or
screen-reader user meets exactly one "Back" at every scroll position (§D.7.4 — moved, never
duplicated). **Focus follows the hand-over**: if the copy about to withdraw holds focus, the copy
taking over receives it, with `preventScroll` so the hand-over never moves the page — and it is
deferred one macrotask, because the signal write only QUEUES the band's re-render and a synchronous
`focus()` lands on a band still `visibility: hidden` (measured: focus fell to `<body>`). The band's
box is `inline-size: 100%` of its header container in the authenticated frame with no margin or cap
of its own; the `--space-4` inline inset is the skeleton's content gutter, declared once.

**The profile's band is the one exception to the control rule, and the reason is structural, not a
preference.** `ProfileStickyHeader` (`/[handle]`, Decision #111) carries the hero's own action rig
in its compact size — Hire · Add to project · Message · Follow, or Message · Follow, or Settings ·
Share — because a profile has no body-side transactional block for the duty to transfer to: the
rig IS the hero's, and once it has scrolled away nothing else on the page can open the
conversation or the hire flow. What keeps §B.8.2 whole is the **probe's threshold**: it watches the
rig itself (the shell's `useMigratingHeader`, anchored on the rig), so the band reveals exactly as the rig's bottom edge
passes under the band's pinned line and the two copies of the filled Hire are mutually exclusive
by render condition. The rig is ONE component (`ProfileRig`) rendered twice, its handlers ONE
module (`core/rig-actions.ts`), and its modals are mounted once, in the hero, on shared signals —
a row picked in the band's popover opens the modal a row picked in the hero's would. Two further
facts are load-bearing: **the hysteresis is the band's own height** (in the authenticated frame the
reveal grows the band's grid row and shifts the page beneath it, so a single threshold oscillates —
the rule to leave the condensed state sits one band-height below the rule to enter it; the guest
band is `fixed` and takes a small margin instead); and **secondary text on the glass is
`--on-surface-variant`, never `--text-secondary`** — at the 76% chrome veil over a white tile the
variant measures 4.83:1 in dark and 4.77:1 in light where `--text-secondary` measures 3.59:1 and
3.28:1. On a guest phone the sub-header is not rendered, and the hero's rig scrolls away like any
in-flow control — recorded here, not solved.

**The profile's tab bar is the page's own sticky element and has two states in one box.** In flow it
is a full-width strip: transparent, sharp-cornered, closed by the one hairline the active tab's
underline lands on. Stuck — a small gap (`--space-2`) beneath the band — it becomes a floating
pill of the tabs' own content width: the strip lets go of its hairline while the pill
(`.ui-docktabs__pill`; since Decision #680 the bar is the `DockTabs` primitive, which `/home` reuses)
around the tabs takes chrome glass (a `--surface-1` veil, blur, saturation and hairline, on a
`::before` underlay) plus `--elevation-medium`, and the strip around it passes pointer events
through to the content beneath. The transition moves only `border-color`, `opacity` and
`box-shadow` — no width, padding or height — so it costs no layout and CLS is 0 by construction.
CSS has no `:stuck`, so a zero-height sentinel marks the natural position and the island compares
it against the bar's own computed `top` (the offset lives in the stylesheet and nowhere else),
re-measuring a beat after the band flips because that reveal moves the page with no scroll event.

**The tabs switch in place over server-rendered panels (Decision #689).** `ProfilePanels`
(`features/profile/components/`) renders every section the profile's kind has beneath the bar, one
`.pf-tabpanel__pane[data-pf-panel]` each, all but the active one `hidden` (out of view, the tab
order and the accessibility tree). A tab press in `ProfileTabs` flips those `hidden` attributes,
moves the address with `pushState` and sets the document title. Nothing above the bar re-renders,
so there is no flicker and no layout shift. Fresh Partials stay retired (Decision #52). Each tab is
still a real `<a>`: a modified or middle click opens a new tab, and with no script the press is an
ordinary navigation. Where the reader lands is the pure `core/tab-scroll.ts` `tabSwitchLanding`:
above the bar they stay put; inside the old section they land at the top of the new one, the bar
pinned. A section whose read failed says so in its own panel. `ProfileEmptySection` is the one
visitor empty state ("No experience yet" and the section's sentence), shared by the server
dispatcher and the owner's islands.

**The owner's two modes (Decision #689).** `.pf-scope[data-pf-mode]` is `edit` (the owner's default)
or `preview` (`?preview=1`) from the first byte, and `OwnerBar` moves it with the toggle. Islands
read the same fact through `isOwnerEditing` ⁄ `isOwnerPreview` (`core/profile-state.ts`). Edit mode
draws the pencils and invitations, hides the action rig in the hero and the band, and narrows the
tab bar to Work and Experience. Visitor preview draws the visitor's page. A server-rendered part
that belongs to one mode carries `.pf-owneronly` or `.pf-visitoronly`, which `profile-base.css`
hides in the other mode. A visitor's page has no mode attribute. A prose field (the headline, the
story, a portfolio piece's About) is `InputText` ⁄ `Textarea` with `pf-prosefield`: `--field-px`
of `--space-4`, and a textarea's block padding `--space-3`.

> **On IntersectionObserver.** The obvious implementation is an observer on the hero, and the brief
> that requested this feature named it first. It was built that way and then replaced. In this repo's
> preview harness **neither observer callbacks nor `scroll` events fire** — both are compositor-driven
> and it does not composite — while `scrollY` moves normally, so neither mechanism can be verified
> there. Given two unverifiable options, the shipped one wins: a passive `scroll` listener is what the
> profile and project views already run in production. The observer is the better mechanism and should
> replace this the moment there is somewhere to prove it works; it is not currently a correctness
> question but a verifiability one.

**D.7.7 The action rig: one fill, ranked by tier (Decision #424).**

Two rigs share this idiom and they are not the same rig, so which control takes which tier of the
Button Interaction Matrix (§B.8.1, Decision #157) is stated per control:

| Rig | Control | Tier (§B.8.1) | Treatment |
| :-- | :-- | :-- | :-- |
| Profile hero + band (`ProfileRig`) | **Hire** | 3 · brand (Decision #183) | teal `--primary` pill, white ink |
| Profile hero + band (`ProfileRig`) | **Add to project** — beside Hire or alone | 2 · structural commitment | monochrome inverted pill |
| Profile hero + band (`ProfileRig`) | Seller rig: Message · Follow (a team's Message reaches its owner) | 4 · neutral outlined, icon-only | `neutral` `outlined` circle |
| Profile hero + band (`ProfileRig`) | Team rig, a member who may edit it: Manage team (an `<a>`, Hire's slot) | 4 · neutral outlined (Teams P1) | `neutral` `outlined` pill |
| Profile hero + band (`ProfileRig`) | Buyer rig (client · enterprise): Message · Follow | 4 · neutral outlined | `neutral` `outlined` text pill |
| Profile hero + band (`ProfileRig`) | Business rig: **Message** (reaches the owner) | 3 · brand (Decision #244) | teal `--primary` pill, white ink |
| Profile hero + band (`ProfileRig`) | Business rig: Follow | 4 · neutral outlined, icon-only | `neutral` `outlined` circle |
| Profile hero + band (`ProfileRig`) | Business rig, a member who may edit it: Manage business (an `<a>`) | 4 · neutral outlined | `neutral` `outlined` pill |
| Profile hero + band (`ProfileRig`) | Owner rig: Settings (an `<a>`) · Share | 4 · neutral outlined | `neutral` `outlined` pill |
| Owner's own profile (Decision #439) | A block's pencil (`OwnerEditButton`) · a ledger row's or portfolio tile's Remove | 4 · neutral outlined, icon-only | `neutral` `outlined` circle, revealed on hover or focus under `(hover: hover)`, always on touch |
| Owner's own profile | An inline form's **Save** · a dialog's **Add …** / **Save changes** | 2 · structural commitment | monochrome inverted pill (`pf-edit__save`) |
| Owner's own profile | Cancel · a section's Add a role / Add education / Add a certification / Add work · Display settings · Call settings | 5 · text | `text`, ink (`pf-edit__ghost`) |
| Owner's own profile | The owner bar's Settings, icon-only (Decision #687; opens the Settings modal, or a workspace's Settings as an `<a>`) | 4 · neutral outlined, icon-only | `neutral` `outlined` 40px circle on `--surface-1` + `--hairline` |
| Owner's own profile | The owner bar's Preview toggle, icon-only (Decision #689; `aria-pressed`) | 4 · neutral outlined, icon-only | the same circle; pressed, the monochrome inverted pair (`--on-surface` fill, `--surface` ink) |
| Owner's own profile | An empty block's invitation (`OwnerEmptyBlock`, Decision #687): the whole box opens its editor | 4 · interactive surface | dashed `--hairline-strong-color` box on `--surface-1`, "+ Add" cue |
| Entity-view lane (§D.7.2 item 3) | Primary CTA, non-financial verb (_Apply to project_) | 3 · brand (Decision #183 flag (c)) | teal `--primary` pill |
| Entity-view card (§D.7.2 item 4) | Primary CTA, money verb (_Buy now_ · _Book session_ · _Reserve seat_ …) | 1 · terminal conversion | `--accent` pill (`accent`), monochrome |
| Entity-view card (§D.7.2 item 4) | _Add to basket_ | 4 · neutral outlined (Decision #424) | `neutral` `outlined` pill (`neutral`) |
| Entity-view card (§D.7.2 item 5) | _Notify me when a cohort opens_ / _Join the waitlist_ | 4 · neutral outlined (Decision #424) | `neutral` `outlined` pill (`neutral`) |
| Entity-view card (§D.7.2 item 4) | _Message seller_ / _Contact_ | 5 · ghost | `text` |
| `/view` conversion dialogs | _Continue to checkout_ (scope · brief · session · seat) | 1 · terminal conversion | `--accent` pill (`accent`) |

The entity-view purchase card holds ONE fill: the tier-1 money verb, with Add to basket a tier-4
outlined pill beneath it (§B.8.2). The profile seller rig's teal Hire beside
monochrome Add to project is an owner-directed exception scoped to `ProfileRig` (Decision #183
flag (a)); the client / enterprise buyer rig and the owner rig have no filled control at all —
§B.8.2 caps fills at one and sets no minimum — and the business rig has at most one, its Message,
which a member who may edit the business sees as the tier-4 Manage business link instead, and which
is withheld (Follow then stands alone) when the read names no owner for it to reach (Decision #244;
the business rig's Message is the `Button` `severity="primary" variant="filled"` preset, the same
class set as Hire). A team's editor sees the tier-4 Manage team link in Hire's place, so their rig
keeps one fill — Add to project's monochrome pill — and the team rig withholds its Message icon
when the read names no owner for it to reach (Teams P1; `rigFills` / `rigFor` in
`features/profile/core/profile-model.ts`). Manage team is twice Hire's width, so below the phone cusp
one control per rig gives up its words: the band folds Manage team to a `settings` glyph circle, and
the hero folds Add to project to its `plus` circle (as the band already does) so Manage team keeps
the words the owner header's preview note names; a folded control's label is its accessible name.
The member notice above a business page outsiders cannot
open (`ProfileMemberNotice`) carries no control: BP1's tier-4 link to Settings waits for a Settings
screen that can publish a business or change its visibility (Decision #244 (d)). A TEAM page's
notice carries its tier-4 "Team settings" link (`neutral` `outlined` `sm` pill, an `<a>`) to the
console's Settings, for a `manage_settings` holder, beside the line and wrapping beneath it on a
phone (Teams P1 SPEC 1): Teams C6 (Decision #261) gave the team's Settings screen Publish,
Restore and Visibility, so `SETTINGS_PUBLISHES` in `features/profile/core/profile-model.ts`, the
one switch, reads `team: true`. A business's reads `false`: a draft business publishes from its
Overview since Decision #248, but its Settings is still a placeholder (Decision #261 (c)) and its
visibility has no control (root CLAUDE.md §3.11). The markup per tier: Hire is the bare
`ui-button--primary ui-button--filled ui-button--rounded` class set on a native `<button>` (its
`Popover` needs the ref `Button` does not forward), with no rig-local colour override; Add to project is `ui-button--primary ui-button--filled` plus `.pf-rig__cta--mono`, the
inverted override, wherever it renders; every tier-4 control is the shared
`severity="neutral" variant="outlined"` preset (`ui-button--neutral ui-button--outlined` on the
Settings anchor), the rig keeping only a muted ink for a pressed Follow
(`.pf-rig__cta--neutral[aria-pressed="true"]`). The entity-view card's tones are `CtaButton` /
`CtaLink`'s `CtaTone`: `BookingCtaRig` passes `accent` to a money-verb primary (button and link
forms alike; the button IS `<Button severity="accent" variant="filled">`, so it takes the accent's
zero step and border-channel hover) and `neutral` to Add to basket and to a waitlist primary
(`<Button severity="neutral" variant="outlined">`). Every other `CtaButton` keeps the default teal
`inverted` tone (Decision #183, resolving #157 flag (f)); the `mono` tone was retired with the
basket's fill (Decision #424).

The monochrome fill — the card's money verb (tier 1) and the profile rig's Add to project (tier 2) — is **inverted**: the
page's ink colour as its fill. Expressed as
`--btn-accent: var(--on-surface); --btn-on: var(--surface)` — the inverted-surface idiom the system
already has in `Tooltip` — the pair swaps sides with the theme by construction, so one declaration is
correct in both directions: near-white on near-black in light, near-black on near-white in dark.
The shared spelling of this override is `<Button structural>` (`.ui-button--structural`, §B.8.1),
and `LaneCreateButton` wears the same pair (Decision #228 (D)). The profile rig's `.pf-rig__cta--mono`
override predates it and keeps its own tonal ramp toward `--surface`; the structural tone, the accent
and the lane pill take the zero step with the border-channel hover.

**Measured, because the alternative was not viable.** The inverted pill is **17.14:1** light /
**14.93:1** dark, and it *improves* under `data-contrast="high"` (~20:1 both), so it needs no
accessibility carve-out and is unaffected by the colour-blindness overlays, being achromatic.

**Historical (pre-#183): in the entity-view lane**, the secondary carried the brand teal, and **its
ink was `--surface` too**. (Since Decision #183 the lane's teal is gone and the profile's Hire is
the teal fill, on the mode-invariant `--on-primary`.)
Solid `--primary` with white text measures **5.38:1 in light** (correct, and literally white) but
**3.75:1 in dark**, and the token pair `--on-primary` measures **3.57:1** there. Both then *collapse*
under `data-contrast="high"` in dark — **2.52:1** and **1.75:1** — so the overlay meant to rescue
them makes them unreadable. `--surface` resolves to `#ffffff` in light and `#0b0f0f` in dark, so it
**is** the white text where white works and flips where it does not: 5.38:1 / 5.15:1.

> **Root cause — FIXED at the token layer (§B.12.2).** `theme-engine.ts` set dark
> `--primary: a1.tone(fg(55))` and `--on-primary: a1.tone(on(98))` — both above mid-tone 50, which
> violated the file's own stated invariant that a colour and its `on-` pair must straddle it. Every
> other dark `on-` pair correctly used `on(20)`, and the comment directly above the offending line
> described code that was not there. That is the defect flagged since §8 Decision #64 and routed
> around seven times. It is now resolved a different way: `--primary` and `--on-primary` are
> **mode-invariant** (§A.1.1, product owner 2026-09-07), resolving from raw tone constants in both
> branches, so the pair is `#007680` on `#ebfdff` — **5.13:1** — in light, dark, and both
> high-contrast states. It is pinned by test, so it cannot silently drift back.
>
> The measurements above are therefore **historical**, and the rig's own reasoning survives them
> intact: `--surface` is still the right ink for the brand secondary here, because it is achromatic
> and swaps sides with the theme by construction. What changed is that it is no longer the *only*
> viable choice — a filled `--primary` control elsewhere in the product now clears AA on its own token
> pair in every state, rather than 3.57:1 in dark and 1.75:1 under the overlay.

Geometry (entity-view lane): both pills are `--radius-full`, `--fw-medium`, and **36px** tall. The
profile rig's pills are `--radius-full` too, but take the Button `size` ramp the rig is rendered
at per placement (hero, sticky band), and are not bound by this height. That height is
deliberately OFF the `--fld-h-*` ramp, which steps 32 → 40 → 48 — a compact commit control is neither
of its neighbours. It stays on the ramp's own 4px grid, and if the pattern spreads the ramp should
gain the step rather than each surface re-declaring it.

> **§B.8.2 note.** Only the profile's seller rig renders two solid fills (its buyer and owner rigs
> render none): its teal Hire against monochrome Add to project is an owner-directed exception scoped
> to `ProfileRig` (Decision #183 flag (a)). The entity-view card renders ONE since Decision #424 —
> the amber + monochrome pair it used to carry would now be two identical monochrome fills. Neither
> generalises: any second fill remains a finding on every other surface.

**D.7.8 The canvas is content-first.**

Structured information leads and media follows: the Meta line, title, byline and summary, then the
media stage, then the body. A listing is evaluated by reading, and a gallery-first canvas makes the
reader scroll past pictures to reach the terms. Since Decision #673 the header spans both tracks
(D.7.1) and the Meta line rides the top line beside Back (`.evp-topline`, a breadcrumb of what this
is — _Product · Session · 6 × 45-minute sessions · Mentoring · UX · Design systems_), while the
byline is one middot-separated line (creator · rating · handle · kind · standing). Since Decision
#424 the visual order IS the DOM order — header, media, body, with the card after them — so a keyboard or screen-reader user
reaches the title of the thing they are being asked to buy before a strip of thumbnails, at every
width, with no `order`, no `direction` and no grid-area reversal.

**D.7.9 The cross-sell is Explore's rail, contained.** "More by …", "Similar & recommended" and the
article's "Suggested" sections (`RelatedSection`, `apps/web/features/view/components/RelatedRail.tsx`)
are built from the `/explore` section module, not from `@projective/ui/display`'s `Carousel` (§8
Decision #177, reversing #43's choice). One idiom across Explore and the view page means a reader
learns the drag, the progress separator and the arrows once.

- **Composition.** A section is **one shelf** (Decision #673): `HomeRail` → `RailFrame` with
  `variant="contained"`, every listing card in it as a server-rendered `RailCell` + `EntityCard
  productLayout="fixed"` child, in transactional-first group order. When the shelf holds more than
  one format the rail's own facet chips (`All · Services · Products …`, `RailCell facet`) filter it
  in place — it used to fan out into one labelled block per format, so a creator with one service
  and one product filled two rows, two headings and two empty right-hand halves for two cards.
  Active projects, whose cells are sized to the rail (`ex-rail--projects`), keep a rail of their
  own: the section's rail when they are all it has, otherwise a second rail under `RailHeading
  level={3}`, the section-header register (§A.4), never the same size as the section heading at a
  different weight. "See all" is the module's `action` slot
  (`.ex-viewall.ex-rail__action`) and the heading links to the same place, so the destination
  survives the phone header where the action folds away. The subtitle is `RailFrame` / `HomeGrid`
  `subtitle`, in the Meta register, pulled up to its heading.
- **Contained, not bled.** The track stops at its column; past it is the conversion lane (§D.7.1),
  not the viewport edge. Cells size to the column, never the viewport:
  `--ex-cell-w: clamp(17rem, 30cqi, 19rem)` against `.vw-related { container-type: inline-size }`.
  The floor is the widest service card's kind + delivery row, measured at 269px across the corpus
  ("Direct deliverable · 7-day delivery"). A 14rem floor truncated it in the article's 728px column
  at 1440. 30% of the column leaves the next card peeking at every width, including a 390px phone
  (one 272px card + an 86px peek). The cards are SSR-sized by CSS alone, with no script-measured
  slide widths, so hydration moves nothing.
- **Edge states (all rails, both surfaces).** The arrows are withheld (`visibility`) whenever
  `data-scrollable="false"`. A single-cell rail withholds them from the server render on.
  They are pinned to the trailing edge (`margin-inline-start: auto`), so a phone header without
  its progress track or action does not leave them beside the title. The track carries
  `overscroll-behavior-x: contain`. `useCarousel`'s `atStart` / `atEnd` and
  `pageScroll` read a right-to-left track's negative `scrollLeft` correctly, and the paging glyphs
  flip under `dir="rtl"`.
- **Carriers.** `RailFrame` imports `explore.css` · `explore-home.css` · `rail.css`.
  `ViewStyleAnchor` imports them too, because a cross-sell made only of project grids mounts no rail
  island.

**D.7.10 A project's workspace is not an entity view.** The lane gate governs `/view/[entity]` and
`/[handle]/view/[item]`, where a buyer evaluates an offer. `/projects/[slug]/…` is the participants'
workspace for work already bought, and funding a stage there (Decision #197) is not a listing
purchase: it lives in the stage board's one-line money sentence and opens `FundStageDialog` — never a
sticky column, never a price in the board's header band, and never on `/view`. The `/view` pipeline
lane's **Fund Stage 1** stays what it is, the listing's purchase through checkout. One transaction
still has one home per surface: the stage board offers **Fund stage**, the project board **Fund all**,
never both on one board.

> **Merge gate.** A view-page PR is not mergeable if it introduces a third sticky column, renders a
> price or a purchase control in the main stage on desktop, adds a THIRD fill or a SECOND ghost to
> the lane rig (§D.7.7), promotes any action other than seller contact out of the kebab, duplicates
> the transactional block across two simultaneously-visible regions, puts a purchase control in the
> sticky header band (§D.7.6), flips the canvas columns with `order`/`direction` rather than in the
> DOM (§D.7.8), resolves the lane from an island rather than a URL resolver, or renders a
> recommendation block through anything other than the contained Explore rail module (§D.7.9).
