# Calendar surfaces

Routines, calendar import, the event inspector and composer. The calendar engine itself is [`components/calendar.md`](../components/calendar.md).

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## Routines

_`RoutineSection`, `EventsSection`, `RoutineSummary`, `RoutineEntriesDialog`; Decisions #389, #441, #442._

The `/calendar` lane is a `MiddleLane` (Decision #785): the Events · Availability page tabs, which the
header band draws only below 768px, then the search and its filter, and a footer of New event (New template
on Availability) · Invitations · Scheduling settings. Below 30rem that band takes two rows, the period and
the tabs over the search and the actions, and the footer's actions take a second row under the zoom ruler
where one row cannot seat both. Its Events body holds two folding `LaneSection`s,
**Routines** (one collapsible row per routine, and New routine as the header's action) and **Events** (every
entry in no routine), in ONE scroller, the lane's body, between the pinned header and the pinned footer:
one scrollbar, the two sections scrolling together, each header sticking to the scroller's top on the
lane's solid `--surface-1` while its body passes under it. Nothing inside scrolls on its own (the
shared `.ui-lane-list`'s own overflow is overridden), an open Routines body keeps a floor of two rows'
height so a lone routine is never a clipped strip, a pick on the grid unfolds the section holding its
row and centres it unless it is already in view, and a row held near the scroller's top or bottom edge scrolls it
(`useLaneEdgeScroll`, the board's `edgeScrollVelocity` on the block axis), which is what keeps a
routine in reach of a row dragged from far down the list. Neither fold is stored: the first frame is
the server's, both open. A routine row is a borderless tonal list row (`--surface-2` on hover or keyboard
focus, `--surface-3` and `aria-current` while it is the routine in the inspector) of up to three
controls side by side: the chevron folds it (`aria-expanded`/`aria-controls` on its `role="group"`
body), the name opens the routine in the inspector, and an `iconOnly` `text` `secondary` `sm` **+**
(`plus`, Tooltip "Add an entry", named "Add an entry to <routine>") opens the event modal on a new
entry already in the routine, on its behaviour and cadence (`routineSeed`, the join `joinRoutine` and
the modal's Routine field make), at the slot New event uses; the + shows on hover or keyboard focus,
and always where there is no hover (Decision #711). Nothing is boxed or tagged (§B.4, §B.11): a
`--pip-dot` dot in the routine's colour (solid for what holds time, a ring for what yields, as the
grid's ghost card is), the name, then a `MetaLine` `xs` (`3 entries · Available`, the count
`tabular`). An open routine with nothing in it says so in one quiet line, and its entries indent so
their dots sit under the routine's. An agenda row (`AgendaRow`: the lane and `PanelAgenda`) is the
same borderless tonal row, parted from the next by `--space-px` rather than a hairline: a dot in the
colour its card is painted on the grid (`entryMark`: the entry's accent, else the engine's state
colour; a ring where the card is an outline, a ghost or a tentative card by its amber edge; a busy
wash by its ink), the title, the day and time as a `MetaLine` `xs` in tabular figures, and any other
facts (Invitation · repeat · behaviour) as a second. The Events section's empty state says why (No
invitations · No events match · No events yet), and when every listed entry is in a routine, one quiet
line names the drop target. The two sections are parted by `--space-2` either side of the one
hairline. A lane row drags by its whole width through
`@projective/ui/dnd`, and from the keyboard by its grip, which appears on hover or focus, and always
where there is no hover. A drop target takes one inset `--primary` hairline, never a wash. On the
grid a passive card is a ghost of the solid one: the masked card's quiet wash and neutral ink, its
accent as an outline, and `--hatch-color`, with "open to bookings" in its accessible name, because a
texture says nothing to a listener. A disruptive card is unchanged. Whether an entry holds its time
is a two-way `SelectButton` shared by the modal, the inspector and New routine, and a commitment gets
the answer in words rather than a control it could only be refused on. A passive routine's inspector
ends on a `text` `secondary` `sm` **View matching session services** (`arrow-up-right` after the
label) into Session Services, never a raw underlined link or a panel, and its cadence is a **Repeats**
`ToggleSwitch` that opens the rule editor (Decision #711). Joining a routine takes its
behaviour and leaving one gives a passive entry its time back, so the hatching goes with the routine
(`joinRoutine` · `leaveRoutine`, Decision #441). A right-click on a lane row opens the grid's own
**`EntryActionMenu`** (Edit event · the colour grid · Routine ▸ · Delete event, or Open details), and
anywhere else in the lane its own rows: New event · New reminder · New routine · Add entries to a
routine…, which on a routine's row names that routine and opens `RoutineEntriesDialog` (a routine
`Select` and a filterable `MultiSelect` of the entries the reader may organise, a series once). A
lane row's double-click opens the event modal.

## Calendar import

_`CalendarImportPopover`, `CalendarDropOverlay`, `CalendarImportReview`; Decisions #325, #442._

A `.ics` / `.ical` / `.vcs` file becomes the reader's OWN entries, editable like any
other: read in the header band's Import popover, or dropped on the grid, where a held file shows the
overlay family's scrim tone over the body and one drop target in the middle (a dashed `--primary`
border, being the one interactive thing on screen; `--warning` and "That isn't one calendar file" when
the drag names another media type or several files; pointer-transparent, so the surface keeps the
drop). A midnight-to-midnight block is read as the whole days it covers, so it lands in the all-day
lane, and a `TRANSP:TRANSPARENT` entry arrives Passive (the hatched ghost). Up to `IMPORT_REVIEW_THRESHOLD` (8) entries are saved at once with a toast; a larger file opens
**Review import** first: a Meta summary line, then one row per thing the import writes — a selection
box, the title, and one Meta line of facts (`Weekly on Monday · 09:00 · 12 events · 2 Nov – 18 Jan ·
Repeats in the file`, `Already on your calendar`, `New routine: Fitness`, `Left out`), nothing boxed or
tagged. The file's own series and runs of identical entries arrive already merged into one repeating
entry; the sticky selection toolbar (on the dialog's solid `--surface`) merges rows into a repeating
entry (refused, in words, when no one rule reproduces their dates), puts them in a new routine (an
inline name field and the shared behaviour `SelectButton`), splits a series back into single entries,
or leaves rows out. The footer pins the tally and **Import N events**, and while it writes says
"Saving 40 of 120…" in a polite live region.

## The event inspector

_`EventSummary`, in `CalendarPanel`; Decisions #388, #403._

On `/calendar` an
entry is read beside the grid: in the middle-nav panel from 1280px, in the panel's drawer below it.
The panel opens on Month and has no Event tab: a pick replaces the view with the entry, headed by a
`text` `secondary` `sm` **Back** Button (`chevron-left`, named "Back to Month") that returns to the tab
the pick covered and lets the entry go (`leaveInspector`). Below the Month navigator, past one
`--hairline`, sits the picked day's entries as agenda rows (`PanelDay`, Decision #725). On a team's or
business's Calendar module the panel carries Month · Events (`LaneTabs`), Events being the agenda list
the `/calendar` lane holds (`PanelAgenda` over the shared `AgendaFilters` and `AgendaRow`), since that
console's lane is its rail, split into Milestones & deadlines and Sessions & meetings with each row's
`EntityEntryMenu` (§D.10). The docked panel is `.cal-panel` on solid `--surface-1` with one `--hairline` at its leading edge
(Decision #700). Nothing is boxed (§B.4): the title, then Meta text (`Event`, or `Event · Meeting` only
once the entry has a provider or an allow-listed link (`hasMeeting`); repeat, place), the times
as a list of one-line facts each exactly `--fld-h-sm` tall, the host, then the rig: one filled
`primary` **Join Meeting** and an `iconOnly` `neutral` `outlined` copy per secret (`link`, `lock`), each
saying the outcome in its glyph, its portal `Tooltip` and a live region (the shared `CopyButton`,
`components/CopyButton.tsx`). A host's rig ends with an `iconOnly` `edit` (Edit the meeting); an
entry with no meeting gets an `outlined` `neutral` **Add meeting** (`video-camera`) in its place, and a
made room whose link is not back yet reads "… link on its way" with **Edit meeting** (Decision #700).
Then attendees (`EventAttendeePanel`), the agenda, reminders, and **Edit in Modal**. The agenda is
stored HTML through `sanitizeRichText`, never a live editor. Its heading row (`.cal-sum__head`)
carries a host's `text` `secondary` `iconOnly` `edit`, or a `text` **Add an agenda** where there is
none. The agenda's edit opens the modal on Details and the meeting's on the Meeting tab
(`openEventModal(id, tab, focus)`, Decision #711), focusing the agenda's editor with the caret at the
end or the Video meeting section's checked provider. A host's title and times are `InlineEdit`s; **the swap
moves nothing, measured to 0px**: a time's picker fills its row.
Each field saves alone, on commit, so a tumbler spin is one write. A seat that cannot edit reads the
same words with no affordance. A host also gets **Colour** (`SwatchPicker`) under the agenda. A pick
fills the panel only while the panel is open (Decision #441): with it closed, or with
`calendar_inspect_mode` on `popover`, a pick opens the engine's `EventPopoverLayer` instead, its
action slot holding Join · Open in Panel · Edit in Modal, so a click never opens the panel by itself;
a lane row or Month card, which paint no popover, use one layer the body mounts, and a pick with
nothing to anchor to docks. An open popover follows its entry as it changes. A double-click on any
entry, on the grid or in the lane, opens the event modal (`CalendarProps.onEventDoubleClick`).
**Colour, behaviour and routine are optimistic** wherever they are changed (either menu, the
inspector, an existing entry's modal): drawn at once on every view, and saved once the entry has
stayed put for 500ms (`core/debounced-writes.ts`), so a run of picks is one write; a refusal puts the
last saved value back and says why.

## The event composer

_`features/calendar/components/`, `EventModal` in `create` mode, and for an entry's host in `view` mode, so editing an entry is composing it, with its other tabs beside Details._

A calendar entry is written in the ticket modal's chrome (Decision #700): the same panel
(`--overlay-w-full` × `--overlay-h-lg`) and header (`--space-4` padding) whether composing or open,
the tab strip in the one-hairline bar from creation (Details · Meeting · Attachments, Decision #711:
Meeting for any entry that has a room, any host's entry that can take one, and a party's entry with
people on it, `hasMeetingTab`; Reschedule joins them once anyone besides the host is on the entry or a
time is under negotiation, `hasInvitedAnyone`, and reads an empty state until there is a proposal, and
it alone opens the attendee side rail), the side rail told apart
by one `--hairline` with no tonal step (`.evm__side` transparent), and a footer with no tint of its
own. The header holds **Colour**, the title field and, in `.evm__controls`, the
entry type as a `SelectButton` radiogroup over the host's `createKinds` (on `/calendar`: Event ·
Reminder) on a solid `--surface-2` track, then Availability and Routine (Decision #711). Colour is
`EventColourTrigger`: a 24px `--radius-full` dot filled with the entry's colour (`--evm-colour`), or
the `palette` glyph on `--surface-2` inside a `--hairline-strong` contour while it takes its type's
default, opening a portalled `Popover` that holds the full `SwatchPicker` with `allowCustom`.
Availability and Routine are `EventHeaderOrganise` on the personal agenda: `sm` Selects sized to
their value (`AvailabilityBehaviorField compact` with its status dot, `RoutineSelect compact`), or for
a commitment the answer, a dot and **Busy** with a Tooltip. All three are staged on a new entry and
written as picked on one that exists (Decision #441). Below 640px the group drops to a full-width row. Choosing a kind marked `instant` collapses the range to one
instant (`end === start`) and takes the room off the form, and the When row shows a single **When**
(or, on a deadline, **Due**) picker. A host's bar draws no meta line, only the tabs. Details
is one column held to a 46rem measure (`.evm-doc--edit`, Decision #711): **When & repeats**
(`EventMetaBar timesOnly`, then `EventRecurrenceField`), the agenda, **Reminders**
(`EventRemindersField`), then **Keep this on Projective only**, separated by spacing alone. A saved
entry's Repeats is the same control when its cadence can be set (`canTakeCadence`: the host's own
on the personal agenda, nobody invited; the update door lays a first cadence down on Save), and
otherwise a sentence. **An entry in a series** (Decision #712) opens with the series' rule
(`withSeriesRule`), and stages its colour, routine, availability and the reader's alerts with the rest
(`stagedFingerprint`) rather than writing them at once, because a Save on it reaches as far as the host
picks: a `sm` `SelectButton`, **All events · This event only** (aria-label "Save changes to"), sits
ahead of Discard and Save in the footer, and defaults to All events. This event only swaps Repeats for
the sentence "Saved on its own, this event leaves its series. The rest keep repeating." A clean
working copy takes the server's copy after a save, re-mounting the form only when the entry joined or
left a series or its rule changed. Outside the modal, a colour, alerts or an inspector edit on an
occurrence reach the whole series, and a grid drag moves the one occurrence out of it. **Ctrl+S / Cmd+S** presses Create or Save changes while the modal is
on top, and holds back the browser's Save page while it is open. The Meeting tab (`EventMeetingTab`,
Decision #711) is the room, then **Invite & share**, then the attendees. The room is `MeetingRoomField`
(`components/MeetingRoomField.tsx`, Decision #700), a **Video meeting** section. Its provider is
`MeetingProviderRail`, a radiogroup led by the word **None** (`.evm-providers__word`, `data-word`,
"No video meeting"; a new entry rests on it) and then marks (Google Meet · Zoom · Microsoft Teams ·
Custom link). Each segment is named by `aria-label` plus a portal `Tooltip`, and the checked one
carries a `--primary` contour while the rest are greyscale. On None it says **No video meeting added**
(`.evm-meeting__none`). A made room is a status row, unboxed because the panel is already the elevated
surface (`.evm-roomstatus`: the provider's mark, then "{Provider} link ready" over the link in the Meta
register, truncating, or "Generated automatically on save" ⁄ "Being created…" until it lands), with a
labelled `CopyButton` (**Copy link**) and **Regenerate** (`refresh`, labelled `outlined` `neutral`), confirmed by a
`ConfirmPopup` ("the current one stops working for everyone who has it"). While the server's cooldown
holds (`EventMeeting.regenerateAfter`), Regenerate is `aria-disabled` rather than `disabled`, so its
portal `Tooltip` still says when it opens. With no account to make the room on (`roomAccount`,
`hooks/room-accounts.ts`), `.evm-meeting__connect` says so beside an `outlined` `neutral` **Connect**
that opens Settings → Integrations → Video calls over the modal (`openSettings`; the draft stays, and
`SETTINGS_CLOSED_EVENT` re-reads the accounts when it closes) and a `text` **Use a custom link instead**.
Only **Custom link** takes the Link and Passcode fields.
Teams says it needs a work or school account (ruling R4). What the modal showed is what is saved
(`roomOf`). A pasted link passes the shared allow-list (`apps/web/utils/meeting-link-validator.ts`) and
names its own provider; a Twitch or YouTube link is checked live by the server, and Save waits on that
check. A refused link is `aria-invalid` with its reason beside the field, and Create stays disabled;
from another tab the footer's gate slot is a `text` `warning` **The meeting link needs a look** that
opens the Meeting tab. **Invite & share** is the host's `EventGuestList inviteFirst` (the search, "Invite
by name, @handle or email", then the roster), with `LobbyCopyLink` (**Copy lobby link**) beside the
search once the room has a `/meet/rom-…` lobby; a custom link has none, so it offers none. An entry that
cannot take guests says why in place of the search (`inviteBlock`). A reader gets the room as facts
(provider, join link, passcode), the lobby link and the roster.
The Attachments tab's Agenda pack offers **From library** (`folder`, the Asset Picker over the modal, picks joined
once each) beside **Add attachment**, as the ticket's does. `EventRecurrenceField` (Decisions #403, #711) leads with a
**Repeats** `Select` (Does not repeat · Daily · Every weekday (Mon–Fri) · Weekly on {weekday} · Monthly
on … · Custom…), so any entry repeats without a routine; the routine inspector's `cadenceOnly` form is
a **Repeats** `ToggleSwitch`. Custom lays the rule out as the availability rule editor does: `Every [NumberInput] [Day · Week · Month · Year]`, for a weekly rule **On** as a
`WeekdayRail` (Monday first, at least one day, click or drag across the days), then an end (Never ·
On a date · After N). Beside the Repeats select an **Import from Availability template** `Select` offers the
reader's Availability templates (`withTemplates`, `useRepeatTemplates`, Decision #441): picking one
copies its days and interval into the rule, which stays editable, and the select reads back whichever
template the rule still matches; a template no single rule can follow is left out, and a Meta line
says how many. Every control writes `recurrenceRule` and reads it back. Under them, a polite
live region reads the rule as one Meta-register sentence. On Create, `seriesOf`
(`core/event-recurrence.ts`) lays the master and its occurrences onto the grid at the master's
wall-clock time, capped at `ENTRY_BATCH_MAX` and saying so. **Times stay mounted**: whether the When
row shows one picker or two follows the entry's kind (`composesAsMoment`), never its span, and an
Event's two ends stay at least five minutes apart (`core/entry-span.ts`, Decision #711): moving the
start carries the end, keeping the length (five minutes when there is less to carry), and an end
pulled to within five minutes of the start, or before it, takes the start to five minutes before it;
an Event that arrived ending at or before its start keeps both pickers, marks End
`invalid` with the reason beside it, and holds Create back. **A new entry may start in the past**: the
footer says so in a `warning` `Message` (`pastNotice`) without holding Create back — a single entry
when it starts before now, a series only when none of the occurrences it lays down is still to come.
The footer's left side is a `MetaLine` of the occurrence (date · time · length · zone,
`tabular-nums`), and the right side is Cancel (`text`) then Create (`filled` `primary`). On every event, the live status ("Upcoming in…") is
plain Meta text with no container (§B.11). Under an hour from the start it gains one `--pip-dot`
pip in `--warning`.

## The attendee row

_`EventAttendeePanel`, `features/calendar/components/`; Decision #703._

One row for the event modal's side rail, the inspector's guest list (`EventGuestList`) and the
meeting lobby. Each person is a three-track grid (`.evm-people__row`: `auto minmax(0, 1fr) auto`,
centred, `--space-3` apart): a 36px `UserAvatar`; who they are, the name in `--text-sm`
`--fw-medium` `--on-surface` (a `/[handle]` link with no underline whose colour eases to
`--primary-ink` over `--dur-fast`), a muted `--text-xs` **(You)** for the reader, and under it their
part (Host · Participant · Optional · Guest) in `--text-xs` `--text-secondary`; then their answer on
the trailing edge, the word beside its glyph in its semantic ink (Going `check` · Maybe `help` ·
Declined `close` · Awaiting reply `hourglass`), so it is never colour alone. Where the host may take
someone off (the inspector's guest list; never the host's own row), a `text` `danger` `sm`
`iconOnly` `close` named "Remove {name}" with a portal `Tooltip` ("Remove attendee") follows the
answer. It shows on the row's hover or focus-within, always where there is no hover, and without a
transition under either reduced-motion channel. A Meta tally heads the list (2 going · 1 maybe · 0
declined · 1 awaiting reply). In the lobby the part line adds the check-in, ` · Joined · 10:28 AM`
in `--success` or ` · Not joined yet`, `tabular-nums`.
