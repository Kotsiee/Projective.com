# Discovery Score and Readiness Score

The score card, its popover and modal, and the public scoring guide.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## The Readiness Score popover and modal

_`features/workspaces` · `features/discovery`. Decision #719, amending #715 and #716._

- **The Readiness Score pill opens a popover first, then the modal, like `/home`'s.**
  **ReadinessScoreStrip**'s left segment is the `targetRef` of the same non-modal `Popover`
  (`.discovery-pop`) as the Discovery strip, holding **PhasePopoverBody** (exported from
  `DiscoveryPhasePopover.tsx`: the overline, phase name, note, the current phase's open rows and the
  icon-only expand, now shared by both scores);
- the expand (`READINESS_EXPAND_LABEL`, "Open the full Readiness Score") closes it and opens
  **ReadinessScoreModal**. With nothing left to do there is no popover and the segment opens the
  modal directly.
- The bar fills **in order**: `readinessCard()` pours `percent` into the phase segments left to
  right, so a later phase never lights before an earlier one. A composite step (a business's
  "Complete the business profile", a team's "Complete the team profile") is a `DiscoveryStepGroup`
  of its parts in both the popover and the modal;
- a part the viewer may not take is a static `.discovery-part__label` with no chevron.
  **PublishWorkspaceButton** (`features/workspaces/components/`, carries `publish.css`) +
  **PublishWorkspace** (island wrapper for the server-drawn hero): a draft's Publish, the tier-3
  filled `Button` (`size="sm"`) over `WorkspaceService.update({ status: "active" })`, reloading on
  success and saying a refusal in a `--danger` meta line under it (`role="alert"`).
- It is offered by one rule, `publishAction()` (`core/publish-model.ts`, unit-tested; a `draft` and
  a `manage_settings` holder), in three places: the console lane's header under the identity block
  (`fluid`, the zone's one filled control; `ConsoleHeaderZone.publish`), under the command-center
  hero's facts inside `.home-band__identity` (the hero's one primary action; `.home-acts__start`
  stays the status pill's) and Settings' own page-head commit.

## The Discovery Score card

> **The Discovery Score card (feature components, Decision #675).** `DiscoveryScoreCard` and
> `DiscoveryChecklistRow` (`features/discovery/components/`) are a seller's own Discovery Score, the
> one earned 0–100 score that replaced Get set up, Discovery Readiness and the popover's
> profile-setup ring for sellers. The Dev Context Switcher's `discoveryScore` axis (Auto, "Phase 1 ·
> Account", "Phase 2 · Gated", "Phase 3 · Go live", Emerging, Established, Top tier; the `account`
> value joined with Decision #690) simulates every host. Owner-only, and no public card,
> profile or Explore surface ever renders a score. Since Decision #687 the card has one home, the
> **Discovery Score modal**, and the surfaces only open it:
>
> - **One host, one modal.** `DiscoveryScoreHost` (`features/discovery/components/`, rendered once
>   by the shell's `HeaderTray` island on every signed-in page of a seller context) carries
>   `styles/discovery-score.css` and owns the modal, the toast and the sparks. `DiscoveryScoreModal`
>   is the house `Dialog` (`visible` a Signal; BodyPortal, scrim, Escape and backdrop close, focus
>   trap) at `--discovery-modal-w` — `min(42.5rem, 100vw − --space-6)`, 680px on a desktop
>   (Decision #690; 720px under #689 (a)), wider than the overlay scale's `--overlay-w-md` (560px)
>   so a step's title, points and chevron keep one line — with `--space-6` padding, headed "Discovery Score", with the card
>   inside it headless (`heading={false}`). It is never a route change and never an edge drawer. It reads the score
>   from `GET /api/user/discovery` when it opens (the dev simulation, when set, instead), and the
>   group holding the strip's next step opens expanded. Following any step's link closes it.
>   Closing returns focus to the control that opened it, or to the account button when that
>   control was the popover's row, which is gone by then.
> - **Who opens it.** The account popover's row (`DiscoveryScoreMenuRow`: "Discovery Score · 17 /
>   100", `aria-haspopup="dialog"`) opens it in place on any page. Its `/home#discovery-score` href
>   remains only for a modified click and for a page with no host. A team console's Overview band
>   keeps the inline card.
> - **The split strip and its phase popover (Decision #690).** `DiscoveryScoreStrip` (Home, the
>   owner's `/[handle]`, the `/settings` header band) is `ProgressStrip` `layout="split"`.
>   - **Segment A** is the ring, "Discovery Score · N / 100" and the phase ("Phase 2"). It is the
>     `targetRef` of a non-modal `Popover` (`.discovery-pop`, `placement="bottom-start"`, no scrim,
>     the page stays live; focus trapped inside and restored to A on close) at `--overlay-w-sm`
>     (26rem, the "400px" of the brief). The popover sits on a solid `--surface-1` with a
>     `--hairline` and `--elevation-medium`, and turns off the glass underlay (`::before`) because it
>     is not viewport-pinned (§B.4.3).
>   - **`DiscoveryPhasePopover`** is the popover's body: an overline with the phase, the phase's name
>     and its note, then the active phase's rows as the same `DiscoveryChecklistRow` /
>     `DiscoveryStepGroup`. The group holding the strip's next step opens expanded. In the corner sits
>     an icon-only `expand` `Button` (`text` · `secondary` · `sm` · `rounded`, labelled "Open the full
>     Discovery Score"), which closes the popover and opens the modal through the same module signal
>     (`core/score-live.ts`). Every surface therefore shows one live figure.
>   - **Whose score the modal reads (Decision #716).** A strip given `teamId` (a team console's
>     pill) publishes `{ type: "team", teamId }` as `liveSubject`, so the host's read on open is
>     that team's (`/api/user/discovery?team=`) whoever the viewer is acting as; without it a team
>     strip leaves the host on its acting principal.
>   - **Segment B** is `stripNext(model, context)` (`core/score-strip.ts`). `context="profile"`
>     offers the first open `/@…` part, `context="settings"` the first open `/settings…` step, and
>     otherwise it is the active phase's top step.
>   - In a 26rem popover the house checklist's narrow rule would base a group's title at 0, so
    `.discovery-group__head` wraps under `@container (max-width: 30rem)` as `ChecklistRow` does.
>   - **A business's pill too (Decision #719).** `ReadinessScoreStrip` opens the same popover over
>     `PhasePopoverBody` (the generic body `DiscoveryPhasePopover` now wraps), listing the current
>     phase's open rows from `readinessCard()`; its expand opens `ReadinessScoreModal`.
> - **The journey and the rules in the modal (Decision #690).**
>   - `DiscoveryScoreCard journey` adds `JourneyList`: an `ol.discovery-journey` of the four phases,
>     each `li[data-state]` (`done` · `current` · `open` · `locked`) with a 20px marker (a `--primary`
>     disc with `check`, a hollow ring, or `lock`), "Phase n · Label" and a meta-register note. The
>     current phase carries `aria-current="step"`. A team's list starts at Phase 2.
>   - **The help link (Decision #716).** `ScoringRules` and its `<details>` "How scoring works" are
>     gone. `ScoreHelpLink` (`features/discovery/components/`) is one meta-register text link,
>     "How scoring & optimization work", with a trailing `external-link` glyph and a visually hidden
>     "(opens in a new tab)", to `scoreCardModel().helpHref` (`scoreHelpHref(subject)`:
>     `/help/discovery-score`, `#teams` for a team). In the modal it is the `Dialog`'s `footer`,
>     inline-start aligned on the dialog's `--space-6` inset under the footer hairline; the inline
>     card (a team console's band) ends with it in `.discovery-score__help`.
>   - **Step icon wells (Decision #716).** Every row and every part carries `icon` from
>     `stepIcon(id, factor)` (`core/step-icons.ts`, unit-tested: every setup step, profile part,
>     growth signal and business step has its own registry glyph, a growth action without one takes
>     its factor's), drawn by `ChecklistRow`'s `icon` well. `DiscoveryStepGroup`'s header and parts
>     draw the same well through `ChecklistMark`. In the completed run only the text, the end slot
>     and the well's glyph fade to `--ds-done-opacity`; the badge stays at full strength.
>   - **Shared parts (Decision #716).** `ScoreParts.tsx` holds the pieces both score modals draw:
>     `ScoreFigure`, `PhaseBar` (a `role="meter"` bar of phase segments, each `flex`-weighted by its
>     points through `--ds-weight` and filled by `--ds-fill`), `JourneyList` and `ScoreRun`. The
>     business's `ReadinessScoreModal` composes them over `readinessCard()` with `ChecklistRow`s,
>     inside the same `.discovery-modal` `Dialog` and `discovery-score.css`, so the two modals cannot
>     drift: a business's phases are never `locked`, and a step the viewer may not take is a static
>     row whose subtitle says whose step it is.
>   - The modal's rows are the active phase's. A Go live phase still locked lists nothing, and the
>     completed run (Phase 1 among it) stays at the bottom.
> - **The target flash (Decision #690).** Every step link (`DiscoveryChecklistRow`,
>   `DiscoveryStepGroup`'s parts, the strip's segment B) calls `armTargetFlash(href)`
>   (`core/target-flash.ts`).
>   - The arm is `{ path, id, at }` in `sessionStorage` (`SessionKeys.DISCOVERY_TARGET_FLASH`), fresh
>     for 8s. On the same page it is taken at once. Otherwise the host's `takeTargetFlash()` takes it
>     after the next load, and only on the path it names.
>   - Once the page has settled it finds the element by id, scrolls it into view if needed, adds
>     `.discovery-flash` and focuses its first field. It re-asserts that focus once after the
>     editor's own mount (450ms) unless the reader has already used the pointer or keyboard.
>   - `.discovery-flash` animates `box-shadow` only: a 3px `--primary` ring at 45% plus an inset
>     `--primary` wash at 10%, fading out over `calc(var(--dur-highlight) * 7 / 9)` (1.4s), with no
>     fill-mode. The target's own background and radius never change.
>   - Both reduced-motion channels remove the animation (`--dur-highlight` is 0 there too). The focus
>     still moves.
>   - The brand teal here is transient feedback, not profile chrome, so it does not contradict the
>     monochrome rule of Decision #96.
> - **The owner utility bar on `/[handle]` (Decisions #687, #689).** One row, with no hairline and
>   no banner, in three grid regions (`.pf-ownerbar`: `minmax(max-content, 1fr) minmax(0, auto)
>   minmax(max-content, 1fr)`, so the two outer tracks are equal and the centre is truly centred):
>   at the inline start the page copy of the shell's `MigratingBack` ("Back"); in the centre the
>   split strip at `density="compact"`, `context="profile"` (Decision #690); at the inline end two
>   40px icon-only `neutral` `outlined` circles (`OwnerBar`) on `--surface-1` behind a `--hairline`,
>   lifting to `--surface-2` and `--hairline-strong` on hover (`--hairline-strong` at rest under
>   high contrast): the **Preview** toggle (`eye`, `aria-pressed`; pressed it shows `eye-off` on the
>   §D.7.7 monochrome inverted pair, `--on-surface` fill and `--surface` ink, never the brand teal,
>   Decision #96) and **Settings**. The bar has no inset or width cap of its own (Decision #690): its
>   padding is the `.pf` page gutter (`--space-6`, `--space-4` under a 44rem `pf` container,
>   `--space-3` under 767px), so Back sits flush with the hero's start edge and the circles with its
>   end edge. Below a 34rem `pf` container the strip takes a row of its own beneath the two ends, at
>   full width, where the split compact strip may wrap its next step under a top hairline. A seller
>   with no score sees the two ends only, and a visitor sees nothing.
>   The hero no longer carries the owner's Back; a visitor's hero keeps its own.
>   On a team's or business's console Profile (Decision #721) a third circle sits between the two:
>   **View public profile** (`globe`), a real link to `/@handle` that opens in place. `/@handle`
>   itself never draws it.
>
> One unboxed region (§B.9):
>
> - the section header "Discovery Score" in the overline register;
> - the score in the display register (`--text-3xl` · `--fw-medium`, `tabular-nums`) beside "/ 100";
> - one `MetaLine` of the tier, the week's change ("+3 pts this week", "+1 pt" at one) and "Shown in
>   Explore";
> - a two-segment `--primary` bar, a `role="meter"` of 0–100 whose `4fr` / `6fr` break is the 40
>   mark where setup completes, captioned "Setup" and "40 · Growth … 100" in the meta register. The
>   rails open later, at the Emerging floor (50), so the bar's break no longer names Explore.
>
> Then the body:
>
> - **Setup**: the steps as `DiscoveryChecklistRow`s, sorted into runs (Decision #689): the open
>   required steps first; then the first offers (a freelancer's service · product · proposal, any
>   one of which completes setup) under a divider "Any one of these finishes setup", or "Extra
>   points" once setup is complete; and the steps already done last, under a "Completed" divider.
>   Each run is its own `ui-checklist`, and each divider (`.discovery-score__divider`) is a muted
>   label in the meta register (`--text-xs`, `--text-secondary`) set into a `--hairline` rule,
>   `aria-hidden` because the list's `aria-label` already speaks it. A completed row is the static
>   `ChecklistRow` (no `href`, so no border, fill, lift or chevron) drawn at `--ds-done-opacity`
>   (0.58), so it records what was earned and opens nothing.
>   A one-sentence unlock line sits in the meta register under the bar ("Finish setup to start
>   earning growth points. Explore's discovery rails open at 50 once …"; in growth, the points
>   still to go; none once on the rails). A composite step, the freelancer's "Add your photo, headline, bio, skills &
>   working hours", is a `DiscoveryStepGroup`: the same row shape with a disclosure `<button>`
>   (`aria-expanded`, `aria-controls`, a `chevron-down` that turns) and a `MetaLine` of "3 of 5 ·
>   +4 pts". Its panel opens on a `grid-template-rows` 0fr → 1fr spring and is `inert` while
>   closed. It holds the atomic parts as unboxed rows (no card in a card): a 16px ring, the part's
>   title, "+2 pts" and a `chevron-right`, each a link to its exact editor on the owner's page
>   (`#photo` the photo picker, `#headline` and `#story` their own blocks since Decision #689,
>   `#skills`, `#availability`; `#about` still opens the headline for an old link).
>   A single-action step stays a plain row.
> - **Growth**: "Momentum & score insights", with at most three growth actions as rows (the most
>   points still open first; a signal with nowhere to act is never offered), then the "How scoring
>   works" `<details>` (Decision #690). A perfect score shows one quiet line.
>
> A freelancer's gate conditions that no step carries (availability off, a hidden profile) are one
> solid `--surface-1` line with the `shield-check` glyph and its one way forward.
>
> `DiscoveryChecklistRow` is the house `ChecklistRow` with the step's points and what it unlocks as one
> `MetaLine` ("+6 pts · Unlocks Explore", never a pill, §B.11). Every open row is ONE control,
> pressed anywhere along its width, and carries no second control inside it (Decision #689: the
> gate step's nested "Verify identity" ⁄ "Add payout account" ⁄ "Invite a member" button is gone;
> the row's own link goes where that button went).
>
> No confetti, no badge and no tinted wash on the card itself. Its only motion is the bar's fill and
> the group's disclosure, and both jump under both reduced-motion channels. **The one celebration
> (Decision #687)** happens after the fact, not on the card: when a saved edit raises the score,
> the host shows one success `Toast` at the bottom centre (the top of the screen on a phone, Decision
> #809, where the sparks leave from under it) with the `sparkle` glyph. It reads
> "+2 pts · Skills added", or "+N pts · 2 steps complete" for several gains at once, with "Discovery
> Score 46 / 100" under it. Two milestones take their own words and a longer life: "Setup complete"
> at 40, and "You're on Explore" once the rails open. The toast's companion is a burst of twelve
> 6px sparks, `--primary` and `--warning`, from the strip's ring (else from the toast). They fly
> out over `2 × --dur-slow` on `--spring-standard`, in three waves `--dur-stagger` apart. The sparks
> are not drawn at all under either reduced-motion channel; the toast still is. A
> device-local baseline (`localStorage`, per subject and handle) means a gain is celebrated once,
> including one earned on another device or by a background refresh. A fall, no change, or another
> subject's score celebrates nothing. The diff is the pure `core/score-gains.ts`.
>
> **The Phase 2 completion dialog (`DiscoveryPhase2Modal`, Decision #690).** It is the one moment
> that is not a toast.
>
> - **Trigger.** When the diff reports `trustComplete` (a freelancer's baseline had Phase 2 open, and
>   now every Profile & trust step is done), the host opens it instead of the toast and the sparks.
>   It is an event, not a state: the baseline records the crossing, so it never opens twice, and no
>   Dev Context Switcher axis simulates it. To verify it, reset the baseline's `trustDone` and send
>   `pj:discovery-refresh`.
> - **Frame.** The house `Dialog` (`visible` a Signal, `labelledBy`) at `--discovery-phase2-w`
>   (`min(30rem, 100vw − --space-6)`, 480px).
> - **Burst.** A 48px `--primary` disc with `--on-primary` `sparkle`, ringed by eight 6px `--primary`
>   sparks that fly out once over `2 × --dur-slow` on `--spring-standard` (`phase2-spark`, each
>   rotated `--spark-i × 45deg` through `styleVars`). Both reduced-motion channels do not draw them.
> - **Words.** "Phase 2 complete · Phase 3 unlocked" (`--text-lg` · `--fw-medium`, the second half in
>   `--primary-ink`), then one lead line in the meta register.
> - **The one choice.** A "Profile visibility" label with `VisibilityHelp`, a `SelectButton`
>   Public · Unlisted · Private, and the chosen option's definition under it in the meta register.
>   It starts on Public, or Unlisted with Public removed for a restricted (13–17) account,
>   Decision #208.
> - **Footer.** "Not now" (`text` `secondary`) and "Save and continue" (filled). Save calls
>   `ProfileService.save(handle, { visibility })`, closes, and refreshes the score. A refusal shows
>   inline in `--danger` ink.
>
> **The help tip (`HelpTip`, `features/profile/components/`, Decision #690).** An inline `?` that
> explains a label in place:
>
> - **Anatomy.** An 18px `help` glyph on a 24px round `<button>`, `--text-secondary` lifting to
>   `--on-surface`. The scale press is removed under both reduced-motion channels.
> - **The tip.** A `surface` `Tooltip` with `toggleOnPress` (hover, keyboard focus, or a press that
>   pins it for touch; Escape, blur or a second press closes it) and `interactive` (WCAG 1.4.13),
>   capped at 18rem. On a phone it is the small sheet every hint opens there (Decision #809).
> - **Name.** The button's accessible name says what it explains ("About profile visibility", "About
>   the showcase").
> - **Text only.** An explanation that must carry a link stays a `HintPopover`.
> - **Uses.** `VisibilityHelp` is the one visibility tip: a `dl` of `VISIBILITY_DEFINITIONS` (Public ·
>   Unlisted · Private), shared by the Phase 2 dialog and the Profile settings section, so the
>   definitions never drift. The showcase editor's head is a "Showcase" overline plus a `HelpTip`,
>   in place of its standing two-line hint.
> - **Why not the roster.** A feature component, not a roster entry, until a surface outside the
>   profile and settings needs it.
>
> **The owner's empty blocks (`OwnerEmptyBlock`, `features/profile/components/edit/`).** On the
> owner's own page, an empty Headline, Story, Skills, Working hours, Portfolio, Services or
> Experience ledger (roles · education · certifications) block is one invitation rather than a
> blank. For a list (the portfolio, each Experience ledger) the invitation is the list's ONLY Add
> while it is empty ("Showcase your best work", "Add a role", "Add education", "Add a
> certification"); once it holds an entry the invitation goes and a compact `text` "+ Add …"
> appears beside the list's heading, so one Add is ever on screen (Decision #689). Edit mode only:
> Visitor preview draws none. The whole box is the control (a `<button>` opening the block's
> editor, or a link). It is an interactive surface, so it carries a full edge: a 1px dashed
> `--hairline-strong-color` on `--surface-1` at `--card-radius`. Inside are a 36px `--surface-2`
> circle holding the block's glyph, a title in the body register ("Choose your skills"), a
> `MetaLine` of one sentence and the exact points still open ("+2 pts", spoken "to your Discovery
> Score", in `--primary-ink`; omitted when no step pays for the block), and a "+ Add" cue. The
> hover lift and the `scale()` press are removed under both motion channels. A visitor never sees
> one: the blocks render only behind the owner's `owned` flag. `core/owner-hints.ts` derives the
> points from the score's own open parts, never from copy.
>
> The model (`core/score-model.ts`) is pure. Its simulation speaks the SQL's
> own step, factor and signal titles, and `score-model.test.ts` and
> `packages/types/explore/discovery-score.contract.test.ts` pin every title, weight and tier to
> 00001400. These are feature components, not `@projective/ui` roster entries: their hosts share one
> feature folder and the score is Projective-domain. The row they are built on, `ChecklistRow`, is a
> roster entry.

## The scoring guide

_`features/help/score/`, Decision #716 — `/help/discovery-score`._

`ScoreGuidePage` (server) is "How scoring & optimization work", drawn from the pure `scoreGuide()`
(`core/score-guide.ts`, unit-tested and pinned to `org.fn_compute_business_setup_score`'s weights)
in the help centre's own frame (`.hc.hc--score`): the `hc-bar` breadcrumb and compact `HelpSearch` —
the island that carries `help.css` and the Breadcrumb sheet onto the page — then an unboxed head
(eyebrow, the `hc-title` display heading, the `hc-lead`, and "On this page" as an inline middot
`nav` of anchors, never chips). Each section (`#principle` · `#phases` · `#personal` · `#teams` ·
`#businesses` · `#optimization`) is a `section.hc-score__section` on a solid `--surface-1` tonal
step at `--radius-lg`, no border, its title in the section-header register and `scroll-margin` clear
of the public top bar. A breakdown lists its steps as static rows separated by one `--hairline`,
each with the modals' 28px `--surface-2` icon well (`.hc-score__well`, the same `stepIcon` glyph)
and its points right-aligned in `tabular-nums`; a composite step's parts indent under the well. The
phases and the habits are `auto-fit` grids (13rem and 18rem minimums, so they fall to one column on
a phone with no breakpoint), a section's inset tightens under the help frame's 30rem `hc` container,
the Explore bar is the one `strong` (`.hc-score__em`, `--fw-medium`), and nothing on the page is a
control but its links. It ends with the help centre's `HelpStillStuck`.
