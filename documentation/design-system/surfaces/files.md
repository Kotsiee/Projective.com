# Files

The `/files` hub, the console drive, the explorers and submissions.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## File Explorer primitives

File-Explorer additions (root CLAUDE.md §8 Decision #32): **`fields/SortControl`** (a sort-property
dropdown + an asc/desc toggle inside ONE borderless compound block, signal-first so it can share the
sort signals with a table's clickable headers), **`fields/ZoomSlider`** (zoom-out lens · a muted segmented track with
a distinct centre transition marker · zoom-in lens, for a zoom-density rig; redesigned by Decision #223; the track is 7rem
at rest and shrinks with its container rather than overflowing it), the borderless
**`.ui-field--bare`** variant (no resting border/background; hover reveals a faint tint, focus a
soft ring — for dense enterprise toolbars), and **`layout/Splitter` `SplitterPanel.maxSize`** (a
hard per-pane maximum so a modal split enforces a fixed structural ratio). **Splitter collision
note:** the layout `Splitter` and the nav lane `MiddleNavSplitter` share the `.ui-splitter` block
name and the nav's globally-loaded `splitter.css` sets
`.ui-splitter { inline-size: var(--shell-lane-w) }`; the layout splitter's root box rules are
therefore scoped to its `--horizontal`/`--vertical` modifiers (higher specificity; the lane never
carries them) so the two never corrupt each other — do NOT move those declarations back onto the
bare `.ui-splitter` selector.

## Submissions primitives

