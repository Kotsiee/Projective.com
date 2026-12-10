import { signal } from "@preact/signals";
import {
	type PresenceDocument,
	PresenceDocumentSchema,
	type SetPresenceInput,
} from "@projective/types/org";
import { apiFetch } from "@web/utils/api-client.ts";

/**
 * presence-state — the signed-in person's own status (Decision #701), one store for every surface that
 * shows or changes it on a page: the header's avatar dot and account menu, the `/home` band and the
 * Settings section. Whichever renders first seeds it from the read it already holds (the account setup,
 * the home model, the settings loader), so no surface pays for a read of its own, and a change made in
 * one is drawn by all of them at once.
 *
 * Writes are optimistic: the patch is drawn at once and then reconciled against what
 * `PUT /api/user/presence` says the database holds — or rolled back, with the door's reason, when it
 * refuses.
 */

// #region Store
/** The owner's document: `undefined` until a surface seeds it, `null` when it could not be read. */
export const myPresence = signal<PresenceDocument | null | undefined>(undefined);

/** Whether a write is in flight, so a surface can say "Saving…" and hold a second write. */
export const presenceSaving = signal(false);

/** Seed the store from a read a surface already holds; a seeded store is never overwritten by an older read. */
export function seedPresence(doc: PresenceDocument | null | undefined): void {
	if (doc === undefined) return;
	if (myPresence.peek() === undefined || myPresence.peek() === null) myPresence.value = doc;
}
// #endregion

// #region Write
/**
 * The patch folded over a document, as the door folds it (Decision #718): turning the sync on clears the
 * clear time; a hand-set status left with no clear time turns the sync off.
 */
export function applyPresencePatch(
	doc: PresenceDocument | null | undefined,
	patch: SetPresenceInput,
): PresenceDocument {
	const base: PresenceDocument = doc ?? {
		availabilityStatus: "available",
		availabilityNote: null,
		availabilityUntil: null,
		autoFromCalendar: true,
		showAvailabilityStatus: true,
		calendarNow: null,
	};
	const status = patch.availabilityStatus ?? base.availabilityStatus;
	const note = patch.availabilityNote !== undefined
		? (patch.availabilityNote?.trim() || null)
		: base.availabilityNote;
	let until = patch.availabilityUntil !== undefined
		? patch.availabilityUntil
		: base.availabilityUntil;
	let sync = patch.autoFromCalendar ?? base.autoFromCalendar ?? true;
	if (patch.autoFromCalendar !== undefined) {
		if (sync) until = null;
	} else if (
		until === null &&
		(patch.availabilityStatus !== undefined ||
			(patch.availabilityUntil !== undefined && base.availabilityUntil !== null &&
				Date.parse(base.availabilityUntil) > Date.now()))
	) {
		sync = false;
	}
	return {
		...base,
		availabilityStatus: status,
		availabilityNote: note,
		availabilityUntil: until,
		autoFromCalendar: sync,
		showAvailabilityStatus: patch.showAvailabilityStatus ?? base.showAvailabilityStatus ?? true,
	};
}

/** The newest write; an older write's answer never overwrites a newer one's patch. */
let latest = 0;

/**
 * Change the status. Draws the patch at once, then settles on the stored document. Answers `null` on
 * success, or the reason it was refused (the store is then back where it was). Arrowing through the
 * status list writes once per step; only the last write's answer is drawn.
 */
export async function savePresence(patch: SetPresenceInput): Promise<string | null> {
	const before = myPresence.peek();
	const mine = ++latest;
	myPresence.value = applyPresencePatch(before, patch);
	presenceSaving.value = true;
	try {
		const res = await apiFetch("/api/user/presence", {
			method: "PUT",
			headers: { "content-type": "application/json", accept: "application/json" },
			body: JSON.stringify(patch),
		});
		const body = await res.json().catch(() => null) as
			| { ok?: boolean; message?: string; presence?: unknown }
			| null;
		const parsed = PresenceDocumentSchema.safeParse(body?.presence);
		if (mine !== latest) return null;
		if (!res.ok || !parsed.success) {
			myPresence.value = before;
			return body?.message ?? "Your status couldn't be saved. Try again in a moment.";
		}
		myPresence.value = parsed.data;
		return null;
	} catch {
		if (mine !== latest) return null;
		myPresence.value = before;
		return "We couldn't reach the server. Try again in a moment.";
	} finally {
		if (mine === latest) presenceSaving.value = false;
	}
}
// #endregion
