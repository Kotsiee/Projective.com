import { z } from "zod";

/**
 * org.user_presence — a person's status (Decision #701, amending #676 (A)): the Zod SSOT for the
 * table, the document `org.get_profile_view` carries as `presence`, and the one write
 * (`org.set_my_presence`, `PUT /api/user/presence`). Backs `documentation/database/org/*`.
 *
 * A status is one of five (Decision #718): Available · Busy · Tentative · Focus · Not working. There is
 * no "auto" status; `autoFromCalendar` (on by default) makes the status follow the published working
 * hours, the held workload and what is on the calendar now, and reads Available when none of them says
 * anything — so a person always has a status, never "Set a status". A status picked by hand stands over
 * the sync until `availabilityUntil`; picked with no clear time it turns the sync off. While `showAvailabilityStatus` is false nobody else receives the document at
 * all — the gate is in the definer (`org.fn_profile_presence`), not in a renderer — and a minor's
 * status is never shown to anyone else (Decision #208).
 *
 * Not the seller's discovery `org.freelancer_profiles.availability_status`
 * (`FreelancerProfileRowSchema.availabilityStatus`), which search reads to rank and hide.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = z.string().regex(UUID_RE, "Expected a UUID.");
const timestamp = z.string();

// #region Statuses
/** Every status, in the picker's order (`ck_user_presence_status`). */
export const PRESENCE_STATUSES = [
	"available",
	"busy",
	"tentative",
	"focus",
	"not_working",
] as const;

export const PresenceStatus = z.enum(PRESENCE_STATUSES);
export type PresenceStatus = z.infer<typeof PresenceStatus>;

/** A status a person sets by hand: any of the five (the name predates Decision #718's removal of `auto`). */
export type ManualPresenceStatus = PresenceStatus;

/** The longest note (`ck_user_presence_note`). */
export const PRESENCE_NOTE_MAX = 80;

/** How far ahead a hand-set status may be told to clear (`org.set_my_presence`). */
export const PRESENCE_CLEAR_MAX_DAYS = 30;
// #endregion

// #region The calendar's answer
/**
 * What holds the person's time now (`org.fn_presence_calendar_now`): time off (a blackout or a Not
 * working entry), a Busy entry or call, or a Tentative hold. Never a title, an id or a kind.
 */
export const PresenceCalendarState = z.enum(["busy", "tentative", "not_working"]);
export type PresenceCalendarState = z.infer<typeof PresenceCalendarState>;

export const PresenceCalendarNowSchema = z.object({
	state: PresenceCalendarState,
	/** When the span holding the time ends. */
	until: timestamp,
});
export type PresenceCalendarNow = z.infer<typeof PresenceCalendarNowSchema>;
// #endregion

// #region Row + document
/** A row of `org.user_presence`. No row reads as synced with the calendar, shown. */
export const UserPresenceRowSchema = z.object({
	userId: uuid,
	availabilityStatus: PresenceStatus,
	availabilityNote: z.string().min(1).max(PRESENCE_NOTE_MAX).nullable(),
	/** When a hand-set status lapses (back to the calendar while synced, else to Available). */
	availabilityUntil: timestamp.nullable(),
	/** Whether the status follows the working hours and calendar (Decision #718). */
	autoFromCalendar: z.boolean(),
	showAvailabilityStatus: z.boolean(),
	updatedAt: timestamp,
});
export type UserPresenceRow = z.infer<typeof UserPresenceRowSchema>;

/**
 * The status as `org.fn_profile_presence` answers it. The owner's carries `showAvailabilityStatus`
 * and a lapsed status as it was stored; anyone else's carries no visibility flag and has a lapsed
 * status already folded to Available, and does not exist at all while the status is hidden.
 */
export const PresenceDocumentSchema = z.object({
	availabilityStatus: PresenceStatus,
	availabilityNote: z.string().max(PRESENCE_NOTE_MAX).nullable(),
	availabilityUntil: timestamp.nullable(),
	/** Whether the status follows the calendar; an older read without it reads as on. */
	autoFromCalendar: z.boolean().default(true),
	/** The owner's own switch; absent from anyone else's copy. */
	showAvailabilityStatus: z.boolean().optional(),
	calendarNow: PresenceCalendarNowSchema.nullable(),
});
export type PresenceDocument = z.infer<typeof PresenceDocumentSchema>;
// #endregion

// #region The write
/**
 * `PUT /api/user/presence` → `org.set_my_presence`: a key left out stays as it is, so the status
 * picker and the switches never overwrite each other. Turning `autoFromCalendar` on ends a hand-set
 * status; a hand-set status left with no clear time turns it off (Decision #718).
 */
export const SetPresenceInputSchema = z.object({
	availabilityStatus: PresenceStatus.optional(),
	/** Blank or `null` clears the note. */
	availabilityNote: z.string().trim().max(PRESENCE_NOTE_MAX).nullable().optional(),
	/** A future moment within {@link PRESENCE_CLEAR_MAX_DAYS} days, or `null` to keep it until changed. */
	availabilityUntil: z.iso.datetime({ offset: true }).nullable().optional(),
	autoFromCalendar: z.boolean().optional(),
	showAvailabilityStatus: z.boolean().optional(),
}).refine(
	(v) =>
		v.availabilityStatus !== undefined || v.availabilityNote !== undefined ||
		v.availabilityUntil !== undefined || v.autoFromCalendar !== undefined ||
		v.showAvailabilityStatus !== undefined,
	"Nothing to change.",
);
export type SetPresenceInput = z.infer<typeof SetPresenceInputSchema>;
// #endregion

