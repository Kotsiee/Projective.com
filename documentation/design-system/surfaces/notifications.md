# Notifications

The header drawer, the inbox page and a notification row.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## D.9 Notifications — the header drawer and the inbox page

The in-app inbox has two surfaces over one read model (`comms.notification_feed` through
`/api/notifications/*`, `NotificationInboxBackendService`): the header **drawer** and the
**`/notifications`** page. Both are built from the same parts in `features/notifications/`
(`NotificationList`, `NotificationRow`, the `useNotificationFeed` hook, the category options), so a
rule stated here holds on both. Islands stay dumb: they call the thin `NotificationService`, never
Supabase. Neither surface has a category tab strip (Decision #429): filtering is a compact control
in the drawer and the middle-nav lane on the page.

**D.9.1 Anatomy — the drawer.** A right `Drawer` (§B.10, `--drawer-w`) titled "Notifications",
top to bottom: ONE **utility row** — the **category `Select`** (`size="sm"`, `panelWidth="auto"`; All
categories · Money · Work · Messages · Schedule · Discovery · Account · System, each option's unread
figure its Meta-register second line), the **All · Unread** `SelectButton`, and **Mark all as read**
(`Button variant="text" size="sm"`) at the inline end, wrapping under the two filters on a narrow
panel rather than clipping; then the slice's **rows**; and, in the pinned **`footer`** slot
(§B.10.8), one link — **View all notifications**, a tier-4 `neutral` `outlined` full-width link to
`/notifications` on the same category and view. The rows bleed to the panel's edges (the body's own
padding is cancelled on the list, then re-applied inside each row) so the unread step and the
hairlines run edge to edge. Opening a row's link closes the drawer. The Select's panel portals above
the drawer (§B.10); nothing stacks a second scrim. **Loading:** `NotificationDrawer` is a light host
in the shell bundle; the feed UI (`NotificationDrawerPanel`) is fetched in its own chunk on the
trigger's hover or focus, or on first open, and opens as soon as it lands — a chunk that cannot be
fetched sends the press to `/notifications` instead.

**D.9.2 Anatomy — the page.** `/notifications` (ROUTING.md) has its own **middle-nav lane**
(`notificationsLaneFor` → `NotificationsLane`, in place of the default section switcher): the
find-in-inbox `LaneSearch` (through `LaneSearchField`) in the `LaneHead`; two `LaneSection`s of
`NavItem` rows — **Views** (All notifications · Unread · Archived, glyphs `inbox` · `bell` ·
`archive-box`) and **Categories** (All categories and each category, with its glyph from
`inbox-icons.ts`) — each row's figure plain `tabular-nums` text at its end (All notifications =
`total`, Unread = `unread`, a category = its unread, a zero dropped; Archived has none, the summary
carries no archived figure) spoken in the row's name; and the `LaneFooter`'s `LaneCollapseButton`, with the
collapsed rail showing the same rows as icon links (a dot, not a figure, where there is something to
count). Every row is the real address of its filter; a plain press is answered in place through the
shared `inboxFilter` signal, a modified one is left to the browser. The **body**, at
`--measure-wide`: a display-register title "Notifications" with the open category's **unread
figure** inline in the Meta register ("12 unread in Money"); at the inline end **Mark selected read**
and **Archive selected** while rows are ticked, otherwise **Mark all as read** (all tier-4 `neutral`
`outlined`), then **Notification settings** (`openSettings("notifications")`, the contextual modal);
a Select all checkbox above the rows; the rows and **Load more** (keyset on `created_at`). The
filter is the URL — `?category=&view=&q=`, replaced in place, defaults omitted — so any state on
screen is a deep link. **Below `--bp-md`**, where the shell removes the lane (§D.3), the body opens on
the **filter bar** (`InboxFilterBar`: Status `Select` · Category `Select` · `LaneSearch`, one wrapping
row, `display: none` from `--bp-md` up) — the lane's duty moved, never duplicated on screen; only the
padding and the title step down (`--text-3xl` → `--text-2xl`).

