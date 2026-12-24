# Overlays

The contract every popover, dialog, drawer, menu and toast keeps. The components are in [`components/feedback-overlay-utils.md`](../components/feedback-overlay-utils.md).

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## B.10 Overlay Family Contract (merge gate)

A consistency audit of the twelve overlay siblings scored the family **21/40** and found it was not
a family: **five radii**, **two separator token families**, **six scrim recipes**, **seven ad-hoc
dialog widths**, **six right-drawer widths**, **five header-density systems** (bar heights running
~40→64px within one behavioural class), and **zero adoption of the type ramp** — `grep` for
`--text-*`/`--fw-*`/`--leading-*` across all fourteen sheets returned nothing. Border presence was
_inverted by layer_: every package panel had a full four-sided border, every app modal panel had
none, so the same role read bordered or borderless depending on who built it. This section makes the
family one object.

**B.10.1 Two tiers, two geometries.** Every overlay resolves to one of two tiers, and the tier fixes
the geometry:

| Tier | Members | Radius | Seam |
| :-- | :-- | :-- | :-- |
| **Anchored / system** | Popover, Tooltip, ConfirmPopup, Toast, Message, Alert, HoverCard | `--overlay-radius-sm` | `--hairline` |
| **Workspace** | Dialog, Drawer sheet, DraggablePopover, the app modals | `--overlay-radius-lg` | `--hairline` |

Size comes from `--overlay-w-sm/md/lg/xl/full` and `--overlay-h-md/lg`, **each carrying a viewport
term** (`vi` across, `dvb` down, §C.3) so a panel can never exceed the window — the old `attachment-modal.css` shipped
`block-size: min(860px, 100%)` with no viewport term and stood taller than an 800px laptop window
(the rebuilt preview modal is `--overlay-w-full` × `--overlay-h-lg`, Decision #162; below `--bp-md`
it goes fullscreen at `100dvb` with radius 0, a scoped and flagged exception to this token set on
the #161(C) inspector precedent — Decision #162 flag (e)).
`--drawer-w`/`--drawer-h` are the drawer's, and the Drawer now actually consumes them (it hardcoded
`min(22rem, 92vw)` while orphaning the defined token). **Seams are `--hairline` everywhere** — the
package layer drew them with opaque `--border-subtle` and the app layer with `--hairline` (20%
alpha) for the same job; `draggable-popover.css` used **both, in one component**. `.ui-dialog__body`
reads `--measure` (§A.4); without it a 48rem dialog rendered body prose at ~76ch.

**The app modals share one assembly, `useAppModal`** (Decision #341, ruling E3 Q17). An app modal
is a workspace-tier panel with a layout of its own rather than a `Dialog`: the ticket,
submission-review, event, asset-picker, drive, share, pre-submit, project-create, preview and
lightbox modals. Each keeps its markup and its stylesheet.
`useAppModal({ open, onClose, label | labelledBy, initialFocus?, returnFocus? })`
supplies the plumbing they used to assemble by hand: `usePresence`, `BodyPortal` (§B.10.4), the
`Backdrop` props (the press is `useBackdropPress`, §B.10.2), `useFocusTrap`, `useDismiss` and a
`useOverlayStack` claim. It returns the mount flag, the presence state, the stack claim (its
`zIndex` and `isTop`), the portal, the backdrop props and the panel's `ref`, `role="dialog"`,
`aria-modal` and label. Two rules are fixed, so no modal can get them wrong: the claim is in the
modal band (§B.10.3), so Escape closes the innermost layer first; and a pointer outside the panel
never dismisses, only a whole press on the scrim does. `dismissOnBackdrop: false` turns the scrim
press off for a modal holding unsaved work (an event being created, a picker with a selection),
and `presence: false` mounts a modal that has no transition (the ticket, whose host mounts it
only while it is open). The lightbox draws no scrim, so it spreads no backdrop props.

**B.10.2 The scrim is one recipe, and it is not the caller's choice.** `--scrim` (the darkest
neutral in **both** themes) at a per-theme `--scrim-tint`, `--on-scrim` for anything drawn on top,
blurred by the single `--scrim-blur`. `Backdrop` **no longer takes a `blur` prop** — how hard the
page dims is a property of "a modal is open", not of which component opened it, and while it was a
prop the package modals shipped 4px and all four app modals shipped 18px. The shared recipe was also
simply **wrong**: `backdrop.css:12` mixed `--surface` (≈ white in light mode) where the comment two
lines above prescribed `--on-surface`, so every modal dimmed the page with **white at 40%** — the
same hue as the panel above it, leaving separation to a shadow and a 4px blur. A scrim built from a
literal `#000` (`mobile-menu.css:36`, `site-shell.css:564`) is a finding for the same reason: it
does not exist in either theme's ramp.