Submissions additions (root CLAUDE.md §8 Decision #33): **`navigation/TreeNav`** — a wayfinding tree
explorer (a lighter sibling of `display/Tree`): borderless disclosure rows with **chevron**
open/close affordances (never triangles), an optional leading icon OR circular avatar per node, an
icon-only trailing status slot + a muted count, controllable selection + a controllable/internal
expanded-key set, `role="tree"`/`treeitem` with arrow/Home/End keys. A node may be `grouping` (a
heading that only folds), `expandable` (the chevron before `children` arrive; the host loads them from
`onToggle`) and carry `attrs` (`data-*` for a host addressing the row from outside); `rowActions` is a
row's menu on right-click, the ContextMenu key and Shift+F10 (Decision #394). The active row is a solid
`--surface-2` step with `--on-surface` ink at weight 600 — no leading indicator (§B.4.2, Decision
#330). Selecting a row scopes the host
workspace; a single-hairline vertical divider between the tree and the workspace is the host's
concern (§B.4). Also a backward-compatible **`Breadcrumb` extension**: a crumb may carry a
`MenuItem.command` for **client-driven** trails (an in-place tree navigator) — the crumb stays an
anchor (its `url` remains deep-linkable / new-tab-openable) but a plain left-click is intercepted
(`preventDefault` → `command`); crumbs without a `command` are byte-identical to before. Both
consume the review-modal's reuse of the existing `layout/Splitter` (hard min/max %), and inherit the
same **Splitter collision** discipline above unchanged (the feature does not touch `splitter.css` or
the nav splitter).

## The `/files` hub chrome

_`features/files/`, Decision #311._

`FilesFooterRig` is the footer band every zoomed surface draws (Decision #775): the density
`ViewZoomRig` at the start — the same 9rem-floored slider, on the same pixels, as Catalogue, Teams
and Businesses — then a read-only note, and the upload report in the centre (Decision #399, below).
Nothing rides its end. The library's actions are `FilesActions` (`components/FilesActions.tsx`,
`.fh-actions`, a `role="group"` "Library actions"), which `FilesHub` draws at the end of its crumb
bar after the folder history (`.fh-hub__crumbtail`). On `/files` from 768px up, Upload and New folder are
the lane's footer instead (Decision #785, `laneWrites`), and the cluster keeps the other three; below that
width and on a team's or business's drive (which has no Connect drive) it holds them too: New folder · Attach link · Connect drive ·
Export list as tier-4 neutral outlined circles (`Button rounded iconOnly size="sm"`, `.ui-hit`, an
`aria-label` and a portal `Tooltip` below each), then **Upload**, the cluster's one filled action
(icon and text, last). No overflow menu: the crumb bar wraps its tail onto a row of its own, still at
the inline end, before it would clip a control, and under a 26rem bar (`@container fhcrumbs`) the
Upload label folds into its Tooltip. New folder and Attach link are anchored `Popover`s
(`--overlay-w-sm`, `label` = the action, opened `bottom-end` through the `trigger` render-prop on
the cluster's own circle via `triggerRef`), each a `FormControl` form whose one fill is its commit —
Create folder tier 2 `structural`, Attach link tier 3 — submitted by Enter and dismissed by Escape or
an outside press. A menu row that opens one (the canvas menu's New Folder and Attach Link, a lane row's New
Folder) opens it where its row was pressed — `recentPress()` (`core/press-point.ts`, fed by
`usePressTracking`) hands the point to `askNewFolder` / `askAttachLink`, and the form anchors to a
zero-size `PointAnchor` portalled there (`.fh-point`, as `ActionMenu`'s own point is),
`bottom-start`, clamped to the viewport; a keyboard activation has no fresh press and keeps the
cluster's anchor — the circle, or while the cluster withholds it a zero-size `.fh-actions__anchor`
at its end (Decisions #404, #407). The remaining dialogs use `Button` (Cancel `text`, the commit filled).
Connect drive opens Settings → Integrations on its Cloud storage block
(`openSettings("integrations", "storage")`, Decision #440); the hub has no connect dialog.
`FilesHeaderBand` opens every popover through the `Popover` `trigger` render-prop, and ends with the
Details toggle (Decision #399). The band carries no scope name or trail (Decision #362): "where am
I" is the body's `.fh-hub__crumbbar`. Search leads the row flush to the inline-start edge as a GHOST
`bare` `InputText` pill — no fill or hairline at rest, the field's own one-step wash on hover and
focus — bound to `files-state.query` (200ms debounce, Enter commits); it moves behind an icon
popover under a 34rem band, where the phone-only Browse switcher also folds to a `--fh-row` icon
with its own Tooltip and the controls close to `--space-1` (the sort value never wraps). A coarse
pointer sizes every band icon at 2.5rem. `FilesFilterPanel` (`components/`, `onCleared?`) holds
three groups, each under a heading row of title · `(n)` active count (`--primary-ink`, tabular) · a
round ghost clear `Button` (`rounded iconOnly variant="text"`, rendered only while the group is
engaged; the row keeps `--fh-row` either way) that resets that group alone: **Type** is a
`MultiSelect` (twelve `FileCategory` rows plus one "Other types" row standing for the rest; the
trigger shows up to two labels, then "n selected"), **Sharing** is pressed rows led by
`VisibilityMark`, and **Where it lives** is an icon-only toggle group of `--fh-toggle` (2.5rem;
2.75rem on a coarse pointer) round ghost buttons — `aria-pressed`, `aria-label` plus a portal
Tooltip each, the library drawn with the `Logo` mark — pressed as a `--tint-strong` `--primary` wash
with `--primary-ink` glyph, pressing on the shared `--btn-press-scale-icon`. "Clear filters" still
resets all three and closes the popover; the band's trigger shows a dot, the count is in its name.
The body (`FilesHub`, new `canUpload?: boolean`, default `true`) renders `FilesEmptyState`
(`components/`: `EmptyState` with a `folder` / `search` glyph — "Upload files" filled when the
folder takes uploads, "Clear filters" neutral outlined when narrowed, no action at a mounted
location) and is an OS file drop target through `useFileDrop` (`hooks/use-file-drop.ts`: files-only,
a depth counter, `none` drop effect where uploads are refused); `FileDropOverlay` draws the dashed
`--primary` highlight absolutely inside the hub, so it never reaches the sidebar or the lane. On
`/files` the hub insets itself `--space-5` / `--space-6` (`--space-4` below `--bp-md`) as the canvas
body's direct child.

## The hub's lane, menus and drag

_Decision #394._

`FilesLane` is a `MiddleLane` (Decision #785): the Library · Shared tabs, Find a folder, the body, and a
footer of the storage meter over Upload · New folder · File settings. Library's body is one `TreeNav`, in
which Library, Projects, Connected Drives and Purchases are rows like the folders beneath them; the compact
lane lists the same places one line each and the rail their icons (`core/files-tree.ts`). Shared lists
what was shared with the viewer. In a read-only location Upload and New folder are disabled and say so.
Every item has `ItemMenu`'s kebab
(`.fh-kebab`, revealed on hover and focus, always shown where nothing hovers) and the same rows on
right-click; a table row gets them from `rowActions`, a card from `ItemMenu`, and the canvas has its
own `CanvasContextMenu` over `.fh-hub`. All of them come from `core/file-menu.ts` (Decision #787): `fileMenu` for a file or a
folder, `treeRowMenu` for a lane row, which gives a library folder its card's rows with New folder for
inside it, and `filesAreaMenu` for the empty space of the canvas and the lane alike. Rename in the tree
is the canvas's `RenameField` laid over the row's label, and Move to… opens `FolderChooserDialog`. `FilesDragSurface` is the one drag source: `data-fh-drag` marks a
row or card as its own handle past `DRAG_DISTANCE` (6px), a touch press never arms, `M` picks up
from the keyboard, and `data-fh-drop` marks a target in any region, which `data-drop-over` tints.
`DataTable` passes marks through `rowAttrs`. `.fh-hub__crumbbar` ends with ghost Back · Forward · Up
(`Button rounded iconOnly variant="text"`) after the trail (Decision #400), and `FilesInspector` is
the frame's `selection` panel, a `Drawer` below 1280px. The Asset Picker keeps its grip.

## Folders and their colour

_Decisions #395, #407._

`FolderMark` (`color?`, `folderId?`, `size?`; `.fh-foldermark`) is the one drawing of a folder:
unframed on `AssetFolderCard`, in `SubmissionNodeList`'s `lead` slot and in tree rows. The front
panel takes the colour and the back mixes it toward `--surface-1`, so one value reads as depth in
every theme, and a folder with none is a neutral `--on-surface` mix. `FolderColorGrid`
(`folderColorRow(target)` for a menu) is two rows of six `.fh-swatch` rounded squares, the last cell
a `+`, as `menuitemradio`s with spoken names; a ring marks the selected one, because a mark on the
swatch cannot hold on every colour. The `+` opens `FolderColorPopover` (Decision #407): a 15rem
anchored `Popover` (`.fh-colorpop`) of `ColorPicker inline variant="wheel"` over a footer holding
the folder, drawn in the wheel's colour, and **Use colour** — at the press from a folder's menu, on
the `+` itself in New folder's `FolderColorField`, which now ends in the same `+` (No colour, ten
swatches by `fieldPalette`, a custom pick in the last place, the `+`: the menu's twelve cells).
While it is open on an existing folder, `folderColorPreview` makes every `FolderMark` given that
`folderId` draw the wheel's colour live, on the card, the list row and the lane's tree row; only Use
colour writes, and Escape or an outside press puts the folder back. A folder's colour reaches the
page as `--fh-folder` through `styleVars`, the one colour here that is data and not a token.

## File previews

_Decision #396._

A card's picture is `contain`, never `cover`: it shows whole on the frame's own tone, so a tall scan
and a wide panorama stay recognisable. `AssetThumb` (`.fx-thumb`, `features/files/components/`)
holds the family tile until a picture is ready, then draws the picture, a line-numbered snippet or a
waveform, with the tile moved to a corner badge (`.fx-card__family`); a file with no preview keeps
the tile, and so does one whose picture fails to load (Decision #401): `usePictureFallback`
(`features/files/hooks/`) remembers a failed address for the page, so a remounted card draws its
tile at once, and `FallbackPicture` is the same rule for a small picture in a list or tray (the
`LinkCard` favicon, the picker tray, the details panel's preview). A connected drive's card draws
the provider's picture through this origin (`/api/files/drive-thumbnail`). `InspectPanel`'s preview
carries Download and Open preview in opposite corners. `FilePreview`'s `LinkPreview` stacks share
image, favicon and host, title, description and "Open external link", and `Placeholder` is the large
tile, "No preview available." and Download. The tile itself is §A.1a.

## The explorer's keyboard

_Decision #398._

`useFileExplorerKeyboardShortcuts` (`features/files/hooks/`) is the `/files` canvas's desktop
keyboard and its modified clicks; `core/files-keyboard.ts` holds its pure rules. One capture-phase
`document` listener, scoped by `zoneOf`: a field or a modal keeps every key, the side tree keeps
`TreeNav`'s, and `<body>` counts as the canvas, because focus falls there when a focused row
unmounts. An item is found by `data-key`, on `.fh-cell` and on a `DataTable` row alike, so both
views and both kinds answer the same keys. `activeFocusedIndex` and `selection` are separate
questions: arrows walk, Space chooses. `selection` holds folder ids beside asset ids; ~~a plain
click on a folder still opens it~~ (Decision #399: a plain click selects a folder and a double click
opens it), `Ctrl`/`Cmd`+click and `Shift`+click select it, and `AssetFolderCard` takes `selected`.
`SubmissionNodeList` gains `rowKey`, `rowState`, `selection` and `onSelectionChange`, and
`FileTable` gains `rowState`. A cut dims `.fh-cell.is-cut` and `.ui-dt__row[data-state="cut"]` to
50%. `RenameField` (`.fh-rename`) is F2's `InputText`, laid over the item's name in the hub's
coordinates, because the name belongs to shared cards and windowed rows. Every shortcut is in the
registry (#371, category Files): arrows, Enter and Space are protected, the rest switchable.

## Selection, the details panel and the upload report

_Decision #399._

In both views a plain click on a file or a folder selects it and a double click opens it:
`AssetFolderCard` takes `onSelect?` (given, a mouse click picks the folder and `onDblClick` opens
it; a touch tap and a `detail === 0` activation still open, so a phone still drills down; the Asset
Picker passes none and keeps click-to-open), and `FileTable` / `SubmissionNodeList` take
`openOn?: "click" | "dblclick"`, passed to `DataTable`'s `activateOn`. A press that starts and ends
on empty canvas inside `.fh-hub` (not on `.fh-cell`, a `DataTable` row or head, the crumb bar or any
control, and not travelling past `DRAG_DISTANCE`) clears the selection. The details panel opens only
when asked: `FilesHeaderBand` ends with a ghost `.fh-headerband__icon--toggle` (`panel-right`,
`aria-expanded`, `aria-controls="fh-details"` where it docks, `aria-keyshortcuts`) whose engaged
state is a resting `--surface-3` pill in `--primary-ink`; its portal Tooltip reads "Toggle details
panel (Ctrl+I)" (⌘I on Apple platforms, the chord dropped while the `files-details` shortcut is
switched off). `core/details-panel.ts` holds two flags in the shell's arrangement: `detailsDocked`
(from 1280px, remembered under `FILES_DETAILS_OPEN`, closed by default) and `detailsSheetOpen` (the
drawer below, never remembered). `FilesInspector` drives `selectionPanelOpen` from them, not from
the pick, and open with nothing to describe draws `.fh-inspect--empty`: a title (nothing picked, the
folder's name, or "n items selected") and one `--text-secondary` sentence, with the panel's Close.
`UploadProgress` (`components/`, `.fh-upw`) is the rig's centre while a batch runs, in place of the
`QuotaRing`: one ghost button (mark · "Uploading 3 of 10…" · tabular "~45s remaining" meta · a
0.25rem determinate `ProgressBar` weighted by bytes, an opacity-only `--on-primary` sheen pulsing
over the fill on `--dur-ambient`) that opens `UploadDrawer`, which no longer opens itself; a success
holds 4s and fades (`--dur-slow`), a note, a failure or an unanswered duplicate prompt stays (the
first two with a round dismiss), the mark toned `--success` / `--warning` / `--danger`. Its sentence
and figures are `core/upload-progress.ts`, and the report's retired ids live in
`upload-drawer-state.ts`. Under a 36rem rig the meta hides; under 28rem the sentence moves into the
button's name and Tooltip. Press feedback on all three controls is `scale()`, removed under both
reduced-motion channels with the pulse and the fade.

## The console drive wears the same chrome

_Decision #315._

On `/teams/:h/files` and `/businesses/:h/files` the console's header and footer slots mount
`FilesHeaderBand` and `FilesFooterRig`, with the workspace lane kept. `FilesHeaderBand` takes
`routing?: FolderRouting` (default `"path"`; the console passes `"query"`, so the trail, Browse and
every crumb address the folder through `?path=`). `FilesFooterRig` takes `lockedNote?: string |
null` (the rig's one note). `FilesHub` takes `readOnlyNote?: string | null` for its read-only strip
(and hands it to `FilesActions`, which then withholds every write action as a read-only location
does) and `actions?: FilesActionsHost | null` — whose library it is (`ownerType`, `ownerId`) and
`connectDrive?: boolean` (default `true`; the drive passes `false`, as a connection is the person's,
never the entity's). Given `actions`, the crumb bar draws the cluster, which mounts the
`UploadDrawer`; a host that passes none must pass `canUpload={false}`. ~~`EntityFilesScreen`
renders the body with the entity's storage allowance (`QuotaMeter`, bounded by `--wsp-field`) in the
head band.~~ The head band is gone (Decision #317): the allowance is the footer rig's centre ring,
and the body is drawn in `FilesFrame` with the drive's folder tree on the left.

## One layout for every file surface

_Decision #317._

`FilesFrame` (`features/files/components/`, `styles/files-frame.css`, `.ffr`) is the body layout the
team and business drive, the project · stage · conversation File Explorer and the Submissions
explorer all draw: `aside?` (a directory tree, in a sticky left panel `--ffr-aside-w` 15rem wide
behind ONE `--hairline`, pinned below the host's `--fx-chrome` and stopping above the footer band;
absent, the listing takes the whole width — a conversation passes none), `asideLabel?`, `trailing?`
(a column after the listing, 17.5rem — the Submissions explorer's Tasks panel) and the listing as
`children`. Below 768px the panel stacks above the listing, capped at 18rem with a block-end
hairline. It uses the explorers' viewport query, never a container query, because containment would
re-base the fields' `position: fixed` panels. `FolderTreePanel` (`components/`) is a drive's tree
for that panel: `AssetTree` over `files-state`, painted from `initialTree` / `initialPath` until the
body seeds, the folder in view selected and its ancestors opened, a selection pushing `?path=` and
calling `commitFiles`; it resolves a path spelled by folder id or name (`core/folder-tree.ts`
`resolveTreePath`) and re-reads its tree once when an unnarrowed listing shows child folders it
lacks (`treeIsStale`); an empty drive reads "No folders yet. New folder in the action bar adds one."
under the root row. `QuotaRing` (`components/`, `styles/quota-ring.css`, `.fh-qring`; `quota`,
`ownerLabel?`) is a library's allowance as a quiet pill button: a 20px `ProgressRing` (tone primary
→ warning → danger with the meter's band, its arc never transitioned, its track the meter's
`--tint-soft` tint) and a `tabular-nums` figure ("24%", "<1%" for a sliver, never a "0%" that reads
as empty); hover or focus is a portal `Tooltip` ("6 GB of 25 GB used · 24%"), a press opens the full
`QuotaMeter` in a `Popover` titled "{owner}'s storage"; unlimited draws no arc — the `box` glyph and
the stored figure stand in; `null` renders nothing. `upgradeHref?` adds a meta line under a BOUNDED
meter, "Need more storage? Upgrade plan" (`.fh-qring__upsell`, the link `--primary-ink`); only the
host knows whose plan the allowance resolves through, so the ring never guesses it — the asset
picker's footer passes `/settings/billing#plan`, the `/files` rig passes none (Decision #367). The
words are `core/quota-ring.ts` `quotaRingView`. `FilesFooterRig` takes `quota?: StorageQuota | null`
and `quotaOwner?: string`: given `quota`, the ring stands truly centred in `.fh-rig__centre`
(painted from the prop until the body seeds, then the live `files-state.quota`; its figure folds
into the tooltip under a 36rem rig). Since Decision #399 the rig is ALWAYS three grid tracks
(`minmax(0, 1fr) auto minmax(0, 1fr)`; `data-centred` is gone), because the upload report stands
in the same centre on `/files`; an empty centre is a zero-width `auto` track, and the end track holds
nothing since the actions moved to the crumb bar (Decision #775).

## The console drive's mounts and the folder · one · many inspector

_Decision #723._

A team's or business's tree carries two read-only roots beside the library's `root` node: `nodeKind`
`"projects"` (Project files, one `"project"` child per project the entity delivers or commissions,
each `readOnly`) and `"shared"` (Shared with {entity}); `NodeMark` draws them with the `projects`
and `share` glyphs. `core/asset-model.ts` `splitMounts(tree)` parts them from the library, so
`rootChildren` never lifts them under the root row: `AssetTree` takes `mounts?` and draws them as
sibling roots after the library's own root row, each with its muted `tabular-nums` count, and
`FolderTreePanel` selects a mount path as it stands (`entityMountOf`, `@projective/types/files`)
rather than resolving it against the library. `FilesHeaderBand`'s Browse menu (the tree's stand-in
below 768px) lists them with the same glyphs. `segmentOf(folder)` (`asset-model.ts`) is the one
address rule: a library folder by name, a mounted one by its own id (`mnt-prj-…`). `FilesInspector`
picks its body from the selection. Nothing picked, or one folder, is `FolderInspector`
(`components/`; `name`, `mark` (a `FolderMark` with the folder's colour, or a mount's `NodeMark`),
`meta` (count · size as a `MetaLine`; a size is withheld while the listing is paged or narrowed
rather than undercounted), `access` (who may do what there, one `--text-secondary` sentence), and
the quick actions `onOpen?` (a picked folder only) · `onNewFolder?` (opens the crumb bar's anchored
New folder `Popover` through `askNewFolder`) · `onCopyLink?` (the folder's absolute address,
`files-state.hrefOfPath`, confirmed by a toast)); an action the place does not allow is not passed,
so it does not render. One file is `InspectPanel`, whose title is an `InlineEdit` (`onRename?`,
withheld on a mount or an archived drive; a file the viewer does not manage stays text), whose head
opens the file "Open in inspector" at `/inspect/[slug]` (a link or a drive file opens at its own
address), and whose type · size · uploader · date now sit in one `MetaLine` under the title (the
`<dl>` keeps Where · Shared in · Privacy · Status · Link safety · Downloads · Content hash); its
preview sits in `Obscure tier="blur"`. On a console drive the uploader is a person (the listing's
`sender`), where `/files` falls back to the source, and a mounted file's Where is the mount's own
trail (Project files / {project}). Several items are `BatchInspector` (`components/`; count,
combined size, then Download (`files-actions.downloadMany`: the risk gate and the ledger per file,
each saved as an attachment from the media proxy, so no tab opens per file) · Move (an anchored
`Popover` of the library's folders, `.fh-inspect__moves`, indented by depth) · Delete (the action
cluster's `ConfirmDialog`)); Move and Delete act on the rows the viewer uploaded and say so when that is
fewer than were picked, and on a read-only place, where none of the three can act, the panel gives
the place's own sentence (`readOnlyNote`) rather than standing empty. A connected drive's file
carries "Add to Library": where the library has a folder, `AddToLibraryDialog` (`components/`,
`.fh-addto`; `open` · `asset` · `targets` · `busy` · `onChoose`) lists its root then every folder,
indented by depth like Move, focus on the root, one press adding the file there; a press scales,
removed under both reduced-motion channels (Decision #568 (b)). A mount the viewer added, or any
mount in a library they own or administer (`canUnmount`, #568 ruling 2), carries "Remove from
Library" in its menu and in `InspectPanel` (`onUnmount?`, the panel's inline confirm), and the
action cluster's `ConfirmDialog` then says the file stays at its provider and only the reference goes
(`core/removal-copy.ts`, #568 (c)). The pure rules are `core/folder-inspector.ts` (`placeKindOf`,
`accessNoteOf`, `canAddFolderAt`, `summariseSelection`, `placeStats`, `moveTargetsOf`,
`addTargetsOf`, and `sizeLabelOf`, pinned to the server's `fmtSize`), unit-tested. Screen sharing
(§B.14): `AssetThumb` loads and draws no picture and no code lines while the mode is on (the card
keeps its tile), and `LinkCard`'s and `FileCard`'s pictures are `ProgressiveImage obscure="ground"`,
because a grid is a dense surface; `FileCard` carries it everywhere it is drawn (project Files,
attachment and submission tabs). `FolderTreePanel`'s empty note names the library it is about once
mounts sit beside it, and never shows on a mount.

## The explorers' header band and toolbar

_`features/projects/`, Decision #317._

`ExplorerToolbar` (`components/`; `noun: "files" | "submissions"`, `placement?: "band" | "body"`) is
the explorers' one toolbar — search (300ms debounce) · Attachment-Types `MultiSelect` ·
`SortControl` — over the shared `core/explorer-state.ts` intent, committing through `commitExplorer`
to the body that registered with `registerExplorer`. It is drawn exactly once per route:
`placement="band"` inside `ExplorerHeaderBand` (`islands/`, `.fxh`; `title`, `noun` — an `h1` title
at `--text-base` / `--fw-semibold` then the toolbar as the band's trailing cluster;
`.fx-toolbar--band` neither pins nor paints a pill) on a project's own Files and Submissions routes,
whose band no channel header claims; `placement="body"` as the sticky glass `.fx-toolbar` above the
grid where a channel's or a conversation's header owns the band. Below 768px the band keeps the
title whole (at most 40%) and the search gives way down to its icon. `FileChannelTree` takes
`hrefOf?` — on a channel's own Files route every node is a LINK to its address
(`aria-current="page"` on the channel), elsewhere a button that scopes in place — and its "Channels"
group header is the §A.4 section-header register.