**D.9.3 Categories.** All categories · Money · Work · Messages · Schedule · Discovery · Account ·
System — the `comms.notification_category` enum **minus `marketing`**, which lives only in Settings →
Notifications (a promotion is never a filter in someone's inbox; an in-app marketing row, if a user
opted into one, still lists under All categories, its meta reading "Projective"). A category's
figure is its unread count from `/summary` (`byCategory`, sparse — absent is zero; All reads
`unread`), capped at `99+`, `tabular-nums`, as inline text — a figure in the drawer's option line or
the lane row, never a badge (§B.11).

**D.9.4 The row.** One `<li>`, separated from the next by **one `--hairline`** — never a card, never
a radius, never a shadow (§B.9). Left to right:

- the **actor's avatar** (`UserAvatar`, its picture, else `DEFAULT_AVATAR_URL`, else initials); the
  platform itself (no actor) is the row's **category glyph** on a solid `--surface-2` circle. Both
  are `--space-6`, as is the loading placeholder's circle;
- the **title** (`--text-md` / `--fw-medium`, `--on-surface`);
- the **body** (`--text-sm`, `--text-secondary`, clamped to two lines);
- ONE **meta line** (`--text-xs`, `--text-secondary`, `tabular-nums`): **category · context · relative
  time**, middot-joined inline text — never pills (§B.11). Context is the project or stage the
  payload names (`project_title` → `stage_name` → `entity_name`), omitted when it names none;
- the **unread mark** — a `--space-2` `--primary` dot in the leading gutter, level with the title;
- **Archive** — an icon-only text `Button` (`archive-box`) behind a `Tooltip`, named "Archive: …", a
  sibling of the link, never inside it; revealed when the row is hovered or holds focus, always shown
  where the pointer cannot hover (`@media (hover: none)`).

The row's main area is **a link to `actionUrl`** that marks the row read on click (`keepalive`, so the
write outlives the navigation). A row with no unambiguous destination (`actionUrl` is `null` — never
a broken link) is a button that only marks it read. **Unread** = the row sits on the **next solid ramp
step** of the surface it lists on — `--surface-1` in the drawer (on `--surface`), `--surface-2` on the
page — never a translucent wash (§B.4.2); the link's name is prefixed "Unread:" for assistive tech.
The title's weight does not change with read state (§A.4: levels never differ by weight alone).

**D.9.5 Grouped rows.** A row the router collapsed (`group_count > 1`, keyed by `group_key`) is ONE
row with the latest event's title and body; its count rides the meta line as the last item —
`Messages · 2h ago · 3 updates`. No stacked avatars, no expander: opening it goes to the conversation
or object that holds all of them.

**D.9.6 States.** **Loading** — five placeholder rows (the lead circle, then title, body and meta
bars inside the real row's own line boxes, so each is exactly a row's height; `Skeleton
animation="shimmer"`), `aria-busy`; while **Load more** reads, two more placeholder rows sit
under the list and the button stays in place, `aria-busy`, so focus never drops. **Error** — an
`InlineNotice` with the server's sentence and **Try again**; a failed _write_ rolls the optimistic
change back and shows the same notice above the rows. **Empty** — an `EmptyState` (`bell`) whose
sentence names the slice: "No notifications yet" · "No money notifications" · "Nothing unread in
Work" · "Nothing archived" · "Nothing matches “…”". Empty is not an error and never offers Retry.

**D.9.7 Mark all as read** is **scoped to the open category** (`POST /read-all { category }`; All
categories sends none), applies server-side — so rows beyond the loaded page move too, whatever the
view or search — and is `aria-disabled` (inert, still focusable) when the category has nothing
unread. On the page, while a selection exists it gives way to **Mark selected read** and **Archive
selected**; a **Select all** checkbox (indeterminate on a partial selection) heads the rows. The
Archived view has no selection, no archive control and no Mark all — there is nothing left to
dismiss (restore is not built).

