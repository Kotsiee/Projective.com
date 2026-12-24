# Feedback, overlay and utility components

The `feedback`, `overlay` and `utils` sub-paths of `@projective/ui` (§C.1). Their shared behaviour is §B.10, [`principles/overlays.md`](../principles/overlays.md).

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## `@projective/ui/feedback`

Also here, with no contract beyond their types: `Message` · `Messages` · `Alert` · `Banner` ·
`ProgressBar` · `ProgressSpinner` · `ProgressRing` · `Spinner` · `Loader`.

### `InlineNotice`

The unboxed edge-of-region status line — one sentence in the meta register plus at most one
underlined `Button --link` action, no fill and no border, so a note appended under a list never
reads as one more item in it; `busy` for an in-flight retry; the offline stall notice at the loading
edge of every paginated list is this.

### `SaveStatus`

- An editor footer band's save line, at the band's START: an optional `autoSave` switch
  (`{value: Signal<boolean>, onChange, hint}` — the Tooltip says what the mode does) LEADS so it
  never moves as the sentence changes length, then a `--space-2` state pip (`state` saved · saving ·
  dirty · offline · error · conflict · archived → `--success` · `--primary` · `--text-secondary` ·
  `--warning` · `--danger` · `--outline`, never the only channel), the sentence in the `--text-xs`
  meta register with `tabular-nums` and an ellipsis, and `actions` as underlined `--primary` text
  buttons beside it (Save now · Retry · Resolve · Discard);
- `announce` gives it its own polite live region and hides the ticking visible sentence from AT —
  omit it where the surface reports saves elsewhere. The switch's label is visually hidden below
  620px of the nearest inline-size container.
- Used by the catalogue listing workspace rig (`/catalogue/[id]`, `/teams/:handle/catalogue/[id]`)
  and the project details rig (`/projects/[slug]/details`), so both read alike: "Saved · 2m ago",
  "Unsaved changes", "Offline · not saved".

### `ErrorBoundary`

Contains a client render or lifecycle failure to the subtree that threw: `onError` reports it,
`fallback(error, reset)` replaces it, and the default fallback is an assertive `InlineNotice` with a
"Try again" action that re-mounts the children. Server render errors go to the app `_error` route
instead.

### `Ribbon`

- The viewport-pinned bottom status strip for a fact about the whole SESSION — offline, a
  maintenance window — controlled and network-agnostic, `--on-surface`-on-`--surface` inverted so it
  clears ≥ 14:1 in every theme state by construction;
- enter/exit on `transform`/`opacity`, the closed state `visibility: hidden` after the exit so a
  withdrawn action is out of the tab order; **the box is always mounted — it is the `role="status"`
  live region — and EMPTY while hidden**: its glyph/statement/action are presence-gated
  (`usePresence`, exit grace `--dur-medium`), present only while visible or on the way out, so a
  closed strip paints nothing even before its island-carried stylesheet lands — a hidden strip that
  kept its words relied on CSS timing and painted them as a plain line of text at the bottom of
  every page for the window before the sheet applied;
- while open it writes `:root[data-ribbon="open"]`, which sets `--ribbon-inset` — the room every
  bottom-pinned surface [the middle-nav footer band, bottom toast anchors, the page tail] adds to
  its own offset so it moves WITH the strip rather than under it;
- sits at `--z-nav`, above sticky bands and below every backdrop; stacks above the mobile bottom nav
  when one is present.

### `Toast`

- `position` — nine anchors, each resolved with logical insets so it mirrors under RTL;
  `bottom-start`/`-end` &c. are accepted spellings of the same points; the three bottom anchors
  clear `--ribbon-inset` plus `--toast-inset-block-end`, the height a mounted middle-nav footer band
  publishes, so a bottom toast never covers the chat composer;
