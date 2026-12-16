# Settings

Group cards, the header band, the save pill and in-place navigation.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## D.12 Settings pages — group cards, the header band and the save pill (Decision #691)

Every `/settings*` page — the console's section pages, `/settings/verification` and the hub — is one
**820px reading spine** (`--stg-spine: 51.25rem`, centred, as Home's #677) under the middle-nav
frame's **header band**.

- **Header band.** `settingsHeaderFor` (`features/settings/core/settings-slots.tsx`) registers
  `SettingsHeaderBand` in the frame's HEADER slot on every `/settings*` URL. Its start side is an
  interactive `Breadcrumb`: `Settings` on the root and `Settings / <section>` below it, the first
  crumb linking to `/settings`. Its end side holds a seller's compact Discovery Score strip
  (`DiscoveryScoreStrip compact context="settings"`, #690), read only for a freelancer. The band keeps
  the band contract (`.cal-band`, §D.10): exactly `--shell-midnav-header-h`, `--space-4` inline
  padding, transparent over the shell band's solid `--surface-1`, never wrapping. Below a 48rem band
  (a container query on `.stg-band`) the strip steps out and the trail keeps the row; above it, the
  strip's next-step segment ellipsizes first. The band replaced `SettingsBreadcrumb` (#346 (E)) and
  still shows below `--bp-md`, so it remains the page's way back up where the lane is gone.
- **Moving between pages swaps in place (Decision #699).** The band and the page are two
  Partials. The lane, the breadcrumb and the hub's cards replace only those two and leave the shell
  and the lane mounted, so the lane's search and scroll stay put. The lane's highlight and the
  breadcrumb move to the destination the moment a swap starts, so a slow swap's skeleton never sits
  under the departing page's location; the lane's attention marks follow the arriving page. A swap whose answer arrives within 180 ms shows only the top progress line
  over the old page until the new one renders; a slower one shows the arriving page's skeleton (its
  `SectionHead`, then its group cards in shimmer) in place of the old page, never a blank. A swap
  that fails reloads the address.
- **Group cards, on the page only.** In `mode="page"` each `SettingsBlock` is a group card
  (`.stg-block--card`): solid `--surface-1`, one `--hairline` rim, `--card-radius`, `--space-5`
  padding, its rows divided by single hairlines and never boxed again. Verification's checks are the
  same cards (`.vrf > .vrf__group`); a business is a row of the Businesses card, never a card of its
  own. The `?settings=` **modal** keeps the flat rhythm: the dialog is an elevated panel, and a card
  inside one is the §B.4.2 violation. This amends the separation ladder for settings pages only — a
  static group of controls on a page reads as one unit, and the rim is its one hairline.
- **A block's one line can carry a hint** (Decision #700). `SettingsBlock`'s `hint` sits at the end
  of its description's line: a `HintPopover` holding what would otherwise make the line a paragraph,
  as a short list (`.stg-hint__points`) and one link on to Help (`.stg-hint__more`). Integrations →
  Calendars uses it ("How calendar sync works", linking `/help/integrations`).
- **The Unsaved-changes pill.** `FormFooter` in page mode renders `SaveBar`: a pill floating at the
  bottom centre (sticky, `inset-block-end: --space-5`, zero layout height so it never pushes the
  page) — `--surface-1`, a `--hairline-strong` rim, `--radius-full`, `--elevation-medium` —
  holding a `--warning` dot with "Unsaved changes", Discard (text) and Save. It rises and fades in on
  `--spring-standard` while the draft is dirty, stays while saving or after a failed save, lingers
  2.4s after a save to say so, and is `inert` while hidden; both reduced-motion channels drop the
  transition. The outcome is also announced from a visually hidden polite live region outside the
  pill, so a screen reader hears it whether or not the pill is on screen. The modal keeps its
  in-flow footer.
- **Status glyphs.** The Identity and Payouts cards lead their status with `StatusMark` (§B.11.2): a
  check circle in the success tone once done, a warning triangle in the warning tone while an action
  is owed, so every state carries a word and a silhouette as well as a colour.
- **Controls.** Every settings control is a `@projective/ui` one. Away replies use `InputText` for
  the rule's name and keyword, `DateTimePicker` for its window (12-hour, as the calendar's pickers),
  and the compact `marks` `RichTextEditor` for the reply, which is stored as the plain body plus a
  message Delta (`comms.auto_responses.message_delta`) and sent formatted.

FLAG: the brief named `--radius-card`, `--radius-pill` and `--elevation-mid`, which do not exist;
built on `--card-radius`, `--radius-full` and `--elevation-medium`.

## The Settings console's in-place navigation

_feature components, Decision #699._

These live in `apps/web/features/settings/` and are not roster entries; §D.12 describes the
behaviour.

- **`SettingsBody`** (component) is the page's frame. It holds the persistent `SettingsSwap`
  island and the `settings-body` Partial, and keys the page's islands by a per-request stamp
  so a swap always remounts them (#51).
- **`SettingsSwap`** (island, outside the partial) owns the swap. It runs on the shared swap engine
  (`startPartialSwap`, `apps/web/utils/partial-swap.ts`, Decision #704), which every surface that
  swaps in place uses. The engine decides in the capture phase which clicks the navigation runtime is about to take
  (`clientNavClickOf`, `apps/web/utils/client-nav.ts`) and confirms each one as it bubbles past
  `window`. It runs `aria-busy` and the top progress line, draws the skeleton after 180 ms unless
  a `PerformanceObserver` has already seen the partial fetch complete (`isPartialFetch`), and
  returns focus to the arriving page's `h1` when the swap took it. It runs every component's
  unmount untracked (#704 (E)), so a departing cleanup that reads a signal never stalls the next
  swap. The island adds the console's polite "Loading …" line and its skeletons, and sends its
  events through the engine's `partialNavChannel("settings")`.
- **`SettingsNavSync`** (island, inside the partial) is a hidden marker. It announces the arriving
  section, marks and label on `pj:settings-nav`, which the lane, the trail and the swap host hear.
- **`SettingsTrail`** (island, in the band's partial) is the band's `Breadcrumb`. When a swap
  starts, the swap host announces its destination on `pj:settings-nav-start`; the trail and the
  lane's highlight move there at once and settle on the arrival.
- **`SettingsSectionSkeleton`** (`SettingsPageSkeleton` · `SettingsHubSkeleton` ·
  `SettingsBlocksSkeleton`) is the section-shaped `SkeletonRegion` (§Decision #697 style: `1em`
  lines inside the real type elements, cards on `--surface-1` lifting the shimmer pair one step).
  It renders the real `SectionHead`, one group card per block and two rows per card, up to four
  blocks. The `?settings=` modal shows the same blocks, flat, while a section loads.
