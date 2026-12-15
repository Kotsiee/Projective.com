# Sessions and meetings

Session seats, sittings, no-show claims, session files and the meeting lobby.

Part of [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md). Section numbers never change, so cite `DESIGN_SYSTEM.md §<n>`.

## `SeatShare` and the seat-invite landing

_`features/view` · `features/projects`. Decision #522._

- **SeatShare** — the buyer's own seats on a group session in the lane body: one Meta sentence, who
  claimed the shared seats, and a Share control that becomes a read-only link field with Copy link
  and Turn off;
- with the email switch on (`canEmail`, MK-61, Decision #752) an email field and an outlined
  **Send** under the link send it to one address, and the confirmation never says what became of the
  address.
- **SeatInviteLanding** — `/invite/:token` for a seat link: who shared a seat on what, how many are
  left, and **Claim your seat** only while the link is open to this reader (copy pinned by
  `seat-invite-copy.test.ts`).
- **SessionAnswers** (MK-55, Decision #752) — the host's read of each booking's answers in the
  session sidebar. **EmailInvitationLanding** (PROJECTS NO1, Decision #566) — `/invite/:token` for
  an email invitation, on `invite-landing.css`: who invited the reader to what and as which role,
  then **Accept** (the one fill) and an outlined **Decline** only while it is theirs and open;
- `not_yours` names the masked address and links to the email settings (copy pinned by
  `email-invitation-copy.test.ts`).

## `SittingRoomLink`

_`features/projects/components/`, Decision #383, rulings R2 and R7._

A host's way out when a paid sitting has no room: a sentence, a link to Settings, the warning that a
link they add cannot record attendance so the payout is held, then `InputText` (https only, checked
by `checkJoinLink`) and **Add link**. Mounts above `SessionDisputes`, and renders nothing unless
`workspace.roomWanted` names a sitting.

## `CallActionBar` + `CallProposePanel`

_`features/calendar/components/`, Decision #343, ruling C3._

The moves a discovery call offers this viewer, from `CalendarEvent.callMoves`, in the event modal's
gate slot. The server decides which moves exist, and every door judges them again.

## `SessionDisputes` + `DisputeCaseDialog`

_`features/projects/components/`, Decision #212._

A session engagement's no-show section and its case dialog. `SessionDisputes` mounts in
`ProjectSidebar` under the Normal or Group session panel (props: `workspace` — the viewer's
`SessionWorkspace` after the dev preview — and `onNotice(message, severity)`, the sidebar's toast).
It is static text and controls, not a card (§3 gate 6): a meta-register label ("No-show claims")
under one hairline, then **Report no-show** (`--danger` text `sm` button, with the sitting's title
and UTC time as meta text) for an attendee on `workspace.claimable` only — the provider never sees
it, because PRODUCT_SPEC lets only the client claim — and one row per live claim plus the latest
ruling: the lifecycle `Tag` (`subtle`, rounded; warning for open / awaiting response, info under
review, success released / refunded, secondary split — a lifecycle status, §3 gate 7), one sentence
written for the viewer's side, and a **View case** text button. Report opens a `Dialog`
(`alertdialog`, 32rem; initial focus on the actions) that explains what happens to the money and how
the claim is decided, with an optional reason `Textarea` (480); a refusal stays beside the confirm.
After a claim or a statement the section re-reads the workspace (`SessionService.workspace`), so the
list follows the act (§3 gate 11). Renders nothing with nothing to report and no claim.
`DisputeCaseDialog` (`Dialog`, 36rem; props `open: Signal<boolean>`, `summary`, `workspace`,
`onChanged`) is the status panel and the Evidence Vault: the `Tag` and sentence, a `dl` of facts
(session · payment at stake · response due · paid to the provider / refunded to the attendee, every
amount server-formatted, `tabular-nums`), `DisputeRoomLog` (time in the room as one meta line, then
the room's frozen join and leave list, the same evidence the operator's `DisputeRulingDialog` shows,
Decision #383 (b)), the ruling's reasons, then the statements (who · when · text, evidence files as
links to `/api/media/proxy/:id`) and, while the case is live, the response form: `Textarea` (4,000) +
`FileUpload` (advanced queue, `sm`, a secondary outlined **Attach evidence** in its header,
`customUpload` → `uploadForProject` into the viewer's own library) + **Send response** / **File
statement**; **Send to an auditor now** in the footer when the case is awaiting a response. A
previewed case (the `disputeState` dev axis) is built client-side by `devDisputeCase` and never
fetched. Model: `core/dispute-view.ts` (labels, tones, sentences, UTC times, the dev preview).
Styles: `styles/session-disputes.css` (`sess-dispute*`, `dispute-dlg*`).

## `SessionForfeits`

_`features/projects/components/`, FBP DB21._

The host's forfeits, mounted in
`ProjectSidebar` under `SessionDisputes` with the same props. Static text and controls under the same
hairline label ("Forfeited sessions"): one row per `workspace.forfeits` entry, its title, its
`MoneyView` and a tier-5 **Refund this forfeit** text button, which opens `CommitReview` (the amount;
Session · Goes to · Comes from; **Refund in full**, its tier-1 commit, beside **Keep it**). After a
refund the section re-reads the workspace. Renders nothing for anyone but the host, and with no
forfeit. The order history's tier-5 **Cancel** on a digital product whose sale is still clearing
(`CheckoutOrdersScreen`, `line.cancel`) opens the same `CommitReview` (Purchase · Goes back to;
**Cancel purchase**), and the page re-reads on success.

## `SessionSeatCancel`

_`features/projects/components/`, SCH-WP7; audit S-22; Decision #343, ruling C2 (b)._

The attendee's own Cancel, mounted in `ProjectSidebar` beside the session's other sections
with the same props. Under a hairline label ("Your seat" on a group session, "Your booking" on a 1-1)
it states the outcome BEFORE the press as body text a step heavier than its reason (`--fw-medium`;
"Full refund", "Full refund: inside your hour's grace", "Full refund: the provider moved it", "Part
refund: the provider moved a session" (a started cohort's dissent exit, #344 (f)), "Part refund",
"The provider keeps the payment"), then the reason as `--text-secondary` meta, then a tier-5
**Cancel my seat** / **Cancel my booking** text button that opens `CommitReview` (If you cancel now ·
Why; its tier-1 commit beside **Keep it**). The outcome is the server's (`membership.cancel`), worded
by `seatCancelCopy` (`core/seat-cancel-view.ts`); the island never derives it. After a cancel the page
reloads, so the join control and the calendar follow the seat. Renders nothing for a host, a
prospect, an ended seat, or a booking whose every session has started. Dev axis:
`sessionCancelWindow`.

## `SessionSittings`

_`features/projects/components/`, SCH-WP7._

The provider's sessions, mounted beside `SessionSeatCancel`. One unboxed row per upcoming sitting
(its title, its UTC time and "session n of m" as meta, a tier-5 **Rename** that edits the title in
place with **Save** · **Keep it**), a meta line naming the payout's two steps ("a 24-hour review
window, then 7 days pending"), and on a group session a tier-5 **Add a session** that opens an
inline form (cohort when there is more than one, title, day, start in UTC, length) whose **Add
session** is the region's one filled button; the door's refusal shows beside it as meta text.
Renders nothing for anyone but the host.

## `SessionAnswers`

_`features/projects/components/`, MK-55, Decision #752._

What each booking answered to the listing's questions, for the host, mounted in `ProjectSidebar`
before `SessionFiles` with the same props. Static text under a hairline label ("What your client
told you" on a 1-1, "What your attendees told you" on a group session) and one `--text-secondary`
lede saying contact and payment details are hidden. One unboxed `<details>` row per booking, in
booking order: the buyer's name, then a meta line ("2 seats · booked 3 Oct", "Seat shared by Ana
Ruiz · claimed 3 Oct", "· finished"), opening onto a `<dl>` of question and answer, a file
question's files as `--primary` links where the host may open them. A claimed seat says whose
answers cover it, an account under 18 that its answers are not shown, and a booking with none "No
answers given." A 1-1's single booking starts open. The words are the server's, already masked
(`projects.get_session_answers`), worded by `core/session-answers-view.ts`. Renders nothing for
anyone but the host, and when nobody has booked (§3 gates 6, 7).

## `SessionFiles`

_`features/projects/components/`, MARKETPLACE SC12, Decision #638._

A session plan's files, mounted after `SessionSittings`. For an attendee: "Session files" in the
section-header register, then one unboxed row per file of the version they booked: an open file is a
`--primary` link (download glyph and name) to `/api/sessions/[slug]/files/[fileId]`, a shut one
plain text with a lock glyph, and under each a `--text-secondary` meta line ("Session 2 · PDF · 2
KB" and, while shut, when it opens in the sidebar's UTC labels, or "Opens when your host reveals
it"). A file whose session was refunded in full is not listed. For the host: "Files to reveal", a
meta sentence, and one row per sitting holding a Manual file (title; "Session 4 · Thu 3 Dec · 18:00
UTC · 1 file"), with a tier-5 **Reveal now** that opens `CommitReview` (Session · Opens · Who,
"They're told the files are ready. You can't hide them again.", its tier-1 **Reveal now** beside
**Not yet**); a revealed row says when. The list is read on mount and after a reveal. Renders
nothing with nothing to list. Dev axis: `sessionFiles` (`auto` · `open` · `shut` · `none`), a
preview over the server's list.

## `PlanFiles`

_`features/catalogue/components/plan/`, MARKETPLACE SC12, Decision #638._

The files one sitting hands its buyer, under its description on `/catalogue/[id]/plan`: one row per
file (an attachment glyph, the name truncated, a small `Select` for when it opens — On booking · At
session start · After session · Manual reveal, each option carrying its meaning as a description,
the On booking one naming the cancellation caveat — and an icon-only Remove), one hairline between
rows, then a tier-4 neutral outlined **Attach files** that opens the page's one `AssetPicker` for
that sitting. A new file starts At session start; at most eight per sitting. Below a 30rem container
the row wraps its Select under the name. The page's hint says a buyer gets the files as published.

## File questions

_`IntakeFields` · `QuestionFacets` · `QuoteCard` · `ConversationContextDrawer`, MARKETPLACE SC13, Decisions #639, #648._

A buyer question of the `file` kind renders in `IntakeFields` (`features/profile/components/hire/`)
as the `@projective/ui/fields` **FileUpload** in `advanced` mode inside the question's
`FormControl`: its hint is the seller's, then one meta line of the limits ("Up to 3 files ·
pictures, PDF, text, Office or ZIP · 10 MB each"), wired as the drop zone's description. A file
uploads as it is chosen (`auto`, one at a time) and joins the answer once it is in; one that fails
keeps its row with the reason and never joins; removing a row takes it off the answer and leaves the
file in the buyer's library. In the builder it is the palette's seventh tile, **File upload** with
the `upload` glyph, whose one facet is a `NumberInput` (1–5, "Files a buyer may send", locked once
published) over a `cat-sec__hint` sentence. The seller reads a file answer as its question and the
file's name, the name a `qte__link` / `msg-ctx__link` text link to `/inspect/fil-…` (new tab) when
they can open it, plain text when they no longer can: in the `QuoteCard` answers list and in the
conversation drawer's Questionnaire. No new token, class family or container: the controls are the
field layer's own and the links the surfaces' own.

## The meeting lobby

_`MeetLobby`, `features/calendar/islands/MeetLobby.island.tsx`, `styles/meet-lobby.css`; Decision #703._

`/meet/rom-…` has no app shell: its route skips `(dashboard)/_layout.tsx` (`skipInheritedLayouts`)
and draws its own sticky top bar (`.meet__bar`, solid `--surface-1`, one `--hairline` under it). The
leading edge holds the `Logo` (to `/home`) and a `text` `secondary` `sm` **Back to calendar**
(`arrow-left`). The trailing edge holds the reader's zone as Meta text beside a `globe` glyph
("London · GMT", its words hidden below 640px; a fact, never a pill, §B.11) and `LobbyCopyLink`, an
`outlined` `neutral` `sm` **Copy lobby link** whose label carries the outcome (Copied · Couldn’t
copy) with a live region for a reader who sees neither. The page is a container (`meet`) that sets
the dossier and the people side by side from 56rem of its own width (`7fr 4fr`). The dossier, on
`--bg`, leads with the status line. It is a lifecycle status, so its tone may carry it, but always
with words and a shaped mark (a ring, a filled dot once open), in `--text-sm` `--fw-medium`
`tabular-nums` with `role="timer"`, ticking each second: "Starts in 14m 20s" · "Room open · Starts
in 4m 05s" · "Room open · Live now" · "Meeting ended", open and live in `--success`. Then the title
in the display register (`--text-3xl`, `--fw-medium`), what it belongs to as a `--primary-ink` link,
a `MetaLine` (date · time · length · provider), and one `filled` `primary` `lg` **Join Google Meet**
(Zoom · Microsoft Teams · meeting; `video`). Outside the window it is disabled with the reason under
it ("Join opens at 10:20 AM."), a host's reads **Open room early**, and under it sits "Joining
records your attendance." (`shield-check`, Meta). Room details, Agenda and Agenda pack follow as
sections told apart by one top `--hairline` and the section-header register (`.meet__h`), never
boxed. Room details is a `dl` of one-line facts: the meeting link, which is the lobby's own address
and never the provider's, and the passcode, each `--font-mono` with the shared `CopyButton`. The
agenda is the sanitised stored HTML in `.evm-rich`, and the pack is `FileCard`s; each says plainly
when it is empty. The side region (solid `--surface-1`, `--radius-lg`) holds an invitee's **Your
answer** (`RSVP_ACTIONS` as `sm` Buttons, `aria-pressed`, the chosen one `filled`) over
`EventAttendeePanel` titled "Host & attendees", with check-ins. A refusal is the same bar over one
`EmptyState` with **Back to your calendar**. Every state renders through the island, so its
stylesheet always has a carrier.