**The one exception is a TIER, not a knob.** `Backdrop intensity="heavy"` (and `Dialog
backdropIntensity`) reads its own pair, `--scrim-tint-heavy` (per theme, dark heavier) and
`--scrim-blur-heavy` (the glass-chrome strength), and exists for exactly one meaning: *the page
beneath cannot be used right now*. The offline interstitial — a navigation refused because nothing is
stored for the destination — is that case, and the scrim says so before the copy is read. It is
chosen by what the modal means, never by which surface opened it or how important its author feels
it is; a second modal reaching for `heavy` because it "wants more focus" is the drift this rule
exists to stop, and is a finding.

**B.10.3 The z-class scale is a hierarchy, not a suggestion.** Page content `--z-base` < nav lane
`--z-raised` < sticky bands `--z-sticky` < site header `--z-nav` < the navigation progress line `--z-progress` (900, static: it never nests an overlay, takes a pointer or owns Escape — §D.11) < popovers `--z-popover`/
`--z-overlay` (1100) < modals/drawers `--z-modal` (1300) < draggable windows `--z-draggable` (1500)
< toasts < tooltips. `useOverlayStack(layer)` allocates from the class base, stepping above anything
already open, so an independent modal always outranks an independent popover **and** a dropdown
opened _inside_ a modal still stacks above it. Two rules keep it true:

- **No static `z-index` on an overlay.** `tooltip.css:14`, `toast.css:10` and `hover-card.css:14`
  (at **1100 — behind any Dialog**) opted out of the manager, and eight `fields/styles/*.css` sheets
  carried a literal `z-index: 1000` **with no portal at all**.
- **The counter must be bounded.** `useOverlayStack` releases only when the top claim is its own, so
  out-of-order teardown leaked 10 permanently and nothing reset when the last overlay unmounted;
  `DraggablePopover` incremented a module-global on every `pointerdown` and never released. In a
  shell that never full-page-navigates, both climb monotonically until **the documented hierarchy
  inverts** — a plain Popover outranking `--z-draggable`, then `--z-toast`, then `--z-tooltip`. The
  ceiling is derived from live claims, not accumulated.