// #region Words
/** The picker's name for each status. */
export const PRESENCE_STATUS_LABEL: Readonly<Record<PresenceStatus, string>> = {
	available: "Available",
	busy: "Busy",
	tentative: "Tentative",
	focus: "Focus / Do not disturb",
	not_working: "Not working",
};

/** The short name a status line or a tooltip shows. */
export const PRESENCE_STATUS_SHORT: Readonly<Record<ManualPresenceStatus, string>> = {
	available: "Available",
	busy: "Busy",
	tentative: "Tentative",
	focus: "Focus",
	not_working: "Not working",
};

/** What each status tells the people who see it, said where it is picked. */
export const PRESENCE_STATUS_HINT: Readonly<Record<PresenceStatus, string>> = {
	available: "Open to messages and new work.",
	busy: "Working, but replies may take a while.",
	tentative: "Might be free. Check with you before counting on it.",
	focus: "Heads down. Best not to interrupt.",
	not_working: "Away from work, like a day off or out of office.",
};

/** The calendar-sync switch's words (Decision #718). */
export const PRESENCE_SYNC_LABEL = "Sync with calendar & working hours";
// #endregion

// #region Resolution
/**
 * Every tone a status dot can draw: the five statuses, and `away` — kept for the dot's own vocabulary
 * (and older reads); the resolver below never answers it, since outside the working hours reads
 * Not working (Decision #718).
 */
export type PresenceTone = PresenceStatus | "away";

/** What the sync reads from the hours and the held workload (the web's `presenceAt`). */
export interface DerivedPresence {
	tone: "available" | "busy" | "away";
	/** The next edge in words (`Until 5:30 PM`), or `null`. */
	next: string | null;
}

/** The status a reader should be shown at `now`, and where it came from. */
export interface EffectivePresence {
	tone: PresenceStatus;
	/**
	 * `manual`: set by hand · `calendar`: an entry holds the time · `hours`: the working hours ·
	 * `default`: nothing says otherwise, so Available (Decision #718).
	 */
	source: "manual" | "calendar" | "hours" | "default";
	/** The note to show, or `null` (a lapsed status takes its note with it). */
	note: string | null;
	/** When this reading ends (ms), or `null` when nothing scheduled ends it. */
	until: number | null;
	/** The derived reading's own next-edge words, for the `hours` source. */
	next: string | null;
}

/** Whether the document follows the calendar; an older read without the flag reads as on. */
export function syncsWithCalendar(doc: PresenceDocument | null | undefined): boolean {
	return doc?.autoFromCalendar ?? true;
}

/**
 * Whether a hand-set status still stands at `now`: one with a clear time stands until it; one with no
 * clear time stands only while the sync is off (with the sync on it is merely the last status picked).
 */
export function manualStatusStands(doc: PresenceDocument | null | undefined, now: number): boolean {
	if (!doc) return false;
	if (doc.availabilityUntil === null) return !syncsWithCalendar(doc);
	const until = Date.parse(doc.availabilityUntil);
	return !Number.isFinite(until) || until > now;
}

/**
 * The status to show at `now` (Decision #718). A hand-set status wins while it stands. Otherwise, with
 * the sync off, Available. With the sync on: what the calendar says holds the time, while its span
 * lasts; then the working hours (outside them reads Not working); then Available — a person with a
 * status document always has a status. `null` only with no document and no published hours: another
 * person's hidden status, whose dot is then not drawn.
 */
export function effectivePresence(
	doc: PresenceDocument | null | undefined,
	derived: DerivedPresence | null,
	now: number,
): EffectivePresence | null {
	if (doc && manualStatusStands(doc, now)) {
		const until = doc.availabilityUntil ? Date.parse(doc.availabilityUntil) : null;
		return {
			tone: doc.availabilityStatus,
			source: "manual",
			note: doc.availabilityNote,
			until,
			next: null,
		};
	}
	const fallback: EffectivePresence = {
		tone: "available",
		source: "default",
		note: null,
		until: null,
		next: null,
	};
	if (doc && !syncsWithCalendar(doc)) return fallback;
	// While synced a note stands on its own; a lapsed hand-set status took its note with it.
	const note = doc && doc.availabilityUntil === null ? doc.availabilityNote : null;
	const calendar = doc?.calendarNow ?? null;
	const calendarUntil = calendar ? Date.parse(calendar.until) : NaN;
	if (calendar && calendarUntil > now) {
		return { tone: calendar.state, source: "calendar", note, until: calendarUntil, next: null };
	}
	if (derived) {
		const tone = derived.tone === "away" ? "not_working" : derived.tone;
		return { tone, source: "hours", note, until: null, next: derived.next };
	}
	return doc ? { ...fallback, note } : null;
}

/** The words for a tone on a status line: `Available`, `Busy`, …, `Away`. */
export function presenceToneLabel(tone: PresenceTone): string {
	return tone === "away" ? "Away" : PRESENCE_STATUS_SHORT[tone];
}
// #endregion
