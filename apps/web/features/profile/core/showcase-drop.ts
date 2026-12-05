import { itemKindOfFile } from "./portfolio-upload.ts";

/**
 * showcase-drop — files dragged from the desktop onto the owner's six-slot showcase (Decision #688):
 * which file lands in which slot. Pure, so the rule is pinned by test.
 *
 * The slot the files were dropped ON is filled first (replacing what it holds), then the EMPTY slots
 * in order. Slot 1 is the thumbnail every card of the profile leads with, so it only ever takes a
 * picture: a video aimed at it moves on to the next slot that may hold it. A showcase holds pictures
 * and videos only, six at most; anything else is named in one sentence rather than silently dropped.
 */

export const SHOWCASE_SLOTS = 6;

/** One file and the slot it fills. */
export interface ShowcaseDrop {
	position: number;
	file: File;
	kind: "image" | "video";
}

/**
 * Where each dropped file goes. `target` is the slot under the pointer (`null` for the grid's own
 * gaps); `filled` the positions holding something now.
 */
export function planShowcaseDrop(
	files: readonly File[],
	target: number | null,
	filled: readonly number[],
): { drops: ShowcaseDrop[]; refused: string | null } {
	const empties: number[] = [];
	for (let p = 1; p <= SHOWCASE_SLOTS; p++) {
		if (!filled.includes(p) && p !== target) empties.push(p);
	}
	const open = target !== null ? [target, ...empties] : empties;
	const drops: ShowcaseDrop[] = [];
	let unsupported = 0;
	let over = 0;
	let videoOnCover = 0;
	for (const file of files) {
		const kind = itemKindOfFile(file);
		if (kind !== "image" && kind !== "video") {
			unsupported += 1;
			continue;
		}
		const at = open.findIndex((p) => p !== 1 || kind === "image");
		if (at < 0) {
			if (kind === "video" && open.length === 1 && open[0] === 1) videoOnCover += 1;
			else over += 1;
			continue;
		}
		drops.push({ position: open[at], file, kind });
		open.splice(at, 1);
	}
	const notes: string[] = [];
	if (unsupported) {
		notes.push(
			unsupported === 1
				? "Your showcase takes pictures and videos only."
				: `${unsupported} files aren't pictures or videos.`,
		);
	}
	if (videoOnCover) notes.push("Slot 1 is your thumbnail, so it takes a picture.");
	if (over) notes.push(`Your showcase holds ${SHOWCASE_SLOTS}; ${over} didn't fit.`);
	return { drops, refused: notes.length ? notes.join(" ") : null };
}

/** The slot a drag is over: the nearest `[data-position]` ancestor of the event's target. */
export function slotUnder(target: EventTarget | null): number | null {
	const el = (target as Element | null)?.closest?.("[data-position]");
	const n = Number(el?.getAttribute("data-position"));
	return Number.isInteger(n) && n >= 1 && n <= SHOWCASE_SLOTS ? n : null;
}