- **A persistent window claims passively.** `DraggablePopover` (and `MoneyFlowPopover`, the chat
  pop-out and the dev windows built on it) takes a `passive` claim in the draggable band: it raises the
  ceiling, so a dropdown or message menu opened inside it steps above it, and touching it re-claims
  the top through `raise()`. It never takes `isTop`, so a modal open beside it keeps Escape (Decision
  #171). The old module-global counter, and the `calc(var(--z-draggable) + 1)` the message menus used
  to clear it, are gone.
- **The toast and tooltip bands are static by design.** `--z-toast` and `--z-tooltip` sit above every
  class the stack allocates, never nest another overlay and never own Escape, so `toast.css`,
  `tooltip.css` and the board/timeline notice strips keep a literal band, each with a comment saying
  so. A claim would only steal `isTop` from the dialog a tooltip is shown inside.
- **On a phone neither is where the desktop puts it** (Decision #809). A toast comes from the top, under
  the header. A hint is a modal `Drawer` rather than a tooltip, so it claims the stack, holds focus and
  answers Escape like any other, and closing it leaves the dialog it was opened in open.

**B.10.4 Every panel must render through `BodyPortal`.** A `position: fixed` panel that merely stays
in the tree is not safe: the sticky middle-nav lane is a **stacking context** that caps its
subtree's paint order, it is `overflow: clip`, and any glass ancestor's `backdrop-filter` **re-bases
`fixed` onto that ancestor's box**. All three at once. The Dialog is the trap in its purest form —
`dialog.css:71-72,80` settles its enter transform to `scale(1)` and never to `none`, and **a
transform at rest is still a containing block for `fixed` descendants and a stacking context**,
alongside `overflow: hidden` — so every field dropdown opened inside a Dialog was simultaneously
re-based and clipped. The last hand-rolled holdout — a `position: absolute; z-index: 2` kebab menu
inside the preview modal's `overflow: hidden` panel (`attachment-modal.css`) — went with
Decision #162: its one item, Report, had no backend (§3 gate 11), so the menu was removed rather
than re-portalled.

**B.10.5 Motion may decorate, never encode.** Every panel transitions off `[data-state]`, animates
only `transform`/`opacity`, and settles with the enter transform cleared — which is why reduced
motion snaps to a **real static rule** in all twelve rather than freezing a half-drawn frame. That
architecture is the family's best decision and is not up for renegotiation. Its one failure mode is
the rule: **presence must never depend on a frame.** Resting CSS is `opacity: 0`, corrected only by
`[data-state="open"]`, while scroll-lock and focus-trap key off `mounted` — so a hidden or throttled
tab, which never services `requestAnimationFrame`, left a mounted, scroll-locked, focus-trapped,
**invisible** modal that never repaired itself. Every rAF flip therefore carries a **timer
watchdog**, and reduced motion opens in the same commit and skips the frame entirely. The same rule
governs CSS: the Toast countdown animates `transform: scaleX()` on a statically full-width bar,
never `inline-size` — a frozen clock previously parked the bar at 100%, claiming an infinite timer
while the toast expired on schedule.

**B.10.6 Focus-management checklist.** Every modal-behaving overlay satisfies **all seven**:

1. **Focus enters the panel** — and lands on the first meaningful control, not the close ×. Where
   the safe choice is a specific control, `initialFocusRef` names it (`ConfirmDialog` opens on
   **reject**).
2. **Focus is trapped on `document`, not the container.** A container-scoped `keydown` listener
   stops firing the moment focus escapes — which silently un-traps the overlay, and with
   `closeOnOutside: false` and no background `inert`, one background click was enough.
3. **The background is `inert` + `aria-hidden`.** Scroll-lock is not containment.
4. **Escape and the backdrop each dismiss exactly one layer.** Escape is owned by ONE `document`
   capture listener (`hooks/escape-stack.ts`) that hands each press to the most recently opened
   overlay only and `stopImmediatePropagation`s it — per-instance listeners ran in registration
   order, so a caller that forgot `enabled: isTop` let the LOWEST modal take the key. A modal with a
   scrim dismisses on outside clicks through its `Backdrop` ONLY (`closeOnOutside: false`): the top
   scrim covers every layer beneath, and `useBackdropPress` fires only for a press that starts and
   ends on the scrim itself, so a text selection or drag released over it, or the release of a press
   whose layer closed mid-gesture, never closes anything.
5. **Focus returns** to the trigger on close.
6. **The overlay is named.** `role="dialog"` without an accessible name announces _worse_ than no
   role; `Popover` and `ConfirmPopup` shipped unnamed. A confirmation is `role="alertdialog"`.
   A `headerTemplate` that carries controls passes `labelledBy` at its own title — otherwise the
   name is the whole header region, every action button's label included (Decision #151).
7. **Dismissal resolves to the safe outcome.** Escape and backdrop **reject**, never accept — the
   one thing the family already got right, and the one thing it can never regress.

**Focus is visible inside every overlay.** The product removes the focus ring by owner directive
(152a27a; `apps/web/styles/global.css`), but an overlay is exempt (Decision #171): a keyboard user in
a trapped panel has no page context to orient by. Every portalled overlay mounts under a
`[data-ui-portal]` host, and one rule there draws `--overlay-focus-ring` at `--overlay-focus-offset`
— a 2px `--fld-focus-fg` outline (6.25:1 dark / 6.93:1 light on `--surface`), widened to 3px
`--on-surface` under `data-contrast="high"`. An outline, not a shadow, so it never fights a control's
elevation and the panel's scroller does not clip it. The package's own close/action buttons
(`.ui-drawer__close`, `.ui-dialog__action`) spend the same pair, so the indicator travels with the
package into a project that never neutralised focus. A field's own inner focus target is skipped
(Decision #415): the `Select` and `MultiSelect` trigger buttons and the `DatePicker`'s date segments
sit inside a `.ui-field` wrapper that already draws the field's indicator (`--fld-focus-bd` plus
`--fld-focus-glow`), so the overlay outline on them was a second ring inside the first.

The same pair is the second scoped exception (Decision #176): the discovery controls a keyboard
reader pages through — the Explore rail arrows (`.ex-railbtn`), the card stretched links
(`.ex-card__link`), the sponsored promo slot (`.ex-promo--sponsored`) and the carousel arrows and
indicators (`.ui-carousel__nav`, `.ui-carousel__indicator`). A card link sits inside a rail scroller
that clips vertically, so its ring is drawn inside the card edge (`--overlay-focus-offset × −2`).

**B.10.7 Non-modal overlays are held to the parts that apply.** A `Tooltip` takes no focus
(correct; on a phone it is a modal sheet, which does, Decision #809); a `HoverCard` still needs **Escape** (WCAG 1.4.13) and must not point `aria-describedby`
at a node it also marks `aria-hidden="true"`. A `Toast` that carries an action needs a keyboard path
to it before auto-dismissal — see the deferred list, Part F.

**B.10.8 Density and the irreversible-action rule.** A panel already supplies its own padding and
its own scroll region; content inside it supplies neither again. The wallet's old drawer sheet
(`wallet-overlays.css`, deleted in the 2026-09-29 wallet rebuild, `501e173c`, Decisions #122–#124)
re-declared `padding: var(--space-5)` **and** `overflow-y: auto` inside `.ui-drawer__body`, which
already has both — 3rem of inline padding and **two nested scrollers on one axis**. A drawer that
lays out its own body today zeroes the package padding and keeps a single scroller
(`upload-drawer.css`, `explore-results.css`). And an irreversible action must never be able to
scroll out of view: the wallet's old `ConfirmMoveModal` island (deleted in the same commit) passed
its footer as **children**, so the "Confirm / Withdraw £X" commit landed inside the scrolling
`.ui-dialog__body` rather than the footer slot and dropped below the fold on a short viewport.
Footers go in the `footer` prop.

**The footer slot.** `Drawer` and `Dialog` both take `footer` (Dialog also `footerTemplate`). It
renders as the scroll body's **sibling** (`.ui-drawer__footer` / `.ui-dialog__footer`), `flex: none`
under a single `--hairline`, with `padding-block-end: max(var(--space-4), env(safe-area-inset-bottom))`
so a bottom sheet or phone-height drawer clears the home indicator. The slot supplies the seam and the
padding; what goes in it supplies neither again (the basket's `.bskd__foot` dropped its own hairline
and padding when it moved in). Pass the whole action block, totals included when they qualify the
commit:

```tsx
<Drawer visible={open} position="right" header="Basket" footer={<BasketFoot />}>
  {lines}
</Drawer>
```

A conditional footer may pass `false`/`null` — no empty hairline renders. The drawer's width is the
`--drawer-w` contract; `size` is for a genuinely different panel, never a per-feature retune (the
basket's `min(27rem, 94vw)` and the shell's `min(25rem, 92vw)` / `min(20rem, 88vw)` were removed).

**B.10.9 A second modal REPLACES the first — it never covers it.** When an overlay opens another (a
ticket opening a submission review, a review opening a file), the obvious implementation mounts the
second on top of the first. Do not. Every overlay in this system dims through a blurred `Backdrop`,
and a full-viewport `backdrop-filter` is the most expensive thing a browser can be asked to
composite each frame; stacking two multiplies that cost to make the lower surface unreadable anyway,
and leaves two focus traps arguing about Escape.

The contract is the `@projective/ui/overlay` **modal stack**: a chain where only the top frame
renders, and the frame beneath keeps its live UI state in a cache so returning restores the surface
the viewer actually left — the tab they were on, the tree node they had browsed to, where they had
scrolled — rather than a reset one. Three properties make it work and each is load-bearing:

1. **The state cache is not reactive.** A modal writing its scroll offset on every scroll event must
   not invalidate the frame list and re-render the host. The frames are a signal; the per-frame
   cache is a plain `Map` keyed by a monotonic frame id.
2. **Frames are keyed by that id, not by what they show.** The same ticket opened twice in one chain
   is two visits, and must not share a tab position.
3. **The chain owns its URL with `replaceState`, not `pushState` + `history.back()`.** The tempting
   design makes the browser's Back button close the overlay; measured, `history.back()` from a
   pushState entry was observed reloading the document, which destroys the chain and every cached
   frame with it. A Back that loses the work is worse than a Back that leaves the page. Replacing
   keeps the address bar honest — a link copied mid-review still addresses the submission — while
   making it structurally impossible for a traversal to tear the chain down.

**Both examples above are now built this way (Decision #162(E)).**

- **A ticket opening a file.** The ticket chain's `ticketStack` (`features/projects/core/ticket-view.ts`)
  carries a `"file"` frame beside `"ticket"` and `"review"`. A file clicked in a ticket's Attachments
  or Submissions tab is pushed as that frame and renders `AttachmentPreviewModal` with
  `frame={{ stack: ticketStack, uid }}` — the ticket's DOM is gone while the file shows, and popping
  the frame restores the ticket with its tab and scroll and refocuses the file it was opened from.
  Middle / Ctrl / ⌘-click still opens `/inspect` in a new tab. On a standalone chain `?tkv=` stays
  while a file frame shows.
- **A review opening a file.** `SubmissionExplorer` owns a per-surface
  `createModalStack<"review" | "file" | "presubmit" | "picker">()`; the review, the preview, PreSubmit
  and the asset picker render only as the top frame, never as sibling portals.
  `SubmissionReviewModal` keeps its rail selection, annotations and draft feedback in frame state (`useFrameState`, its mount reset guarded by
  `stack.has(uid, key)`), so a file opened from the rail and closed again returns to the unsaved
  review intact.
- **The preview modal is frame-aware.** With a `frame` it caches its own page index, aside, sheet,
  shortcuts and note draft per frame uid (aside scroll through `useFrameScroll`), and the stack — not
  the modal — owns dismissal; without one it behaves as a standalone modal. It draws one `Backdrop`
  as a frame exactly as it does alone, so a chain never shows two scrims.
- **A ticket opening the asset picker (Decision #162(E2)).** "From library" on a ticket's
  Attachments tab pushes a `"picker"` frame (`pushTicketPicker`, `ticket-view.ts`), and
  `TicketPickerFrame` renders `AssetPicker` with `frame={{ stack: ticketStack, uid }}`. The ticket is
  unmounted, the picker's own `Backdrop` is the one scrim, and dismissal pops the frame (`back()`,
  else `close()`). The picker frame copies the ticket's address (`ticketId`, `slug`, `standalone`,
  `mode`), and `addressingFrame` skips it as it skips a file frame, so `?tkv=` stays while it shows
  and Back closes the whole chain. `pushTicketPicker` refuses unless that ticket is on top and a
  mounted host renders picker frames for its posture (the file-frame host registry).
- **PreSubmit opening the asset picker.** "Add from your files" calls the host's
  `onOpenLibrary`; `SubmissionExplorer` records `PRESUBMIT_LIBRARY_TRIGGER` on the PreSubmit frame
  and pushes a `"picker"` frame that renders `AssetPicker` with `frame={{ stack, uid }}`. The picks
  land in the explorer's own `libraryPicks`, which stays mounted, so no handoff is needed. PreSubmit
  keeps its selected rail row in frame state, so the round trip returns to the row it was on.
- **The asset picker is a leaf frame.** Inspect and crop happen inside its own pane and "open raw"
  opens a new tab, so nothing ever covers it. Its folder, selection, inspect and crop state therefore
  live exactly as long as the component and are **not** frame-cached; it still resets on every open.
  Every awaited upload or link captures a session token, so one that lands after the frame popped
  still finishes in the library but is never picked, and the `/files` hub selection is restored when
  the picker closes **or** unmounts while open. A future picker that opens an overlay of its own
  moves its browsing state into `useFrameState` first.
- **A frame returns its result through the requesting frame's cache.** The frame that asked is
  unmounted when the answer arrives, so the picker's `onPick` writes the picks into that frame's own
  cache entry — `handOffPicks(stack, uid, assets)` under `PICKER_HANDOFF_KEY`, de-duplicated by id
  (`features/files/core/picker-frame.ts`) — and the restored frame reads and clears them once on
  mount (`takePicks`). The cache is the carrier because it is not reactive (the write re-renders
  nothing), it dies with its frame (a chain closed before the answer is read leaks nothing), and uids
  are per stack (`ticketStack`, the explorer stack and `eventStack` all count from 1, so a
  module-level map keyed by uid would collide). A requester that stays mounted beneath the chain
  needs no handoff.
- **Focus return has one mechanism.** The frame being replaced records a trigger under
  `FILE_FRAME_TRIGGER` (`features/projects/core/file-frame.ts`): a file id for a preview, a control
  token for anything else (`TICKET_LIBRARY_TRIGGER` = `"control:library"` for the picker). When the
  frame is restored, `useFileTriggerFocus` (`features/projects/hooks/useFileTiles.ts`) takes the
  trigger once and focuses it after the restored modal's trap has placed its own initial focus (one
  animation frame plus one task, with a timer fallback), and skips it if focus has already left that
  dialog; a token that is not a file resolves through `useFileTiles`' `locateTrigger`. A ticket being
  created leaves its title unfocused while a trigger is waiting. Do not add a second refocus path
  beside it.
- **Nothing is pushed over a ticket whose create is in flight.** `repointFrame` re-points only a
  ticket that is on top, so while a new ticket's save is in flight "From library" is disabled and an
  attachment opens in a new tab rather than as a frame.
- **A swap never unlocks the page.** `useOverlayStack`'s reference-counted body lock
  (`createScrollLock`, `packages/ui/hooks/scroll-lock.ts`, internal) releases deferred — two
  animation frames, with a timer watchdog for a tab that services none — and a claim arriving in
  between cancels the release. The lock is claimed in a layout effect, in the same commit that
  mounts the overlay, so a swap's incoming claim lands in the very task of the outgoing release and
  cancels it; a long task between the swap and paint (measured: 400 ms and 1 s injected) no longer
  lets the deferred release win, which it did while the claim waited for the post-paint effect.

Two piles remain and are flagged, not sanctioned (Decision #162 flag (v)): `NewConversationModal`
→ `ContactPicker` → `MediaCropPicker`; and the mobile profile `Drawer` → `PopoutChat` →
`ChatComposer`. A requester with no modal beneath it (a page's composer slot, a listing editor
section, the non-modal desktop `DraggablePopover`) keeps the global `openPicker` path.

> **Merge gate.** An overlay PR is not mergeable if it introduces a radius, width, seam token or
> scrim recipe outside this section, sets a static `z-index` instead of `useOverlayStack`, renders a
> panel without `BodyPortal`, encodes state in an animated property, fails any of B.10.6's seven
> focus items, or places a destructive/irreversible action anywhere it can scroll out of view.

## Package-level overlay hooks

Cross-cutting behaviour lives in a new **package-level `packages/ui/hooks/`** (`useFloating`
[on a folded screen, inside the trigger's own pane; §D.16],
`useEdgeDetection` [alias `usePopoverPosition`], `useDismiss`, `useFocusTrap`, `useOverlayStack`
[z-index stacking + ref-counted scroll lock], `useVirtualScroll`, `useIntersectionObserver`,
`useMediaQuery`, `useRipple`, `useSyncCleanupEffect` [an effect whose last cleanup runs in the commit
that unmounts; Decision #773 (B)], + re-exports of the value/id/list-nav hooks). Additive tokens added to
`styles/index.css`: the `--z-*` overlay-stacking scale, `--bp-*` breakpoints, and the over-damped
`--spring-*` curves. Shared collection/menu/overlay vocabulary (`MenuItem`, `TreeNode`,
`TableColumn`, `SortState`, `Placement`, `Edge`, …) lives in the package `types/mod.ts`. `MenuItem`
(re-exported from `@projective/ui/navigation`) carries ten optional ActionMenu fields: `danger`
(destructive row in the `--danger` role), `hint` (one Meta-register `--text-secondary` line under the
label, e.g. "Pending invite"), `disabledReason` (why a `disabled` row is refused — the row stays
visible and keyboard-readable, the reason shows in a Tooltip), `locked` (the row stays live and
runs its command, and wears a lock glyph with its `disabledReason`: a gated action whose command
explains the gate), `glyph` (a domain glyph VNode in the icon slot), `ariaLabel` (the row's name
when its label alone misleads, e.g. a locked row's "…, unavailable"), `emptyLabel` (shown inside a
submenu whose `items` is empty, so the parent is never a dead row), `choice` with `checked` (a radio or
checkbox row and its tick) and `keepOpen` (running the row leaves the menu open).

## Overlay portalling + the layered z-scale

_2026-07-23._

Every anchored/modal overlay panel now renders through the real `document.body` **`BodyPortal`** —
`Popover`/`Tooltip`/`HoverCard`/ `Dialog`/`Drawer`/`ConfirmPopup`/`DraggablePopover`. A
`position: fixed` panel that merely stays in the tree is NOT safe inside the authenticated shell:
the sticky middle-nav lane is a stacking context that caps its subtree's paint order, and any glass
ancestor's `backdrop-filter` re-bases `fixed` onto that ancestor's box — so a menu opened from the
lane was clipped away. Portalling to the body escapes all three (stacking context, `overflow: clip`,
and the transform/filter re-base). The `--z-*` scale in `styles/index.css` encodes a **strict class
hierarchy** — page content `--z-base` < nav lane `--z-raised` < sticky bands `--z-sticky` < site
header `--z-nav` < navigation progress `--z-progress` (900) < popovers `--z-popover`/`--z-overlay`
(1100) < modals/drawers `--z-modal` (1300) < draggable windows `--z-draggable` (1500) < toasts <
tooltips. `useOverlayStack(layer)` allocates each mounted overlay a live index from its class base,
stepping above any overlay already open, so an independently-opened modal always outranks an
independent popover AND a dropdown opened _inside_ a modal still stacks above it. The lane itself
carries `z-index: var(--z-raised)` so its sticky bands can never paint over its own content.

## The overlay family contract

_2026-07-31._

A consistency audit found the family had drifted into twelve panels with five radii, two seam
tokens, six scrim recipes and seven ad-hoc dialog widths. Geometry is now named once in
`styles/index.css` and consumed everywhere: `--overlay-radius-sm` (anchored/system tier — Popover,
Tooltip, ConfirmPopup, Toast, Message, Alert, HoverCard) and `--overlay-radius-lg` (workspace tier —
Dialog, Drawer sheet, DraggablePopover, the app modals); `--overlay-w-sm/md/lg/xl/full` and
`--overlay-h-md/lg`, **each carrying a viewport term** so a panel can never exceed the window;
`--overlay-action-size` as the single close/action hit target (the four shipped sizes included a
24px one that failed WCAG 2.5.8); and `--drawer-w`/`--drawer-h`, which the Drawer now actually
consumes. Seams are `--hairline` throughout — the package layer had used opaque `--border-subtle`
for the same job the app layer did with `--hairline`. **The scrim is one recipe:** `--scrim` (the
darkest neutral in BOTH themes) at a per-theme `--scrim-tint`, plus `--on-scrim` for anything drawn
on top of it, blurred by the single `--scrim-blur`. `Backdrop` no longer takes a `blur` prop — how
hard the page dims is a property of "a modal is open", not of the caller.

## Modal focus + dismissal contract

`useFocusTrap` binds Tab to `document` (a container-scoped listener stops firing the moment focus
escapes, silently un-trapping the overlay), keeps a stack so nested traps do not fight, resolves an
`initialFocusRef` that points at a non-focusable scope to its first tabbable (`ConfirmDialog` uses
this to open on the REJECT button rather than the header ×), and marks every sibling of the trapped
subtree `inert` + `aria-hidden`. `useDismiss` routes Escape through the LIFO `escape-stack`, so only
the most recently opened overlay ever receives it; `enabled` (pass `useOverlayStack().isTop`)
further silences it while a non-dismissing layer such as `BlockUI` sits above. `Portal`'s
click-through default is `:where(.ui-portal) > *` (zero specificity) so a component's own
full-viewport positioner (`.ui-dialog`) stays `pointer-events: none` whatever order the sheets load
in — at equal specificity a later `portal.css` re-enabled it and the positioner swallowed every
Dialog backdrop click. `useOverlayStack` derives its ceiling from live claims and pushes `isTop` to
every open overlay (skipping `passive` claims — a persistent window raises the ceiling but never
owns Escape; `raise()` re-claims the top for a window touched to the front), so the class hierarchy
cannot drift upward across a session, and it compensates the scrollbar with `padding-inline-end` so
`dir="rtl"` is not shifted. `useFocusTrap`'s `returnFocusRef` (passed through by `Drawer`) redirects
the restore on close to a caller-chosen element, read at close: a sheet whose choice moved the
reader elsewhere (the editorial table of contents) hands focus to the destination once the trap has
let go, instead of to its trigger and then racing a timer to move it on. All three hooks clean up
through `useSyncCleanupEffect`, so focus, Escape and outside presses are handed back in the commit
that closes the overlay, never a frame after its successor has taken them.

## App-side frames on the modal stack

_§B.10.9, Decision #162(E)/(E2)._

No `@projective/ui` export
was added for them; each is a feature module composed on `createModalStack` + `useFrameState`.
`AttachmentPreviewModal` takes `frame?: { stack, uid }`; `FileFrame` (`features/projects/components/`)
draws it as a frame of any stack and `TicketFileFrame` binds it to `ticketStack`.
**`AssetPicker`** (`features/files/islands/`) takes `frame?: PickerFrameRef` (always open; dismissal
pops the frame unless `onClose` is given), `title?: string` (header and dialog label for a
controlled or framed picker, before the open request's own title), `max?: number` (how many assets a
multi picker hands back, before the request's `max`), `confirmLabel?: string` (the attach action's
label, default "Attach Selected") and `returnFocusRef?: RefObject<HTMLElement | null>` (where focus
goes as the picker closes, read then, for a host whose pick replaces the control that opened it;
Decision #693), `note?: string | null` (one line under the title saying what the picker takes) and
`refuse?: (file: AcceptSubject) => string | null` (a rule finer than `accept`: a refused file stays in
the grid, greyed, and gives its reason when pressed; one from the device is refused before it uploads,
and a link before it is saved; Decision #799); `TicketPickerFrame`
(`features/projects/components/ticket/`, `{ uid }`) binds it to `ticketStack` and hands the picks to
the ticket beneath. `features/files/core/picker-frame.ts` exports `PickerFrameRef`,
`PICKER_HANDOFF_KEY`, `handOffPicks` and `takePicks`; `features/projects/core/file-frame.ts` exports
`FILE_FRAME_TRIGGER` (a file id or a control token) and `takeFileTrigger`; `useFileTiles` takes
`locateTrigger?: (trigger) => HTMLElement | null` for a token that is not a file, and
`useFileTriggerFocus` is the one focus-return consumer. `TicketView` takes `saving?: boolean`, and
`TicketAttachmentsTab` takes `uid` and `saving?`. `PreSubmitModal` takes `onOpenLibrary?: () => void`
(replacing `onAddFromLibrary`; the control renders only when it is given), `frame?: TileFrame`, and for
a stage's accepted file types (Decision #799) `accepts?: string | null` (the line that names them),
`staged?: AssetItem[]` with `onRemove?: (id) => void` (only a staged file can be taken out) and
`refusalOf?: (file) => string | null` (a refused file shows why and holds Submit back). It exports
`PRESUBMIT_LIBRARY_TRIGGER`.

## Presence must never depend on a frame

Every panel's resting CSS is `opacity: 0`, corrected only
by `[data-state="open"]` — so the enter flip in `usePresence` (and the initial focus move, and the
Toast enter class) carries a timer watchdog beside its `requestAnimationFrame`. A hidden or
throttled tab never services rAF, which previously left a mounted, scroll-locked, focus-trapped,
**invisible** modal that never repaired itself. Reduced motion opens in the same commit and skips
the frame entirely. The same rule governs CSS: the Toast countdown animates `transform: scaleX()` on
a statically full-width bar, never `inline-size`, so a frozen animation clock cannot leave the bar
claiming a timer that has already expired.

## Collision + boundary model

_`useFloating` / `useEdgeDetection`._

Anchored overlays resolve in three layers: (1) **viewport flip/clamp** — flip to the opposite side
when the preferred one lacks room, then clamp on-screen (minus `padding`); (2) **higher-level nav
avoidance** (`avoid`) — a hard constraint keeping the panel clear of primary layout chrome (the site
sidebar, the header), shifting it away (a left sidebar pushes it right); (3) **lower-level allowed
overflow** (`allowOverflow`) — the panel may spill past the named viewport edges into subordinate
regions (a header search dropping into the body/middle-nav). `avoid` accepts CSS selectors
(re-measured on every reposition so collapsed/expanded/dragged chrome stays honoured), refs, or
rects. `useFloating` is the ref-consuming engine `Popover`/`Tooltip` compose (both now take
`avoid`/`allowOverflow`); `useEdgeDetection` is the ref-owning facade a feature reaches for to
hand-roll a dropdown, returning `{ triggerRef, ref, style, placement, … }` to spread onto a panel
carrying the `.ui-anchored` primitive class (fixed + `--float-*`), so ancestor
`overflow: hidden`/`clip` never truncates it.