**D.9.8 Seen vs read, and the header dot.** The header trigger keeps its **dot, never a count**
(§D.1). It shows while `/summary.unseen > 0`. Opening the drawer (or the page) calls `POST /seen`,
which clears the dot without marking anything read; reading is per row, per mark-all, or by reading the
chat a message notice is about (Decision #803).

**D.9.9 Realtime behaviour.** The shell **polls `GET /api/notifications/summary`** (Decision #173):
every 30 s while the tab is visible, at once when it becomes visible again and when a chat on the page
is marked read (`chat-reads.ts`), never while hidden. An answer older than the one shown is dropped. ONE
poller runs per page — started by `ShellHost`, so the dot never waits on the drawer's chunk — and
publishes the summary on a shared signal; the dot, the drawer's options, the lane's figures and the
page's unread figure read it. When `total` or `unseen` **rises**, an open list re-reads its first page
and **prepends only rows newer than its head** (known rows take their fresh state; nothing the reader
is looking at reorders), then marks the inbox seen again. Arrivals are announced in a `polite` live
region, **rate-limited**: the first speaks at once, later ones inside the next 8 s are summed into one
"N new notifications". Nothing animates in; the Archive reveal's fade and the rail's press scale are
removed under both reduced-motion channels.

**D.9.10 Search.** The lane's search (and the phone bar's) matches **title or body**,
case-insensitively, server-side (`?q=` → `/api/notifications?q=`, 1–100 characters; PostgREST
delimiters and wildcards are made inert, so a typed `%` or `,` matches nothing special). Typing is
applied once it rests for 250 ms; the field shows what is typed at once.

**D.9.11 Accessibility.** The drawer's filters are a labelled group ("Filter notifications") of a
`Select` named Category and a `SelectButton` named Show; the lane's groups are `nav` landmarks
(Notification views · Categories) whose rows mark the open filter `aria-current="true"` and speak
their figure ("Money, 3 unread"). The rows are a `role="list"` inside a region named for the slice
("Money notifications, unread"); every control has a name that includes the row's title ("Archive:
…", "Select: …"). Writes announce their outcome in the same polite region ("Notification archived.",
"All marked as read.").

**D.9.12 Dev Context Switcher.** The `notifications` axis (Auto · None · Many unread · Realtime burst)
substitutes the inbox client-side through `notification-sim`, which honours the category, view and
search: no notifications at all; 56 rows across every inbox category, most unread (counts, paging,
bulk select); or a small read inbox plus eight arrivals 1.2 s apart while the poller runs at 1 s (the
merge, the dot, the rate-limited announcement). Nothing is written to the server.

> **Merge gate.** A notification surface that boxes a row, draws metadata as a pill or tag, washes an
> unread row with a translucent fill, prints a count on the header trigger, gives marketing a filter,
> brings back a category tab strip, nests the archive control inside the row's link, stacks a second
> scrim over the drawer, or reads Supabase from an island is not mergeable.

## Notifications

_`features/notifications/`, §D.9, Decisions #173 · #429._

`NotificationRow` (avatar, or the category glyph on a solid `--surface-2` tile for the platform's
rows · title · body clamped to two lines · one inline meta line · unread dot on a solid ramp step ·
a sibling Archive control revealed on hover or focus; the row is a link to `actionUrl`, or a
mark-read button when there is none; optional bulk-select checkbox), `NotificationList` (`shimmer`
placeholder rows on the first read and under the list while Load more reads · error notice with
Retry · empty state · hairline rows · Load more · the polite live region), `NotificationDrawerPanel`
(the drawer's feed UI: category `Select` · All/Unread `SelectButton` · Mark all as read),
`NotificationsPageHeader`, `InboxFilterBar` (the page's phone filter row), `InboxFilterNav` +
`InboxLaneRail` (the lane's `NavItem` groups and its collapsed rail), and three islands:
`NotificationDrawer` (the drawer's light host, mounted by `ShellHost`, which runs the page's ONE
`/summary` poller), `NotificationsLane` (the `/notifications` lane, from `notificationsLaneFor`) and
`NotificationsPage`. State and rules live in `core/` (`NotificationService`, `notification-model`,
`notification-state`, `inbox-filter-state`, `useNotificationFeed`, `notification-sim`) and
`hooks/useInboxSearch`. Replaces the `nav-fixtures` notification list and the `.shell-feed` rows;
the category `TabMenu` (`NotificationTabs`) is gone with Decision #429.
