# The seller catalogue: `/catalogue`

> **Status: built** (work orders C0–C17, 2026-10-14 and 15). How the console, the item workspace, the
> availability scheduler and their contracts fit together. Decision #217 holds the rulings (flags
> **a**–**m**); the seller's write contract is [`service-creation.md`](service-creation.md). Section
> numbers are the plan's. Its audit of the old catalogue (§1), the questions it put to the owner (§2),
> its test and doc plan (§10) and its risk list (§11) are gone:
> `git show d684ae86:documentation/flows/CATALOGUE_REBUILD.md`.

## 3. Information architecture

### 3.1 `/catalogue`: global console

```
┌ Lane ─────────────┬ Header band ──────────────────────────────────────────┬ Panel ─────────┐
│ STATUS            │ Catalogue           ⟨Listings|Analytics|   $4,820 ▲12%  │ (docked ≥1280) │
│  ◉ Published    9 │ 9 of 14 live · 4.8   Clients⟩    Gross · 30 days  …  │ Client drawer  │
│  ✎ Drafts       2 ├───────────────────────────────────────────────────────┤ when ?client=  │
│  ⏸ Paused       1 │ ⟪All ▾⟫ [Search…] 12 listings      ⟨Sort⟩ [+ New]    │                │
│  ▣ Archived     2 │ ↑ sticky .fx-toolbar                                   │                │
│ HIGHLIGHTS …      │ Main canvas: ?view=listings → grid/table               │                │
│ DELIVERY MODEL …  │              ?view=analytics → AnalyticsCanvas         │                │
│ CREATE CATEGORY … ├───────────────────────────────────────────────────────┤                │
│ ◫  [+ New ▾]      │ Footer: zoom  ⇄  batch bar (n selected)                │                │
└───────────────────┴───────────────────────────────────────────────────────┴────────────────┘
```