- **on a phone every anchor is the top of the screen** (`max-width: 767px`, Decision #809): whatever
  `position` a mount passes, the stack sits under the header, or at the top edge once the header has
  scrolled away, comes down from above its place and leaves the same way, newest nearest the header. It
  is as wide as the screen up to `28rem`, clears the notch, and its Close is 44px square;
- `useToast().show` with an `id` that is already showing renews that toast in place — new content,
  the countdown restarted, announced again — rather than stacking a copy (`upsertToast`), so a
  repeated trigger stays one toast, Decision #685;
- `action` — one link (`label`, `href`) under the text, to what the toast is about. Never the only way to
  get there. The countdown holds while the pointer is over the toast or focus is in it, Decision #792;
- while screen sharing mode is on, `summary`, `detail` and the action's label are drawn through `maskSensitiveText` by
  the stylesheet-free `ToastBody`, so a toast never shows a figure, an email address or a phone
  number, §B.14 item 6.

### `Dialog`

- Its title, like Drawer's, in the §A.4 title register at `--fw-medium` — Teams Z2;
  `footer`/`footerTemplate` — the same pinned, safe-area-padded slot as Drawer's, §B.10.8;
- `role`, `initialFocusRef`, `initialFocus` — `"title"` focuses the dialog's own title, made
  `tabindex="-1"`, for a dialog that opened with no opener (a `?do=` link, a bank's redirect back),
  so it is announced by name and read from its top, `returnFocusRef` — where focus goes on close in
  place of the element focused before it opened, so a dialog with no opener returns to the control
  that opens it (both Decision #584), `labelledBy` — names a templated dialog by its own title
  rather than its whole header region, `backdropIntensity` — `standard` | `heavy`, see the Backdrop
  row.

### `DynamicDialog`

`useDialog()` opens, updates and closes one from anywhere in an island tree; DialogHost, mounted
once near the root, renders every open one.

### `ConfirmDialog`

`role="alertdialog"`, opens on the reject action; ← / → move focus between its two actions, wrapping
and mirrored right-to-left, Home / End jump to either, Enter or Space presses the focused one —
`confirmActionTarget`.

### `ConfirmPopup`

`label`.

### `CommitReview`

- The review step before money moves — `title`, `total` (the figure: a `MoneyView exact` node, or a
  server-formatted string), `rows` (`{label, value, tabular?}` facts as a hairline-separated
  description list: From · To · Balance now · Balance after), `consequence`, then ONE commit:
  `commitLabel` + `onCommit` (async, resolves `null` to close or the reader's sentence for a
  refusal, said inside the review as an assertive `InlineNotice` with the commit relabelled "Try
  again") or `commitHref` (a hand-off commit, an anchor in the amber pill's classes);
- with neither, only a text Close. `role="alertdialog"`, focus opens on the action group so the text
  **Cancel** is the first stop and the tier-1 accent commit the last; nothing dismisses it while the
  commit is in flight; a bottom sheet below `--bp-md`.
- A refusal hands focus back to the commit, now _Try again_, or to the lone Close — the commit was
  disabled in flight, so the browser had dropped focus to the document (`commitReviewRefocusIndex`,
  unit-tested).
- `ConfirmDialog` cannot host it — its accept is never the amber pill, Decision #157 (o). Its body
  is the stylesheet-free **CommitReviewBody** — the wallet's movement dialog composes it in its own
  frame and imports `commit-review.css` itself, never through the barrel's side effect — and the
  actions contract is the pure `commitReviewActions` and the dialog contract the pure
  `commitReviewDialog` (role, initial focus, what dismisses it while sending), all unit-tested.
- Every figure — the total, each `tabular` value's run (`__figure`) and the commit's amount
  (`commitFigure`, rendered by the stylesheet-free **CommitLabel** as a tabular `__commit-figure`
  run after the verb: _Pay_ · _US$640.00_, dropped while it reads "Try again") — is isolated
  left-to-right (§A Figures);
- Screen sharing mode (§B.14 item 7): the body masks a string `total` and `CommitLabel` the commit's
  amount; a row holding an amount is masked by its caller, because a row may also hold a time.
- Decision #247.

### `Drawer`

- Alias Sidebar; `footer` — actions pinned below the scrolling body behind one `--hairline`,
  safe-area padded, rendered by the stylesheet-free `DrawerRegions` so the contract is unit-tested;
  width defaults to `--drawer-w`, §B.10.8;
- `sheet` — the phone's small sheet (§D.3): glass on a `::before` underlay, rounded top corners, a 44px
  Close, as tall as its words up to `85dvb`, clear of the home indicator. `ShellSheet` and every hint on a
  phone are drawn by it, Decision #809;
- told to close, it releases focus, the scroll lock and the page at once and is `inert` while it leaves,
  so it can be opened again mid-exit and turns round from where it is, Decision #805;
- the header basket drawer composes it with the app's `BasketSwitcher` — a grouped `Select` of every
  owner's baskets and lists, each row's subtotal through `MoneyView`, "New list" last, `compact`
  icon-only trigger for the checkout band below `--bp-md` — in `header`, and totals + View all
  baskets + Proceed to Checkout in `footer`, §D.1 / Decision #70(k);
- its "New list" opens the anchored `NewListPopover`, Decision #429.

### `Tooltip`

- A `BodyPortal` micro-popup in the static `--z-tooltip` band, exempt from `useOverlayStack` per
  §B.10.3; `describes={false}` leaves the anchor span without the tooltip's `aria-describedby`, for
  a control that already names the same text through its own and sits in a role that limits its
  children: an ActionMenu row's reason, where a described span would be a child the `menu` may not
  own (WP4, `navigation/core/menu-row-aria.test.ts`);
- **on a phone it is a small sheet from the foot of the screen, never a floating box** (`max-width: 767px`,
  Decision #809). The sheet (`HintSheet`, internal, a `Drawer` with `sheet`) is titled by what the hint is
  about, or is the one line alone when the hint only repeats that name. What opens it depends on what is
  under the thumb (`feedback/core/hint-press.ts`):

  | Under the thumb | Opens it |
  | :-- | :-- |
  | words, a figure, a badge, a `toggleOnPress` button | a tap, or Enter or Space |
  | a control that refuses and has a reason to give | a tap |
  | a working button | press and hold for 600ms; a tap still does the button's job |
  | a link, a field, a label, a slider, a row | nothing: the browser and the row use both gestures |

  A hold ends if the finger moves 10px, the page scrolls or the browser takes the touch, and the lift that
  ends one never presses the button. `ownsHold` is for a control with a hold of its own (the composer's
  microphone). The control's own name must say what it is, since its label no longer appears unasked;
- `toggleOnPress` (Decision #433) adds the touch path — a press on the `<button>` the anchor holds
  opens it at once and pins it until a second press, Escape, blur or a press outside the anchor and
  the panel, hover and leave changing nothing while it is pinned.
- A tooltip never outlives its use (Decision #524): without `toggleOnPress`, a press on the anchor —
  pointer, Enter or Space, read in the capture phase — closes it and keeps it shut until the pointer
  leaves or focus moves on, so a label never hangs over the menu, dialog or new state the press
  produced;
- a pointer move outside the anchor and the panel closes a hover-opened one whose `pointerleave` was
  missed (an anchor re-rendered, hidden or moved under a still pointer), through the same grace an
  `interactive` one keeps;
- and window blur or a hidden tab closes it. A keyboard-focus-opened tooltip is not closed by
  pointer movement (WCAG 1.4.13 persistent). A pinned tooltip pushes its own `escape-stack` layer,
  so Escape closes the tooltip and not the dialog it was opened in;
- a hover tooltip still claims nothing. The panel is `inline-size: max-content` under its `18rem`
  cap, so near a viewport edge it keeps its width and is clamped inside rather than wrapping into
  the space left of its own position.
- An empty `content` closes an open tooltip; `delay` `none` 0ms (the collapsed rail) · `fast` 150ms
  (default) · `slow` 350ms · a number of ms — intent, so it does NOT collapse under reduced motion,
  only the fade does;
- `density` `default` (`--text-xs`, `--space-1`/`--space-3`) | `compact` (`--text-2xs`,
  `--space-px`/`--space-2` — calendar and board utility rigs); `variant` `inverted` (default, the
  `--on-surface`/`--surface` chip) | `surface` (`--surface-3` + `--hairline`);
- `tone` `neutral` | `warning` | `danger` — the filled status pair on inverted, the opaque
  `--*-tint` under `--on-surface` on surface; `shortcut` one chord or alternative chords as
  `<kbd class="ui-tooltip__kbd">` after the label — muted mono meta text (`currentColor` at 65%, no
  box; full ink under either high-contrast channel), drawn ONLY when the reader opted in through
  `<html data-tooltip-shortcuts="on">` (Settings → Keyboard shortcuts, Decision #371; off by
  default), so a label must read whole without its keys and a caller passes `undefined` for a
  shortcut the reader switched off;
- long text wraps in balanced lines within `min(18rem, 100vw − --space-4)`; high contrast adds a
  full `--outline` edge; `interactive` lets the pointer cross onto the panel (WCAG 1.4.13 hoverable)
  with a 150ms grace;
- focus opens it only when `:focus-visible`, so a script moving focus after a click does not flash a
  label; Escape closes it from anywhere while it is up; `whenTruncated` is the full-text reveal that
  replaces a native `title` on an ellipsized label — it opens only while a box inside the anchor
  clips its text (an ellipsis, or a tab label collapsed to its visually-hidden box below 640px),
  measured on each show, and adds `ui-tooltip__anchor--truncate` (`min-inline-size: 0` ·
  `max-inline-size: 100%`, no `overflow: hidden` so a wrapped control keeps its focus ring) so the
  anchor shrinks with its row while the label keeps its own ellipsis;
- wrap the ellipsized element itself, and where the row grew that element (`flex: 1`) move the grow
  onto the anchor (`.row > .ui-tooltip__anchor`); an unbroken filename or hash breaks inside the
  panel (`overflow-wrap: break-word`).

### `ActionCelebration`

- A one-shot spark burst around a control whose action has just COMMITTED — never on press: eight
  `--space-1` dots leave the control's edges and fade on `--spring-snappy` while the control settles
  from a 1.06 lift;
- the wrapper is the anchor, so the control keeps its own box and press feedback; `tone` `primary`
  (beside a filled commit) | `neutral`; decorative and `aria-hidden`, the caller's status text says
  what happened;
- under EITHER reduced-motion channel the dots are not rendered at all. Triggered by
  `useActionCelebration(durationMs?)` → `{active, celebrate()}`, a no-op under reduced motion.
- Used by the catalogue Publish (with a "Published" confirmation) and the profile Follow; Decision #304.

### `Popover`

- Alias OverlayPanel; `label` promotes it to `role="dialog"` — an unnamed dialog announces worse
  than no role; `initialFocusRef` lands focus on a chosen element — a picker opens on its CURRENT
  choice;
- `initialFocusSelf` focuses that element itself even when it is `tabindex="-1"`;
  `restoreFocus={false}` hands focus placement to the owner — the emoji picker returns it to the
  message field's caret, and an outside click leaves it where the click put it;
- under EITHER reduced-motion channel — the OS query or `:root[data-motion="reduced"]` — it appears
  in place with no slide and no fade; `trapFocus={false}` (default `true`) leaves focus with the
  page while a hover preview shows, Decision #698;
- the panel carries `--float-available-h`, the room on the side it opened to, as every other anchored
  panel does. A tall panel caps its `.ui-popover__content` with it and scrolls, or the positioner slides
  it over its own trigger. It is unset on a side named in `allowOverflow`.

### `HintPopover`

- The "?" beside a label: an explanation that may carry a link, which a `Tooltip` may not, on a
  `Popover` with `role="dialog"` through `BodyPortal`; a click toggles it.
- `openOnHover` also previews it after 150ms of mouse hover or on keyboard focus, keeps it open
  while the pointer crosses into the panel, closes it 200ms after the pointer leaves both, and moves
  focus into the panel only once the reader engages it with a click, Decision #698.
- On a phone a press opens the same small sheet a `Tooltip` does, titled with `label`, and nothing
  previews, Decision #809.

### `TopNavigationProgress`

- The 2px `--primary` line pinned to the viewport's top edge at `--z-progress` while a page loads,
  rendering the shared `topLoader` controller — `start()`/`done()`/`track()`/`reset()`,
  `useTopLoader()` — so a page navigation and any island's async transition draw one line;
- revealed after 120ms, a decelerating 12 → 96% trickle, a snap to 100% and a fade, a 12s
  self-completion; mounted once by the app's `NavigationProgressBridge`; §D.11, Decision #672.

### `Skeleton`

- `shape` rect · circle · text, `lines`; `animation` `pulse` · `wave` · **`shimmer`** — a
  `--surface-2` band swept on `transform` across a `--surface-1` block, reversed under RTL, Decision #174;
- every treatment is a static block under EITHER reduced-motion channel; Explore composes it as
  `CardSkeleton` / `ProfileCardSkeleton` / `CardSkeletonGrid({ category })` for the Continue rail
  and an isolated scope's first load, and `ResultsGroupsSkeleton` for the "all" scope's grouped
  rails (the real `.ex-rail` header and `.ex-rail__cell` track, so the cards take the rail's cell
  width): the real card classes, a 16:10 media block (a 16:7 banner under an overlapping avatar on
  the profile scopes), laid out by the feed's own `FeedGrid`, Decision #697.

### `SkeletonRegion`

- The accessible frame for a set of skeletons, Decision #697: an `aria-busy="true"` container, a
  visually hidden `role="status"` label naming the surface (`announce={false}` where a permanently
  mounted live region already speaks), and an `aria-hidden` body laid out with `display: contents`,
  so the surface's own list or grid class on `class` places each placeholder where its row will
  land;
- a text-line skeleton sits INSIDE the real typography element at `height="1em"`, `inline-block`, so
  the swap to content moves nothing; skeletons show only when there is neither server data nor a
  client cache entry.

### `useSkeletonGate`

- The one wait before any skeleton is drawn, Decision #710: `SKELETON_DELAY_MS`, 180ms, so a read
  that settles sooner never paints a placeholder. `useSkeletonGate()` returns
  `{visible, begin(), end()}`: `begin()` where the read starts, `end()` on every settled path, and a
  second `begin()` keeps the first deadline.
- `{ pending }` drives it from a derived loading signal instead, closing the moment that turns
  false; `{ delayMs: 0 }` opens it at once when the skeleton takes over from another placeholder
  already on screen.
- Pair it with a live region that speaks only while `visible` is true. The Partials swap engine
  waits the same `SKELETON_DELAY_MS`.

## `@projective/ui/overlay`

Also here, with no contract beyond their types: `Portal`.

### `Backdrop`

- Dismisses only on a press that starts and ends on the scrim itself, via the exported
  `useBackdropPress` + pure `isDismissPress` — reuse it for any bespoke dismiss surface. A press
  dragged off it is given up; a finger lifting is not (`abandonsPress`), so a tap closes too
  (Decision #806);
- an open scrim takes the pointer itself, so a host may centre its panel in a `pointer-events: none`
  root and the press still lands on the scrim, never on the page beneath; tint/blur fixed by
  `--scrim`/`--scrim-tint`/`--scrim-blur`, no `blur` prop;
- ONE named second tier, `intensity="heavy"` → `--scrim-tint-heavy`/`--scrim-blur-heavy`, chosen by
  what the modal MEANS — "the page beneath cannot be used right now", the offline interstitial —
  never by taste, §B.10.2.

### `useAppModal`

- The app-modal assembly: presence, BodyPortal, the Backdrop press, focus trap, Escape in stack
  order and a modal-band claim, with no layout; `dismissOnBackdrop: false` for a modal holding
  unsaved work, `presence: false` for one with no transition, §B.10.1.
- It replaced `Overlay`, **removed** under Decision #341, ruling E3 Q17: it rendered through the
  in-tree `Portal`, failing §B.10.4, and had zero consumers, so the removal breaks no caller but is
  a breaking change to this copy-paste-portable package.

### `HoverCard`

stack-managed, Escape-dismissable per WCAG 1.4.13.

### `BodyPortal`

Its container leaves `document.body` in the commit that unmounts it and its projected subtree
unmounts a microtask later, never inside the parent's diff, where a nested `render()` throws
signals' "Out-of-order effect" under an untracked unmount.

`slotId` (Decision #804) projects into the element with that id instead of `document.body`, for content a
page gives to chrome drawn above it, such as the phone header's actions. The container then carries
`data-ui-slot-portal`, not `data-ui-portal`: it is not a layer over the page, so the focus trap and the
overlays' rings pass it by. With no such element nothing is drawn.

### `DraggablePopover`

(non-modal draggable/resizable window; a PASSIVE `useOverlayStack` claim that `raise()`s on touch
and never takes `isTop`, §B.10.3) (+ `usePresence`, watchdogged enter). On a folded screen it comes to
rest wholly in one pane, §D.16.

### `MoneyFlowPopover`

The developer money-flow debugger composed ON DraggablePopover — glass on a `::before` underlay, a
four-state capital meter whose segment widths are set from the value and **never animated**, a
purchase → escrow → release → disburse simulator, a balance override, a before/after wallet preview
and an ordered flow trace; **fully controlled, zero fetch, zero money arithmetic** — see the
portability note below.

### the modal STACK

(`createModalStack` + `useFrameState`/`useFrameScroll`/`bindFrameSignal`) — a replace-in-place
router for a chain of modals: only the TOP frame renders, so a ticket → review chain composites ONE
blurred backdrop instead of two, and each frame's live UI state (tab, inputs, scroll offsets) is
held in a deliberately **non-reactive** cache so popping back restores the surface the viewer left
rather than a fresh one (§B.10.9).

## `@projective/ui/utils`

Also here, with no contract beyond their types: `Kbd` · `ScrollTop` · `BlockUI` · `Inplace` ·
`Terminal` · `FocusTrap` · `Defer` · `AnimateOnScroll` · `Ripple`.

### `CommandPalette`

body-portalled at a `modal` stack slot.

### `ScrollArea`

`focusable={false}` drops the viewport's tab stop when its content is itself focusable — a
roving-focus grid such as `PermissionMatrix`.

### `EmptyState`

- `heading` `1 | 2 | 3` renders the title as that heading instead of a `<p>`, looking the same, only
  when the empty state IS the page's subject — the root error page's `<h1>`;
- drawn on its parent's ground with no fill, border or radius, the glyph on a `--surface-2` disc at `--icon-xl` (`--icon-lg` at `sm`, `--icon-md` at `xs`,
  the lane size `LaneEmpty` sets);
- centred on both axes in the space its container gives it, Decision #782: the rest of a flex column
  or row, a grid area, or a block of definite height. A toolbar above it in the same column does not
  push it low. An auto-height block has no spare height, so there it is its content plus padding;
- the description is at most three lines, at `--text-md` capped at `38ch`: one or two short sentences,
  about 115 characters. More is cut off, so write it shorter, and put anything that must be read whole
  (a plan's limit) in the body;
- its title is the title register, `--text-xl` / `--fw-medium` — never heavier, the step from its
  sentence carried by size and ink, §A.4 — Teams R1 visual; an optional body slot, `children`,
  renders in `.ui-empty__body` between the description and the actions at the description's `38ch`
  measure — body text such as a business first run's three points, never a control, BU1;
- the markup is the stylesheet-free `core/empty-state.tsx`, so the slot order is unit-tested.

### `Captcha`

A dumb provider mount; `revealed={false}` keeps the frame out of layout and the accessibility tree
until the provider asks for interaction — Turnstile's `interaction-only`, Decision #447 — and the
caption is an optional `note`, none by default.

### `Obscure`

- Screen sharing mode's one hide, §B.14: `tier` `mask` · `solid` · `blur` · `omit` in the
  `ui-obscure` block; SSR reads `ScreenShareContext` or the host's ambient resolver, an island reads
  the `screenShareActive` store;
- hidden mask/solid/omit content is never rendered, so a child island's props are never serialized;
  `standIn` names the subject an omitted client name leaves, `as="div"` for block content.
- The store, context and `maskFigures` — money in free text as symbol + the fixed run — are reached
  CSS-free through `./utils/screen-share`, with `useMaskFigures()` for a label, `aria-label` or
  screen-reader line that embeds a formatted amount, `useMaskContacts()` for one that embeds an
  email address or phone number (`maskContacts`: "a hidden email address" / "a hidden phone number";
  `maskSensitiveText` does figures and contacts in one pass) and `useHoldToReveal()` for a
  press-and-hold Show;
- Decision #297.

### `RevealHold`

A payment confirmation's press-and-hold Show, ruling (c): its children render through a
`ScreenShareContext` that lifts the mask only while the `eye` Show `Button` is held by a pointer or
Space/Enter; with the mode off it adds no control and never remounts its children.

### `Colour`

- `getContrastForeground(color, { backdrop?, inks? })` → `{ fg, fgMuted, tone, ratio }`, or `null`
  for a colour it cannot read such as a `var()`. It picks white where white beats black, else
  `#111827`, else `#000000`, and never returns an ink under `TEXT_CONTRAST_FLOOR` (4.5:1).
- The muted line is the ink at 85% (white) or 72% (dark) only where that still clears the floor.
  `ensureReadable(tokenInk, fill)` keeps a token ink that passes and replaces one that fails.
- Also exports `contrastRatio`, `relativeLuminance`, `parseCssColor` and `CONTRAST_INKS`. The
  calendar canvas's filled chips and the Availability rule blocks take their ink from it, Decision #698.

## Implementation status: feedback, overlay and utils

- **`feedback`** — Message/Messages/Alert/Banner, InlineNotice (the unboxed edge-of-region status
  line with one underlined text action — the foot of a stalled list), Ribbon (the viewport-pinned
  bottom status strip for a session-wide fact, reserving `--ribbon-inset` for the pinned chrome
  beneath it while open), Toast (+`useToast`), the Dialog family (Dialog/DynamicDialog +
  `useDialog`/ConfirmDialog/ConfirmPopup), Drawer (alias Sidebar, bottom-sheet under `--bp-md`;
  header `actions` at the start, icon-only `tools` before Close at its `--overlay-action-size` and
  muted ink, and `initialFocusRef` focused itself — Decision #182),
  Tooltip (on a phone, the internal HintSheet), Popover (alias OverlayPanel), the top-edge navigation progress line (TopNavigationProgress + the shared `topLoader`, §D.11), and
  the progress/placeholder set (ProgressBar/Spinner/Ring,
  Spinner/Loader, Skeleton).
- **`overlay`** — Portal (in-tree fixed-layer, no `preact/compat`), BodyPortal (a real
  `document.body` DOM portal — still no `preact/compat`, built on Preact core `render` — for
  anchored micro-popups that must escape a transformed ancestor's re-based `position: fixed`; used
  by Tooltip, HoverCard, and ConfirmPopup), Backdrop, `useAppModal` (the app-modal assembly,
  §B.10.1; it replaced the generic controlled Overlay, removed with zero consumers), HoverCard,
  **DraggablePopover** (a non-modal draggable + resizable floating window — Pointer-Events drag with
  viewport clamping, keyboard move, eight resize grips [four edges + four corners, named logically
  `block-start` … `end-end` and sitting just OUTSIDE the frame so they never cover content or the
  body's scrollbar, which is why the panel does not clip with `overflow` and the header/body round
  their own corners; the opposite edge stays anchored so the box never inverts, held to the panel's
  computed `min-*`/`max-*` and the viewport; a start-edge grip also moves the origin and fires
  `onPositionChange` beside `onSizeChange`; the bottom inline-end corner is the one keyboard grip],
  a `--primary` resize cue [one `.ui-resize-cue` element — the resize kit's, `editor/styles/resize.css`,
  shared with every resizable editor (Decision #333) — masked to a 2px ring inside the hairline: the
  target edge or corner solid, its adjacent corners or edges fading to transparent over
  `max(--resize-radius, --space-3)`, held for the whole drag; mirrored with `scaleX(-1)` under
  `:dir(rtl)` like a directional glyph, §A.6],
  `aria-modal="false"`, no backdrop so the page stays interactive; renders through BodyPortal),
  **MoneyFlowPopover** (below), and the `usePresence` enter/exit helper.
- **`utils`** — CommandPalette, Kbd, ScrollArea, ScrollTop, EmptyState, BlockUI, Inplace, Terminal,
  Captcha (dumb mount point), and the directives FocusTrap, Defer, AnimateOnScroll, Ripple.