- **Lane** (Decision #323: one layout on `/catalogue` and `/catalogue/[id]`; Decision #785: a
  `MiddleLane`).
  - Tabs: Listings · Analytics · Clients · Promotions, the console's views. They switch the canvas in
    place on `/catalogue` and are links back to the console beside a listing.
  - Head: `LaneSearch` and the shared Filter popover (`CatalogueFilterPopover`: sort + direction,
    Status, Highlights, Delivery model (services only), CREATE category as icon-only multi-select
    toggles, and the Teams selector), then a `LaneToggleRow` quick bar of the Status ⟷ Highlights
    icons. No facet carries a count. The last status cannot be released (an empty set reads as
    the default).
  - Body: `LaneSection`s — Your listings (its title links to the console), then one per team whose
    Catalogue the viewer may open, less the acting team ("<team> listings", linked to
    `/teams/:h/catalogue`, rows to the team's listing routes). Rows are `ListingLaneRow`; past one
    page a section ends on "View all N listings".
  - Footer: New listing (New product · New service) · Requests and orders (the incoming service requests,
    `/projects?view=engagements&requests=service_request`) · Payout settings.
  - Rail: the four tab icons, search, filter, then one cover a listing, each named by its tooltip.
  - On `/catalogue` the filter is the console URL; on `/catalogue/[id]` the lane holds it and reads
    `/api/catalogue/list`. Filter, team choice and open sections persist in the `pj_catalogue_lane`
    cookie so the server paints the next page's lane as it was left; the scroll offset rides in
    session storage.
- **Header band** (`.cat-band`, shared with the workspace): identity at the start, the sales figures at
  the end. The view switch is the lane's; the band centres it only where there is no such lane, below
  768px and on a team's catalogue (Decision #785).
  - Title over the catalogue's health (`CatalogueHealth`): "9 of 14 live · Rated 4.8", inline
    middot meta text.
  - The view switch (`TabMenu`, centred, 2px `::after` underline on the band's hairline).
  - `CatalogueSales`: gross volume over the window (with its change), orders and conversion, each
    a `tabular-nums` figure over its label, unboxed (a `<dl>`, never tiles — the tiles live in the
    Analytics view). Below a 64rem band only gross stays; below 48rem the group goes.
- **Toolbar** (`CatalogueToolbar`, the shared sticky `.fx-toolbar` of the File, Submissions and
  Members explorers, pinned under the band): on Listings the search docked at the start, then the
  shared Filter popover (which carries the sort), then the type as a bare `Select` (every view); New
  listing below `--bp-md`. Beside the lane the search and Filter show only below `--bp-md` (the lane
  carries them above it, Decision #323). No visible count; the match count is a visually hidden
  `role="status"` (Decision #309).
- **Canvas.** `?view=listings|analytics|clients`.
- **Footer band.** Zoom. While a selection exists it becomes the batch bar: Publish, Pause,
  Archive, Delete (while any selected listing has no buyer history and is the viewer's to delete), Add to collection, Duplicate,
  and Clear. Archive and Delete confirm first (`ListingRemovalDialog`), each worded for what it does.
- **Removal** (Decision #221). Archive is a status and always available; Delete is
  `DELETE /api/catalogue/item?id=` → `catalogue.delete_listing`, offered (card menu, batch bar,
  workspace rig) only when `ListingSummary.deletable` — the viewer may delete it (`catalogue.fn_may_delete_listing`: a
  personal listing's owner; a team listing's creator while still a `publish_listings` holder, or a team
  admin or owner, Decision #500 (A)) and `catalogue.get_listing_engagement` counts no buyer history —
  and refused otherwise (`409` with history, `403` in the door's words when it is not theirs). In a
  team's console the delete dialog names both reasons a selected listing is skipped.
- **Panel.** The client drawer (`?client=@handle`) on `view=clients`. Nothing on the other views.

### 3.2 `/catalogue/[id]`: item workspace

```
┌ Lane ─────────────┬ Header band ─────────────────────────────────────────┬ Panel ──────────┐
│ Search · Filter   │ Brand identity sprint                      ◔ 60% (◫) │ Edit tab:       │
│ Your listings ▾   │ [Draft]                  ⟨Edit|Preview|Analytics|…⟩  │  Live card      │
│ <team> listings ▸ ├──────────────────────────────────────────────────────┤  (real          │
│                   │ Edit: ┃ Basics    Basics · [Media showcase 3×2,      │   ServiceCard)  │
│                   │         Media       slot 1 = cover] · Offer          │  "2 things left"│
│                   │         Offer       (archetype) · Pricing · …        │ Clients tab:    │
│                   │         …           (sticky section rail, #309)      │  client drawer  │
│                   ├──────────────────────────────────────────────────────┤                 │
│                   │ Footer: ● save state · ◯◯◯◯ icon actions · Publish   │                 │
└───────────────────┴──────────────────────────────────────────────────────┴─────────────────┘
```

The header band's tabs lead with their glyphs, and a draft carries the publish checklist's progress
ring before the Card toggle: a Tooltip of what is left, a press to the section that fixes the first
missing line (Decision #310).

| Tab | Canvas | Panel (docked ≥1280; a `Drawer` from a header button below that) |
| :-- | :-- | :-- |
| `edit` | Basics, the Offer, Pricing and (for a session) Availability, then the media showcase, Buyer questions and a folded SEO & reach (§4.3; Decisions #304, #525), beside the sticky `EditSectionNav` rail, laid out as the project setup shell: the rail flush at the start, the stack centred at 44rem (a scrolling tab strip below a 52rem canvas; Decisions #309, #310). | Live feed card, and on a draft one line saying whether it can be published (Decision #781). |
| `preview` | `<iframe src="/catalogue/[id]/simulate?device=">` with a device toggle. | None; the canvas takes the full width. |
| `analytics` | Per-item tiles, funnel, revenue area, keyword table, booking heatmap (sessions), churn. An empty window still draws every chart (axes, gridlines, zero baseline) under a centred `InlineNotice`; a failed read never does (Decision #220). | None. |
| `clients` | This listing's pipeline lanes. | Client drawer (`?client=@handle`). |

---

## 4. Component architecture & UX

### 4.1 Console hierarchy

```
routes/(dashboard)/catalogue/index.tsx            → re-exports features/catalogue/routes/console.tsx
features/catalogue/
  routes/console.tsx                               thin controller: parseConsoleUrl → SSR read → <CatalogueConsole/>
  islands/CatalogueConsole.island.tsx              view router (listings | analytics | clients)
    components/listings/ListingsGrid.tsx           VirtualGrid of ListingCard (selection-aware)
    components/listings/ListingsTable.tsx          virtual table (zoom < threshold)
    components/analytics/AnalyticsCanvas.tsx       shared with the workspace (scope prop)
    components/clients/ClientPipelineBoard.tsx     shared with the workspace (scope prop)
  islands/CatalogueLane.island.tsx                 view tabs + facets + sections + footer actions
  islands/CatalogueHeader.island.tsx               title · search · CatalogueRollups · view TabMenu
  islands/CatalogueFooterRig.island.tsx            zoom/sort ⇄ BatchBar
  islands/CatalogueCreateModal.island.tsx          Quick-Init, mounted by the shell's CreateHost (no /catalogue/new)
  islands/ClientDrawer.island.tsx                  MiddleNavPanel body / <Drawer> below 1280
```

### 4.2 Workspace hierarchy

```
routes/(dashboard)/catalogue/[id].tsx               → features/catalogue/routes/workspace.tsx
routes/(dashboard)/catalogue/[id]/simulate.tsx      → features/catalogue/routes/simulate.tsx (chrome:"bare")
features/catalogue/
  islands/ListingWorkspace.island.tsx               tab router; owns workspace-store hydration
    edit/EditCanvas.tsx                             section rail + stack + scroll-spy → `?section=`
      edit/MediaShowcaseSection.tsx                 ShowcaseGrid + MediaCropPicker (§4.4)
      edit/BasicsSection.tsx                        title · RichTextEditor · CREATE category · skills
      edit/offer/ProductOffer.tsx                   format · licence · attribution · AttachmentList
      edit/offer/OneOffOffer.tsx                    MilestoneEditor · TurnaroundSlider · ScopeChecklist (`LineListEditor`) · revisions
      edit/offer/PipelineOffer.tsx                  StageBlueprintEditor (sequence · price · roles · trigger)
      edit/offer/SessionOffer.tsx                   FormatToggle (solo|cohort) · DurationPicker · count · seats · provider
      edit/offer/TeamRolesEditor.tsx                Direct Deliverable only
      edit/PricingSection.tsx                       archetype-aware money fields (NumberInput + MONEY_FIELD)
      edit/AvailabilitySection.tsx                  PresetBinding + <AvailabilityScheduler/> (sessions only)
      edit/IntakeSection.tsx                        IntakeBuilder (≤12, ids immutable after publish)
      edit/SeoSection.tsx                           SerpPreview · meta title/description · TagCombobox (≤10)
    preview/PreviewCanvas.tsx                       device toggle + iframe + reload-on-saved
    analytics/AnalyticsCanvas.tsx (shared)
    clients/ClientPipelineBoard.tsx (shared)
  islands/ListingHeader.island.tsx                  title · status · centred TabMenu · Card icon toggle
  islands/ListingActionRig.island.tsx               save status · icon-only lifecycle actions · Publish (lock + missing list)
  islands/ListingInspector.island.tsx               panel body: LiveCardPreview + ReadinessLine (#781) + PromotionPanel (#454) | ClientDrawer
```

### 4.3 Archetype → section matrix

`formArchetypeOf(kind, serviceType)` maps `product`, `Pipeline`, `One-Off`, `Direct Deliverable`,
`Session` and `Group Session` to the five form archetypes `product`, `pipeline`, `one_off`,
`session` and `cohort`. Direct Deliverable uses the `one_off` form and adds Team roles.

| Section | product | one_off (+direct) | pipeline | session | cohort | Writes |
| :-- | :-: | :-: | :-: | :-: | :-: | :-- |
| Basics (title, CREATE, delivery model, description, skills — #305) | ● | ● | ● | ● | ● | `listings.*`, `listing_skills`, `create_category` |
| Media showcase | ● | ● | ● | ● | ● | `catalogue.listing_media`, `blueprint.cover_file_id` |
| Format, licence, attribution, attachments | ● | | | | | `products.format`, `licence`, `attribution_required`, `file_manifest` |
| Milestones (StageFlow showcase, #45); none on a Direct Deliverable (#525) | | ● (not direct) | | | | `blueprint.stage_template` |
| Turnaround (`MilestoneSlider`) | | ● | per stage | | | `blueprint.turnaround_days` (new) |
| Scope checklist | | ● | per stage | | | `blueprint.deliverables` |
| Team roles | | direct only | ● | | | `blueprint.team_roles` |
| Stage blueprint (sequence, price, roles, trigger, chain) | | | ● | | | `blueprint.stage_template` (extended, §7.1) |
| Revisions, in Pricing: Unlimited (a free extra round), or a free count and an extra round of at most half the price (#525) | | ● | ● (per stage) | | | `listings.free_revisions`, `extra_revision_price_cents` |
| Format toggle (solo or cohort): retired by #525, Basics' delivery model is the choice | | | | | | — |
| Session length (a `Slider` beside a minutes `NumberInput`, #525) and the plan summary, linking to `/catalogue/[id]/plan` for the count, order, titles and descriptions | | | | ● | ● | `blueprint.session_minutes`, `session_count`, `session_plan` |
| Seats and enrolment | | | | | ● | `seats_per_session`, `max_seats_per_cohort`, `allow_continuous_enrollment` |
| Conferencing provider | | | | ● | ● | `blueprint.meeting_provider` (new; NULL means `fn_conferencing_provider`) |
| Availability scheduler | | | | ● | ● | `blueprint.availability_preset_id` and presets (§5) |
| Buyer questions: a summary here, the builder at `/catalogue/[id]/questions` (#525) | | ● | ● | ● | ● | `blueprint.intake_fields` |
| SEO and reach | ● | ● | ● | ● | ● | `listings.seo_title`, `seo_description`, `listing_tags` (≤10) |

Section-level UX rules:
- **One column of sections**, each a `<section aria-labelledby>` heading in the section-header
  register, separated by spacing (`--space-7` above a heading, `--space-3` below it, `--space-4`
  between rows, #525). There are **no boxed section cards** (§3.6). SEO & reach opens folded: a
  flush `Accordion` whose `h2` header is the heading.
- **Unboxed rows.** The scope checklist is a list of `Icon('check')` rows with inline edit,
  drag-reorder through `@projective/ui/dnd`, and Enter to add a row below. Milestones and stages
  render as a numbered `Timeline` with inline fields. Only interactive controls carry borders.
- **Money fields.** Every money field is the project setup form's: `NumberInput` with the app-wide
  `MONEY_FIELD` preset and `moneyDigits(currency)` (`apps/web/utils/money-field.ts`) — the
  currency symbol as the leading adornment, steppers and icon scrub by whole units, Ctrl for the
  currency's minor unit — in the listing currency, in major units. No raw `type="number"`.
- **Changing the delivery model** is allowed only while the listing is a draft. Afterwards, Basics
  shows the model as text with an "Archive & recreate" explanation, because a model change on a
  live listing would orphan bookings.

### 4.4 Media showcase grid (`pf-showgrid` parity)

**Package split.** The UI package cannot depend on `features/files` (`AssetPicker`), so the work is
split in two:
- **`@projective/ui/display` `ShowcaseGrid`.** Pure presentation: six slots, 16:10, slot-1 cover
  semantics, keyboard reorder. It renders the BEM block `ui-showgrid`.
- **`features/files/components/showcase/ShowcaseSlots.tsx`.** Wires the grid to `MediaCropPicker`
  in media mode. Both the profile `MediaSection` and the catalogue `MediaShowcaseSection` mount
  it, and `pf-showgrid` CSS is retired.

```ts
/** One slot as the grid renders it — structural (no @projective/types import in packages/ui). */
export interface ShowcaseGridSlot {
	position: 1 | 2 | 3 | 4 | 5 | 6;
	kind: "image" | "video";
	thumb: string;          // 16:10 rendition md tier
	alt: string;
	placeholder?: string;   // blurhash data URI
	pending?: boolean;      // rendition being cut
}
export interface ShowcaseGridProps {
	slots: readonly ShowcaseGridSlot[];             // sparse; missing positions render empty
	coverLabel?: string;                             // "1 · Cover"
	onAdd: (positions: number[]) => void;            // empty slot → all empty positions, pressed first
	onReplace: (position: number) => void;
	onRemove: (position: number) => void;
	onReorder: (from: number, to: number) => void;   // refuses video → 1
	onEditAlt?: (position: number) => void;
	disabled?: boolean;
	class?: string;
}
```

| BEM | Role |
| :-- | :-- |
| `.ui-showgrid` | `<ol>`. Grid with 3 columns, or 2 below `--bp-md` (`max-width: 767.98px`). The cover spans 2×2 from `--bp-lg` up (`.ui-showgrid--hero`, `min-width: 1024px`). |
| `__cell` | `<li>`. `data-position`, `data-primary` on slot 1, and `data-dragging` / `data-drop-target`. |
| `__filled` / `__empty` | `aspect-ratio: 16 / 10`. Empty slots use `--surface-2` with a dashed `--outline-variant` border, because they are interactive. |
| `__mark` | Play badge (video). |
| `__overlay` / `__action` | Replace, Alt text and Remove. Shown on hover or focus-within; always shown on `(hover: none)`. |
| `__label` | "1 · Cover" or the slot number (`--text-xs`, `--text-secondary`). |
| `__status` | `aria-live="polite"` "Preparing 16:10 rendition…". |

**Interaction.**
- Drag to reorder: pointer through `@projective/ui/dnd`. With the keyboard, Space lifts a slot,
  the arrows move it, Space drops it and Esc cancels, with live-region announcements.
- Dropping a video on slot 1 is refused with an inline reason.
- Removing slot 1 promotes the first remaining **image**. If none remains, the publish gate reports
  "Add a cover image" — and on a **published** listing the save is refused (`PG422` `a cover image`,
  Decision #494 (d)): it keeps a cover until it is paused. A published Pipeline keeps its last stage
  the same way.

**Pipeline.**
- `MediaCropPicker` is opened with `target: "showcase"`, `allowVideo: positions.some(p => p !== 1)`
  and `max = empty positions`.
- `onSave` goes to `POST /api/catalogue/media` → `CatalogueBackendService.applyMedia`. That reuses
  `ProfileBackendService.applyMedia`'s rendition cut, extracted to a shared
  `services/media/showcase-rendition.ts`, then writes the `listing_media` rows and mirrors the
  cover.
- The library admission path (quarantine → sniff → WebP tiers) is unchanged (#119). There is
  **no URL input anywhere**.

### 4.5 Rich controls introduced

| Control | Home | Notes |
| :-- | :-- | :-- |
| `MoneyInput` | `@projective/ui/fields` | Minor units in and out, currency adornment, locale grouping on blur, `inputmode="decimal"`. No longer used by the catalogue: its money fields are `NumberInput` + `MONEY_FIELD`, the same as project setup. |
| `DurationPicker` | `@projective/ui/fields` | `SelectButton` preset (15, 30, 45, 60, 90) plus a "Custom" stepper (5–600). |
| `NumberStepper` | `@projective/ui/fields` | − / + buttons with `role="spinbutton"`. Arrow keys step by 1, PageUp / PageDown by 10, Home / End go to the bounds. |
| `TagCombobox` | `@projective/ui/fields` | ARIA 1.2 combobox with a chip list and `max`. Suggestions are injected (`/api/search/suggest-tags`). Enter or comma commits, Backspace removes the last chip. |
| `TurnaroundSlider` | app | Composes `MilestoneSlider` with `milestones=[1,2,3,5,7,10,14,21,30]` days. |
| `SerpPreview` | app | Pure display of `serpSnippet()` (§7.1): title truncated near 60 characters, description near 155, and the URL `projective.com › view › svc-…`. |
| `ShowcaseGrid` | `@projective/ui/display` | §4.4. |
| `AvailabilityScheduler` | `@projective/ui/calendar` | §5. |
| Charts | `@projective/ui/display/charts` | §4.7. |

Each new `@projective/ui` component lands with its `DESIGN_SYSTEM.md` §C.1 roster row (§3 gate 5).

### 4.6 Preview fidelity

1. **One adapter.** Extract the listing-row → `ServiceItem` / `ProductItem` mapping out of
   `live-catalog.ts#assemble` into the pure
   `packages/types/explore/listing-card.ts#listingCardItem(detail)`. Both the explore assembler and
   the workspace's live card call it. `buildPreviewItem` is deleted. A contract test asserts
   `assemble(rows).services[i]` deep-equals `listingCardItem(detailFromSameRows)` for every seeded
   listing.
2. **Live card.** `LiveCardPreview` renders the real `ServiceCard` / `ProductCard` from
   `listingCardItem(workspace.draft.value)`, so it updates on every keystroke. It lives in the
   **panel**, never a third sticky column, in a `--surface-2` well that sets the card off from the
   panel without a border (Decision #777; a Task or One-off preview sits in the same well). The well
   reserves what an unset field would add later (the title's second line, the price's unit) and gives a
   missing cover its own tile, so filling a field in never resizes the card; a product takes the feed's
   fixed 16:10 frame there. An unset title or price reads "Untitled product" / "Not priced yet" in the
   secondary ink (Decision #781).
   Below 1280 the header's "Card" button opens the same body in a `Drawer`.
3. **Full buyer simulation.**
   - `/catalogue/[id]/simulate` is a dashboard route with `chrome: "bare"`. It reads
     `CatalogueBackendService.previewView(slug, actor)`, an owner-RLS read of the **draft** built
     with the same `EntityView` assembler `/view` uses (`resolveListing` source).
   - It renders `EntityViewPage` with `simulation={true}`, so the conversion lane, archetype and
     `resolveCta` are all real (#78–#80).
   - The Preview tab frames it in an iframe at desktop (1280 px, scaled to fit) or mobile
     (390 × 844).
   - It reloads when the workspace save state flips to `saved`, so the preview always shows stored
     truth.
   - A simulation banner (an `InlineNotice` at the top of the frame) states that buttons are
     simulated (flag **j**).

### 4.7 Analytics

| Metric | Definition (window W) | Source |
| :-- | :-- | :-- |
| Impressions | Count of `interest_events` `impression` for the listing's subject | rollup `listing.impressions` |
| Views | Distinct (session, listing, day) `view` events — one per page shown (`ListingViewBeacon`), kept at most once per viewer per 30 minutes and never for the seller or the owning team (MARKETPLACE SC5); all-time, `listings.view_count` | rollup `listing.views` |
| CTR | clicks ÷ impressions (shown only when impressions ≥ 20) | derived |
| Checkout starts | Basket adds of the listing (`finance.basket_items` created) | rollup `listing.checkout_starts` |
| Orders / bookings | `finance.order_lines` on confirmed or invoiced orders, plus session bookings | rollup `listing.orders` |
| Gross volume | Their gross by currency in `dimensions`, converted only when mixed (`FxService`) | rollup `listing.gross_minor` |
| Conversion | orders ÷ views (shown only when views ≥ 20) | derived |
| Booking heatmap | Booked session starts by (weekday, hour) in the **seller's** timezone | rollup `listing.booking_slot` with `{dow, hour}` |
| Keyword impressions | Impressions with a `query`, grouped by normalised query, k ≥ 5 sessions | rollup `listing.query_impressions` with `{q}` |
| Churn | Cancelled or refunded orders and sittings ÷ orders | rollup `listing.cancellations` |
| Standing impact | Flag **h** | `org` standing events |

**Rendering.**
- `StatTile` row: unboxed, separated by spacing, the value at the display register with
  `tabular-nums`, and the delta as meta text with an arrow glyph. Colour never carries meaning
  alone.
- `AreaChart` for revenue velocity, with a crosshair and a keyboard-scrubbable focus point.
- `FunnelChart`: impressions → views → checkout → orders, each step showing its drop-off
  percentage.
- `HeatmapGrid` (7 × 24): ramp on `--primary` tint steps, plus a pattern overlay under the
  colour-blind overlay.
- A keyword `DataTable`.
- Each chart renders SVG at low density and switches to Canvas2D when its entity count or measured
  frame budget calls for it (flag **m**, §C.5). Either renderer meets the same figure, caption,
  hidden-table and keyboard contract.
- Every chart is a `<figure>` with a `<figcaption>` and a visually hidden `<table>` holding the
  same data.
- Empty and sparse states follow the dev axis `catalogueAnalytics` (§10).

**Dual scope.** `AnalyticsCanvas` takes `scope: { kind: "catalogue"; filter } | { kind: "listing";
slug }` and calls `/api/catalogue/analytics`. The console shows catalogue totals plus a
"Top listings" table whose rows link to `/catalogue/<slug>?tab=analytics`.

### 4.8 CSS split (all token-only)

`features/catalogue/styles/` is split into one file per block:

- `console.css` (`cat-console`)
- `lane.css` (`cat-lane`)
- `listing-card.css` (`cat-card`)
- `listing-table.css` (`cat-table`)
- `workspace.css` (`cat-ws`)
- `edit-sections.css` (`cat-sec`, `cat-edit`)
- `offer.css` (`cat-offer`)
- `seo.css` (`cat-seo`)
- `preview.css` (`cat-preview`)
- `analytics.css` (`cat-an`)
- `clients.css` (`cat-cl`)
- `client-drawer.css` (`cat-cdrawer`)

Rules for all of them:
- **Focus.** Every interactive selector gets `:focus-visible { box-shadow: var(--focus-ring-shadow);
  }`.
- **Breakpoints.** Media queries cannot read custom properties, so a media query uses only the
  literal value of a `--bp-*` token (480 / 768 / 1024 / 1280 px; `max-width: 767.98px` for "below
  `--bp-md`"), with the token named in a comment. Component-internal layout uses container queries.
- **Press feedback.** `transform: scale(var(--cat-press-scale))` only (a block-local token in the same
  family as `--btn-press-scale` / `--ex-press-scale`), and `transform: none` under both
  reduced-motion channels.

---

## 5. The Rule-Based Availability Scheduler

> **Superseded in part by Decision #408 (2026-11-10).** Availability is one layer: every rule is
> working hours and a discovery call is booked anywhere inside them, so goal 1's call layer, step 4
> of §5.2's evaluation, the `layer` field of the rule draft and the `W` / `C` keys below are
> retired. A rule now also carries a swatch colour and, once paid calls are live, a call price of
> its own.

### 5.1 Goals, beyond typical calendar tools

1. **Two layers in one view.** Working hours and call windows are distinct layers (#56). A call
   window is painted as a *subset* band, hatched so it does not rely on colour.
2. **Split shifts are first-class.** One rule carries up to 6 bands, so "Wed 6–12 + 14–19" is one
   rule, not two.
3. **Real recurrence**: weekly with an interval (bi-weekly), monthly by date, monthly by weekday
   ordinal ("2nd Tuesday", "last Friday"), yearly, and one-off dates.
4. **Conditional exceptions** ("skip the 12th unless it is Thursday or Friday"), compiled to
   **pure RFC 5545**. The `BYMONTHDAY=12` set is intersected with `BYDAY` of the *other* weekdays.
   Any condition that cannot be expressed in RRULE is refused at authoring time with a reason, and
   never approximated.
5. **Date-pattern overrides** ("on the 21st, work 15:00–17:00 *instead*") use effect `replace`.
6. **Explainability.** Any date in the preview answers "why?": it lists the rules that contributed,
   the rules that were overridden, and any blackout.
7. **Presets.** Load a template, save the current rules as a preset, bind a service to a preset
   (linked), or override it (fork).
8. **Direct manipulation and a full keyboard model**, so neither mouse nor keyboard is second
   class.

### 5.2 State model

```ts
// @projective/types/scheduling/recurrence.ts
export const RuleEffect = z.enum(["add", "replace", "subtract"]);
/** One band in minutes from local midnight; never crosses midnight (#56) — the editor splits. */
export const BandSchema = z.object({ start: z.number().int().min(0).max(1439), end: z.number().int().min(1).max(1440) })
	.refine((b) => b.end > b.start, "A band must end after it starts.");

/** The human-shaped pattern the editor authors; normalised to an RRULE for storage. */
export const RulePatternSchema = z.discriminatedUnion("type", [
	z.object({ type: z.literal("daily"), interval: z.number().int().min(2).max(30) }), // every day = weekly on all seven (Decision #381)
	z.object({ type: z.literal("weekly"), days: z.array(Weekday).min(1).max(7), interval: z.number().int().min(1).max(8) }),
	z.object({ type: z.literal("monthly_date"), days: z.array(z.number().int().min(-31).max(31).refine((d) => d !== 0)).min(1).max(31), interval: z.number().int().min(1).max(12) }),
	z.object({ type: z.literal("monthly_weekday"), ordinal: z.union([z.literal(-1), z.number().int().min(1).max(4)]), weekday: Weekday, interval: z.number().int().min(1).max(12) }),
	z.object({ type: z.literal("yearly"), month: z.number().int().min(1).max(12), day: z.number().int().min(1).max(31), interval: z.number().int().min(1).max(10).default(1) }),
	z.object({ type: z.literal("once"), date: IsoDate }),
]);
/** "unless it is Thursday or Friday" — compiled into BYDAY of the complement. */
export const RuleConditionSchema = z.object({ unlessWeekdays: z.array(Weekday).max(6).default([]) });

export const AvailabilityRuleDraftSchema = z.object({
	id: z.string().max(40),                 // client id until saved; uuid after
	layer: AvailabilityKind,                // working_hours | call_window
	effect: RuleEffect,
	pattern: RulePatternSchema,
	condition: RuleConditionSchema.default({ unlessWeekdays: [] }),
	bands: z.array(BandSchema).max(6),      // empty + subtract = whole day off
	startsOn: IsoDate,                      // DTSTART anchor (bi-weekly parity!)
	endsOn: IsoDate.nullable(),             // UNTIL
	priority: z.number().int().min(0).max(99).default(50),
	label: z.string().max(80).default(""),
	active: z.boolean().default(true),
});

export const AvailabilityPresetSchema = z.object({
	id: z.string(), name: z.string().min(1).max(60), description: z.string().max(200),
	timezone: IanaTimezone, isDefault: z.boolean(), scope: z.enum(["library", "service"]),
	blueprintId: z.string().nullable(), rules: z.array(AvailabilityRuleDraftSchema).max(64),
	archivedAt: z.string().nullable(),
});
```

**Evaluation per local date D**, in the preset's timezone and for each layer:

1. `base` = the union of the bands of every active `add` rule that occurs on D.
2. If any active `replace` rule occurs on D, `base` = the bands of the **highest-priority** one.
   Ties go to the most recently `startsOn`, then to the lowest rule id.
3. `base` −= the bands of every active `subtract` rule on D. A subtract rule with no bands removes
   the whole day.
4. Clip `call_window` to `working_hours`. The editor warns about any call band that falls outside
   working hours; the evaluator **never silently widens** working hours.
5. Convert to timestamptz with the zone rules. In a DST gap, a band starting in the gap starts at
   the gap's end. In a DST overlap, the first occurrence is used.
6. Subtract `blackout_dates` (absolute).
7. For bookable slots: subtract booked events, then apply buffers and notice from `call_settings`
   or the blueprint.

Every step is a pure function: `occursOn(rule, date)`, `layerBandsFor(preset, date, layer)`,
`evaluate(preset, range) → Occurrence[]` and `explain(preset, date) → Explanation`.

### 5.3 RRULE normalisation

`@projective/types/scheduling/rrule.ts` is a **dependency-free** RFC 5545 subset. Every rule must
round-trip, so `normalise(parse(serialise(x))) ≡ x`.

| Draft | RRULE (DTSTART carried separately as `startsOn`) |
| :-- | :-- |
| Mon–Fri weekly | `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR` |
| Every other Wednesday | `FREQ=WEEKLY;INTERVAL=2;BYDAY=WE` |
| 1st and 15th monthly | `FREQ=MONTHLY;BYMONTHDAY=1,15` |
| Last Friday monthly | `FREQ=MONTHLY;BYDAY=-1FR` |
| Skip the 12th unless Thu/Fri | effect `subtract`, `FREQ=MONTHLY;BYMONTHDAY=12;BYDAY=SU,MO,TU,WE,SA` |
| 21st: 15:00–17:00 instead | effect `replace`, `FREQ=MONTHLY;BYMONTHDAY=21`, bands `[900,1020]` |

- **Supported parts:** `FREQ` (`DAILY`, `WEEKLY`, `MONTHLY` or `YEARLY`), `INTERVAL`, `BYDAY` (with
  an ordinal only under MONTHLY or YEARLY), `BYMONTHDAY` (including negative values), `BYMONTH`,
  `BYSETPOS`, `UNTIL` (a date) and `WKST`.
- **Unsupported:** `COUNT` (use `endsOn`), and `BYHOUR`, `BYMINUTE` and `BYSECOND`, because bands
  carry the time of day. These are refused by Zod with a message.
- **Expansion limits:** expansion stops at `[from, to]`, and at most 2,000 occurrences per rule per
  call.
- **Precision:** expansion iterates dates in civil, timezone-free arithmetic, so it is exact.

`describeRule(draft, locale)` gives the sentence form the rule list shows, for example "Every other
Wednesday from 6 Oct · 06:00–12:00, 14:00–19:00 · working hours".

**Exporting.** `toICalendar(preset, range)` reuses `scheduling/ics.ts`. It emits one `VAVAILABILITY`
component per preset (RFC 7953) with `AVAILABLE` sub-components carrying each `add` rule's RRULE.
Subtract and replace rules are emitted as **evaluated** `EXDATE` / extra `AVAILABLE` instances, so a
consumer that cannot handle precedence still sees the correct result.

### 5.4 The compound component (`@projective/ui/calendar`)

**Packaging.** `packages/ui` does not import `@projective/types`, so the engine is **injected**:
`AvailabilityScheduler` takes `engine: SchedulerEngine` (`evaluate`, `explain`, `describe`,
`validate`). The app passes the `@projective/types/scheduling` implementation. This is the same
adapter pattern the Gantt engine uses. The component is a self-contained block that works the same
inside a `Dialog` or on a full page, because it sizes from its container (container queries) and
not the viewport.

```tsx
<AvailabilityScheduler.Root value={preset} onChange={…} engine={engine} timezone={tz} weekStartsOn={1}>
	<AvailabilityScheduler.PresetBar templates={TEMPLATES} presets={library} binding={…} />
	<AvailabilityScheduler.Toolbar />          {/* layer toggle · snap · view (Week | Month) · undo/redo · help */}
	<AvailabilityScheduler.WeekCanvas />       {/* direct manipulation of the weekly add-rules */}
	<AvailabilityScheduler.MonthPreview />     {/* evaluated result with per-date "why" */}
	<AvailabilityScheduler.RuleList />         {/* sentence rows; select → RuleEditor */}
	<AvailabilityScheduler.RuleEditor />       {/* pattern · condition · bands · effect · range */}
	<AvailabilityScheduler.Issues />           {/* conflicts, call outside work, empty weeks */}
</AvailabilityScheduler.Root>
```

**Internal store** (signals; the context is local to the root):
- `draft: Signal<Preset>`
- `history: Signal<Preset[]>` (undo depth 50)
- `cursor: Signal<{day: 0..6, minute}>`
- `selection: Signal<{ruleId, bandIndex} | null>`
- `layer: Signal<AvailabilityKind>`
- `snap: Signal<5 | 15 | 30>`
- `view: Signal<"week" | "month">`
- `focusMonth: Signal<IsoMonth>`
- derived: `occurrences = computed(() => engine.evaluate(draft, monthRange(focusMonth)))`
- derived: `issues = computed(() => engine.validate(draft))`

**WeekCanvas** (`role="grid"`; 7 columns × 96 quarter-hour rows; the bands are absolutely
positioned buttons):

| Input | Action |
| :-- | :-- |
| Drag on empty | Create a band (snapped) on the active layer. If the day belongs to a weekly `add` rule, the band is added to it; otherwise a new weekly rule is created. |
| Drag a band body or edge | Move it, or resize it. |
| Alt-drag | Duplicate to another day. |
| Shift-click days | Apply the band to several days. |
| Arrow keys | Move the cursor (one snap step vertically, one day horizontally). |
| Enter | Create a 1 h band at the cursor, or open the selected band in `RuleEditor`. |
| Shift + ↑/↓ | Resize the selected band's end. Alt + Shift + ↑/↓ resizes its start. |
| Alt + ↑/↓/←/→ | Move the selected band in time or across days. |
| Ctrl/Cmd + D | Duplicate to the next day. |
| Delete / Backspace | Remove the band. Removing the last band removes the rule, with undo. |
| `W` / `C` | Switch the active layer to working hours or call window. |
| `[` / `]` | Previous or next month (`MonthPreview`). |
| Ctrl/Cmd + Z, Shift + Ctrl/Cmd + Z | Undo, redo. |
| `?` | Shortcut sheet (`Dialog`). |

Overnight drags (for example 23:00 → 01:00) are stored as two bands, and drawn joined by a
continuation mark (#56).

**Accessibility.**
- Each band is a `button` with
  `aria-label="Wednesday, 06:00 to 12:00, working hours, rule: Every other Wednesday"`.
- An `aria-live="polite"` region announces create, move, resize and delete.
- In the grid, `aria-rowindex` and `aria-colindex` describe time and day.
- **High contrast.** Working hours are a solid `--surface-3` band with a `--outline` edge. Call
  windows are an `--accent`-tone band with a 45° hatch (`repeating-linear-gradient` from tokens).
  Subtract and blackout are crossed hatching. Every state is distinguishable without colour.
- **Reduced motion.** Drag ghosts snap without a spring.

**MonthPreview.**
- Each date cell shows evaluated band bars for both layers and a summary ("7h · calls 3h").
- Hover, focus or Enter opens a `Popover` with `explain()`, for example: "Rule *Skip the 12th
  unless Thu/Fri* removed 09:00–17:00 · Override *21st afternoons* replaced working hours".
- Dates under a blackout show their label only when `label_is_public` is set or the viewer owns
  the schedule.

**RuleEditor.**
- Pattern `SelectButton` (Weekly · Monthly by date · Monthly by weekday · Yearly · One date),
  followed by the controls specific to that pattern.
- "Unless it's…" weekday chips, shown only for patterns where they compile.
- A band list (up to 6) of time-range rows using a `TimeRangeField` (two `InputMask` `HH:MM`
  fields with stepper keys).
- Effect: Add · Replace the day · Remove.
- Date range.
- A live sentence from `describeRule`, and the raw RRULE in a collapsed "Advanced" disclosure. That
  field is editable: paste an RRULE, and it is parsed or rejected with a reason.

### 5.5 Presets

- **Templates.** These are pure constants (`scheduling/templates.ts`), not rows.
  - **General Freelancer Availability.** Mon–Fri 09:00–17:30 working; calls 10:00–12:00 and
    14:00–16:00.
  - **VIP Intensive Advising.** Tue and Thu 07:00–09:00 and 18:00–20:00 calls (working the same);
    every other Saturday 10:00–13:00.
  - **Evening Sprints.** Mon–Thu 18:00–22:00 working; calls 18:00–19:00.
- **Library presets** are rows (`scope = 'library'`). Exactly one is the default
  (`is_default`, enforced by a partial unique index).
- **Binding a service.**
  - `service_blueprints.availability_preset_id` holds either a library preset (linked; edits to
    the preset flow to every bound service) or a service-scoped preset (`scope = 'service'`, a
    fork).
  - NULL means the default preset.
  - The binding line is plain text plus actions: "Uses **General** · Edit preset · Override for
    this service". Once forked: "Custom for this service · Revert to General · Save as preset".
- **Archiving.** A preset is archived, never deleted. A bound service falls back to the default,
  and the archive confirm lists every affected service first.

### 5.6 Persistence and gate

1. `PUT /api/scheduling/presets` → `ScheduleBackendService.savePreset(input, actor)`.
   - Zod-validates the input, and re-validates every RRULE with the same parser.
   - Writes the preset, its rules and its bands through the invoker RPC
     `scheduling.save_availability_preset`, under the RLS predicate `fn_can_manage_schedule`.
   - Then calls `compileOccurrences(presetId, horizon)`, which runs the TypeScript evaluator over
     today → +120 d and writes spans through the definer door
     `scheduling.replace_preset_occurrences(p_preset, p_from, p_to, p_spans jsonb)`. That door is
     executable by `service_role` only.
2. **Horizon job** (`scheduling-availability-horizon`): daily at 03:05 UTC, registered in
   `ops.scheduled_jobs`, dispatched over HTTP to `POST /api/scheduling/cron/horizon` with the Vault
   bearer (#203). It recompiles any preset whose `compiled_through` is earlier than today + 90 d.
3. **Gate.** `scheduling.fn_band_covers(…)` gains a preset branch: if the booking's blueprint has
   a resolved preset, coverage means "inside one `availability_occurrences` span of the right
   layer". Otherwise it uses the existing weekday-band logic. `fn_book_session_slot` (#211) and
   `request_discovery_call` (with a `service_blueprint_id`) inherit this through the predicate.
4. **Mirror for legacy readers.** When the **default** preset is saved, its weekly `add` rules
   whose interval is 1 (the only weekly-band-expressible subset) are mirrored into
   `availability_rules` (`save_owner_availability` path). `/[handle]/availability` and discovery
   calls keep working. Anything richer is reported in the UI ("Your profile's call booking uses
   the weekly part of this preset"), per flag **d**.

---

## 6. Routing, middle-nav & state contracts

### 6.1 Routes

| Route | Controller | Slots (lane · header · footer · panel) |
| :-- | :-- | :-- |
| `/catalogue` | `features/catalogue/routes/console.tsx` | `CatalogueLane` · `CatalogueHeader` · `CatalogueFooterRig` · `ClientDrawer` (only on `view=clients` with `client`) |
| `/catalogue/[id]` | `…/routes/workspace.tsx` | `CatalogueLane` (outline mode) · `ListingHeader` · `ListingActionRig` · `ListingInspector` |
| `/catalogue/[id]/simulate` | `…/routes/simulate.tsx` | `chrome: "bare"`, no slots |
| `/catalogue/new` | **none** | The `[id]` controller runs `isSlug(id, "service" \| "product")` **before** any read; any other value gets a 303 to `/catalogue?create=1`. A contract test asserts that no route file matches `catalogue/new` and that `/catalogue/new` never renders a form. |

### 6.2 URL contract (pure resolvers, `@projective/types/catalogue/url.ts`)

```ts
export const ConsoleView = z.enum(["listings", "analytics", "clients"]);
export const WorkspaceTab = z.enum(["edit", "preview", "analytics", "clients"]);
export const EditSection = z.enum(["basics", "media", "offer", "pricing", "availability", "questions", "seo"]);
export const PreviewDevice = z.enum(["desktop", "mobile"]);
export const ConsoleScope = z.union([
	z.literal("all"), z.literal("product"), z.literal("service"),
	z.string().regex(/^model:(pipeline|one_off|direct_deliverable|session|group_session)$/),
	z.string().regex(/^collection:[a-z0-9-]{1,60}$/),
]);
export const ClientKey = z.string().regex(/^@[a-z0-9_]{2,30}$/);   // a buyer handle — never a uuid (#88)

// The facets are lists (Decision #221): `?status=draft,paused` · `?model=pipeline,session` ·
// `?category=educate,test`, canonical order, unknown values dropped. `status` is never empty and
// defaults to draft · published · paused (Archived off), a default the href omits.
export interface ConsoleUrlState { view; type; status: ListingStatus[]; model: ServiceType[]; create: CreateCategory[]; sort; dir; search; period; scope; client?; createOpen: boolean }
export interface WorkspaceUrlState { tab; section?; device; period; client? }
export function parseConsoleUrl(url: URL): ConsoleUrlState;          // total: bad values → defaults
export function consoleHref(state: Partial<ConsoleUrlState>): string; // canonical param order, defaults omitted
export function parseWorkspaceUrl(url: URL): WorkspaceUrlState;
export function workspaceHref(slug: string, state: Partial<WorkspaceUrlState>): string;
/** `?scope=<listing slug>` on the console → the one per-item home (flag l). */
export function scopeRedirect(url: URL): string | null;
```

**URL invariants.**
- **Resolvers are total.** An unknown value falls back to its default and never throws.
- **One home per thing.** The tab, view and client are always in the URL, so a reload or a shared
  link restores the same screen.
- **Navigation.** Switching tabs uses `history.pushState`, and slot islands subscribe to
  `popstate` through `urlState` signals. The SSR-resolved slots read the same parser, so the first
  byte is right.

### 6.3 Slot resolver additions (`_layout.tsx`)

- `catalogueLaneFor(url, context, actor, req)`: one lane; the filter comes from the URL on the console
  and from the `pj_catalogue_lane` cookie on a listing, chosen by path depth (Decision #323).
- `catalogueHeaderFor` and `catalogueFooterFor`: extended for tabs and the batch bar.
- **New** `cataloguePanelFor(url, context, actor)`, added to the panel ladder:
  `conversationPanelFor ?? channelPanelFor ?? cataloguePanelFor`.
- The panel is open when `?client=` is present, or `tab=edit` at ≥1280 (toggled by the inspector
  button, persisted with `LocalKeys.CATALOGUE_INSPECTOR`).

### 6.4 Signal stores

```ts
// features/catalogue/core/console-store.ts
export const consoleUrl = signal<ConsoleUrlState>(…);         // hydrated from SSR, synced to history
export const listingsPage = signal<CataloguePage | null>(null);
export const listingsBusy = signal(false); export const listingsError = signal<string | null>(null);
export const selection = signal<ReadonlySet<string>>(new Set()); // listing slugs
export const selectionAnchor = signal<string | null>(null);     // shift-range
export const batchState = signal<{ running: boolean; results: BatchOutcome[] }>(…);
export const rollups = computed(() => listingsPage.value?.stats ?? null);
export function setConsoleUrl(patch: Partial<ConsoleUrlState>, mode?: "push" | "replace"): void;
export function toggleSelect(slug: string, range?: boolean): void; export function clearSelection(): void;

// features/catalogue/core/workspace-store.ts
export const workspaceUrl = signal<WorkspaceUrlState>(…);
export const saved = signal<ListingDetail>(…);               // last server-acknowledged
export const draft = signal<ListingDetail>(…);               // edited copy
export const dirtyPaths = computed(() => diffPaths(saved.value, draft.value));
export const saveState = signal<"saved" | "dirty" | "saving" | "error" | "conflict">("saved");
export const readiness = computed(() => publishReadiness(draft.value));
export const cardItem = computed(() => listingCardItem(draft.value));
export function edit<K extends keyof ListingDetail>(key: K, value: ListingDetail[K]): void; // marks dirty + schedules save
export function flush(): Promise<void>;                     // pagehide → sendBeacon fallback
export function requestStatus(next: ListingStatus): Promise<void>;
```

**Concurrency.** `UpdateListingInput.expectedUpdatedAt` is checked by `save_listing`. On a mismatch
it raises `PC409`, the service returns 409, and the store enters `conflict`. A `ConfirmDialog` then
offers "Reload theirs" or "Overwrite with mine".

---

## 7. Zod contracts

### 7.1 `@projective/types/catalogue` (new and changed modules)

| File | Exports |
| :-- | :-- |
| `url.ts` | §6.2 |
| `archetype.ts` | `FormArchetype = z.enum(["product","pipeline","one_off","session","cohort"])`, `formArchetypeOf(kind, serviceType)`, `sectionsFor(archetype, serviceType): EditSection[]` |
| `media.ts` | `ListingMediaSlotSchema { position 1–6, kind, fileId (uuid), thumb, src, alt ≤200, placeholder?, pending? }`, `SHOWCASE_SLOTS = 6`, `ApplyListingMediaSchema { listingId, choices: MediaChoice[] ≤6 }`, `ReorderListingMediaSchema`, `coverOf(slots)` |
| `offer.ts` | `ProductOfferSchema { format, licence: "personal"\|"commercial"\|"extended", attributionRequired, attachments: AttachmentRef[] ≤24 }`; `MilestoneSchema` = re-export of `BlueprintStageSchema` extended with `{ startTrigger: StartTrigger, lagDays 0–90, chainReaction }`; `OneOffOfferSchema { milestones ≤12, turnaroundDays 1–90, scope: string ≤140 [] ≤24 }`; `PipelineOfferSchema { stages 1–12 }`; `SessionOfferSchema { format: "solo"\|"cohort", minutes ∈ {15,30,45,60,90} ∪ 5–600, count 1–52, seats?, continuousEnrollment, meetingProvider: ProviderSlug \| null, presetBinding }`; `TeamRoleSchema` (re-export) |
| `seo.ts` | `ListingSeoSchema { seoTitle ≤70, seoDescription ≤160, createCategory: CreateCategory \| null, tags ≤10 × ≤40 }`, `serpSnippet(input): { title, url, description, truncated: {title, description} }` |
| `analytics.ts` | `AnalyticsScope` (discriminated union), `AnalyticsPeriod = CataloguePeriod ∪ "12m"`, `MetricTile { key, value, label, delta \| null, sufficient }`, `SeriesPoint`, `FunnelStep`, `HeatCell { dow, hour, value }`, `KeywordRow`, `CatalogueAnalyticsSchema` |
| `clients.ts` | `ClientLane = z.enum(["inquiries","active","action_required","closed"])`, `EngagementKind = z.enum(["inquiry","quote","discovery_call","order","session_booking","pipeline_project"])`, `ActionReason = z.enum(["revision_requested","reschedule_open","handshake_pending","dispute_open","inquiry_unanswered","submission_pending"])`, `ClientEngagementSchema`, `ClientSummarySchema`, `ClientPipelineSchema`, `laneOf(engagement)` (**pure, derived from existing statuses**) |
| `batch.ts` | `BatchActionSchema = z.discriminatedUnion("action", [{action:"status", status}, {action:"collection", name}, {action:"duplicate"}])`, `BatchInputSchema { ids ≤100, … }`, `BatchOutcomeSchema { id, ok, message? }` |
| `catalogue.ts` (changed) | `ListingDetail` replaces `media` with `ListingMediaSlot[]` and `availability` with `availabilityBinding`, and gains `offer` (a discriminated union by archetype) and `seo`. `UpdateListingInput` takes the same, plus `expectedUpdatedAt`. `publishReadiness` now requires a slot 1 image, a price, the archetype minimums (pipeline: 1 or more stages; session: a preset that yields at least 1 window in the next 30 days) and the SEO title fallback. |

### 7.2 `@projective/types/scheduling` (new)

| File | Exports |
| :-- | :-- |
| `rrule.ts` | `RRuleParts`, `parseRRule(s): Result<RRuleParts>`, `serialiseRRule(p)`, `expandRRule(p, startsOn, range, cap)` |
| `recurrence.ts` | §5.2 schemas, `draftToRRule(draft)`, `rruleToDraft(s, startsOn)` (or `null` when the result is not representable as a draft, and the Advanced field then keeps the raw rule) |
| `evaluate.ts` | `occursOn`, `layerBandsFor`, `evaluate`, `explain`, `validate → Issue[]` |
| `describe.ts` | `describeRule`, `describePreset` |
| `templates.ts` | `SCHEDULE_TEMPLATES` (§5.5) |
| `presets.ts` | `SavePresetInputSchema`, `BindListingAvailabilitySchema { listingId, mode: "default"\|"preset"\|"override", presetId? }`, `OccurrenceSpanSchema` |

---

## 8. Database strategy

**All changes are edits in place** in the consolidated files (§1). Each one ships with Zod, the
`documentation/database/*` update and a rolled-back probe under `supabase/probes/`.

| File | Change |
| :-- | :-- |
| `00000004_enums_domains.sql` | `scheduling.rule_effect ('add','replace','subtract')`, `scheduling.preset_scope ('library','service')`, `catalogue.product_licence ('personal','commercial','extended')` |
| `00000014_tables_marketplace.sql` | `service_blueprints`: add `turnaround_days smallint CHECK 1–90`, `meeting_provider text CHECK (… same set as events)`, `availability_preset_id uuid` (the FK goes in `00000031` because the dependency is circular). The `stage_template` element shape is documented to include the trigger fields. |
| `00000016_tables_comms.sql` | `dm_threads.subject_listing_id` (flag **g**). The FK goes in a trailing fk file if ordering requires it. |
| `00000018_tables_search.sql` | `interest_events.event_type` CHECK adds `'view'`. `services_index` and `catalogue_index` add `tags text[] NOT NULL DEFAULT '{}'`. |
| `00000022_tables_scheduling.sql` | New: `availability_presets(id, schedule_id → schedules CASCADE, scope, blueprint_id → service_blueprints NULL, name, description, is_default, compiled_from date, compiled_through date, archived_at, created_at, updated_at; UNIQUE(schedule_id, name) WHERE archived_at IS NULL; partial UNIQUE(schedule_id) WHERE is_default AND archived_at IS NULL; CHECK (scope='service') = (blueprint_id IS NOT NULL))`. Also `recurrence_rules(id, preset_id CASCADE, kind availability_kind, effect rule_effect, rrule text CHECK length ≤ 400, starts_on date, ends_on date NULL, priority smallint, unless_weekdays smallint[], label, is_active, position, timestamps)`, `recurrence_rule_bands(rule_id CASCADE, position, start_minute, end_minute, CHECK as availability_rules)` and `availability_occurrences(preset_id CASCADE, kind, starts_at, ends_at, rule_ids uuid[], CHECK ends_at > starts_at)`. |
| `00000023_tables_catalogue.sql` | `listings`: add `seo_title varchar(70)`, `seo_description varchar(160)`, `create_category org.create_category NULL`. `listing_media`: position 1–6, `file_id NOT NULL`, **drop `url`**, add `kind`, `rendition_file_id`, `poster_file_id`, and the CHECK `position = 1 ⇒ kind = 'image'`. `products.licence` becomes `catalogue.product_licence`. **Drop `listing_availability`.** |
| `00000031_tables_fk_scheduling.sql` | `service_blueprints.availability_preset_id → availability_presets ON DELETE SET NULL`. |
| `00001170_functions_catalogue.sql` | `save_listing` gains the keys `offer`, `seo`, `create_category`, `expected_updated_at` (PC409), `stage_template`, `team_roles`, `deliverables`, `turnaround_days`, `session_minutes`, `session_count`, `meeting_provider`, `licence`, `format`, `attribution_required` and `file_manifest`. It loses `media`, which moves to its own door, and `availability`. New: `catalogue.apply_listing_media(p_listing, p_slots jsonb)` (validates slot 1 is an image, mirrors `cover_file_id`) and `catalogue.set_listings_status(p_listings uuid[], p_status)` (per-row outcome jsonb; the publish gate runs per row). `set_listing_status`'s gate reads slot 1. A tag count trigger enforces at most 10. |
| `00001175_functions_marketplace_instantiate.sql` | Per stage, map `startTrigger`, `lagDays` and `chainReaction` into `project_stages.start_trigger_type` (`public.start_trigger_type`), `start_dependency_stage_id` (the previous stage), `start_dependency_lag_days` and `chain_reaction`. |
| `00001300_functions_comms_channels.sql` | The inquiry-thread opener accepts and stores `subject_listing_id`. |
| `00001400_functions_search.sql` | `sync_service_to_index` / catalogue sync build fts as `setweight(title,'A') ‖ setweight(tags,'B') ‖ setweight(description_text,'C')`. A trigger on `listing_tags` touches the index row. |
| `00001510_functions_scheduling.sql` | New: `save_availability_preset` (invoker), `replace_preset_occurrences` (definer, service role only), `fn_preset_for_blueprint(uuid) → uuid` and `fn_occurrence_covers(preset, kind, from, to)`. `fn_band_covers` gains the preset branch (§5.6). |
| `00001600_functions_analytics.sql` | New `analytics.fn_rollup_listings(p_day date)` (definer, idempotent upsert on the UNIQUE key; metrics per §4.7) and `analytics.fn_backfill_listing_rollups(p_from, p_to)`. `fn_subject_visible('listing', id)` is verified or extended so the listing owner (user, or team member) sees its rows. |
| `00001650_functions_ops_scheduler.sql` + `00005xxx_seed_scheduled_jobs` | Register `analytics-listing-rollups` (daily 02:10 UTC, SQL) and `scheduling-availability-horizon` (daily 03:05 UTC, HTTP). |
| `00001170_functions_catalogue.sql` | New `catalogue.get_client_pipeline(p_listing uuid NULL, p_limit int)` (invoker): a UNION over `dm_threads` (service_inquiry + `subject_listing_id`), `marketplace.quote_requests`, `scheduling.discovery_calls` (blueprint), `finance.order_lines` → orders, `projects.session_events` / cohorts by blueprint, `projects.projects.source_blueprint_id` (pipelines), with action reasons joined from `event_reschedules`, paid-revision requests, disputes and submissions awaiting the seller. It returns `ClientEngagement` rows. |
| `0000200x_policies_*` | RLS on every new scheduling table through `fn_can_manage_schedule` (and `fn_can_view_schedule` for read where public). `availability_occurrences` has **no client write policy**. Policies for `listing_media` are unchanged. |
| `0000400x_indexes_*` | `availability_occurrences (preset_id, kind, starts_at)`, `recurrence_rules (preset_id)`, `dm_threads (subject_listing_id) WHERE NOT NULL`, `interest_events (entity_id, event_type, occurred_at)` (if absent) and GIN on `services_index.tags`. |
| Seeds | `db:seed:generate`: rewrite seeded listing media to at most 6 file-backed slots, seed one library preset per seeded freelancer (the "General" template), bind seeded session listings, and seed 90 days of synthetic interest events for the demo personas, then run the backfill. |

**Never touched:** columns or FKs of escrows, wallets and stages. `project_stages` only gains
values written by instantiation; there are no column changes.

---

## 9. Services & routes

The brief's `CatalogueBackendService` and `SchedulingBackendService` map onto **existing**
services. No parallel service is forked.

### 9.1 `CatalogueBackendService` (extended)

```ts
static list(params: CatalogueListParams, actor, displayCurrency): Promise<ServiceResult<CataloguePage>>     // + createCategory, scope
static detail(slug, actor): Promise<ServiceResult<ListingDetail>>
static create(input: CreateListingInput, actor): Promise<ServiceResult<{ listing: ListingDetail }>>        // + createCategory, currency
static update(input: UpdateListingInput, actor): Promise<ServiceResult<ListingDetail>>                     // PC409 → 409
static applyMedia(input: ApplyListingMediaInput, actor): Promise<ServiceResult<ListingMediaSlot[]>>
static reorderMedia(input: ReorderListingMediaInput, actor): Promise<ServiceResult<ListingMediaSlot[]>>
static setStatus(input: SetListingStatusInput, actor): Promise<ServiceResult<ListingSummary>>
static batch(input: BatchInput, actor): Promise<ServiceResult<BatchOutcome[]>>                              // 207-style: ok:true + per-row outcomes
static duplicate(slug, actor): Promise<ServiceResult<{ listing: ListingDetail }>>                          // full copy, media by file_id
static previewView(slug, actor): Promise<ServiceResult<EntityView>>                                         // owner draft → /view assembler
```

### 9.2 New fat services

```ts
// packages/backend/services/catalogue/CatalogueAnalyticsBackendService.ts
static overview(scope: AnalyticsScope, period: AnalyticsPeriod, actor, displayCurrency): Promise<ServiceResult<CatalogueAnalytics>>
// packages/backend/services/catalogue/CatalogueClientsBackendService.ts
static pipeline(scope: { listing?: string; filter?: ConsoleScope }, actor): Promise<ServiceResult<ClientPipeline>>
static client(handle: string, scope, actor): Promise<ServiceResult<ClientSummary>>
// packages/backend/services/scheduling/ScheduleBackendService.ts (extended)
static presets(actor): Promise<ServiceResult<AvailabilityPreset[]>>
static savePreset(input: SavePresetInput, actor): Promise<ServiceResult<AvailabilityPreset>>
static archivePreset(id, actor): Promise<ServiceResult<{ rebound: string[] }>>
static bindListing(input: BindListingAvailability, actor): Promise<ServiceResult<AvailabilityPreset>>
static compileOccurrences(presetId, horizonDays = 120): Promise<ServiceResult<{ spans: number }>>  // service role
static extendHorizons(): Promise<ServiceResult<{ presets: number }>>                               // cron
```

### 9.3 Routes

All of these are thin: parse, Zod, auth guard, service, then `toCatalogueResponse`.

| Method + path | Service | Notes |
| :-- | :-- | :-- |
| `GET /api/catalogue/list` | `list` | Extended parameters. |
| `GET /api/catalogue/item` | `detail` | — |
| `POST /api/catalogue/create` | `create` | — |
| `POST /api/catalogue/update` | `update` | 409 on a conflict. Accepts `text/plain` beacon bodies. |
| `POST /api/catalogue/media` · `POST /api/catalogue/media/reorder` | `applyMedia` · `reorderMedia` | — |
| `POST /api/catalogue/status` | `setStatus` | Age gate kept. |
| `POST /api/catalogue/batch` | `batch` | Age gate when the action publishes. |
| `POST /api/catalogue/duplicate` | `duplicate` | — |
| `GET /api/catalogue/analytics?scope=&period=` | `overview` | — |
| `GET /api/catalogue/clients?listing=&scope=` · `GET /api/catalogue/clients/[handle]` | `pipeline` · `client` | — |
| `GET/PUT /api/scheduling/presets` · `POST /api/scheduling/presets/archive` | presets | **Refused for 13–17-year-olds** (#208). |
| `POST /api/catalogue/availability` | `bindListing` | — |
| `GET /api/catalogue/simulate/slots` | `BookingBackendService.simulatedSlots` | The buyer simulation's slot grid, read as the owner (C14; Decision #217 (j)). A read; the simulation commits nothing. |
| `POST /api/scheduling/cron/horizon` | `extendHorizons` | Vault bearer only. |
