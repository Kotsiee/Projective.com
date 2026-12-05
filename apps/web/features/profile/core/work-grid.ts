import type { WorkPiece, WorkPieceMedia, WorkPieceMediaKind } from "@projective/types/profile";

/**
 * work-grid — the pure half of Selected work's live grid and its inspector (Decision #688): who the
 * pieces are by, how a piece's items are counted and dated in words, and how the inspector steps.
 */

/** Whose work the grid shows — the inspector's author line and the owner's upload target. */
export interface WorkAuthor {
	name: string;
	/** The canonical `@handle`. */
	handle: string;
	avatar: string;
	/** The person's user id: the owner of a dropped file's library row. */
	userId: string;
}

/** How the grid is being looked at. */
export type WorkGridMode = "visitor" | "editing" | "preview";

const NOUN: Readonly<Record<WorkPieceMediaKind, [string, string]>> = {
	image: ["picture", "pictures"],
	video: ["video", "videos"],
	model: ["3D model", "3D models"],
};

/**
 * A piece's items in words, for the inspector's meta line: "3 items · 1 video · 2 pictures". One item
 * is just its kind ("1 video") — "1 item" would tell the reader nothing.
 */
export function itemsLine(items: readonly Pick<WorkPieceMedia, "kind">[]): string[] {
	const counts = new Map<WorkPieceMediaKind, number>();
	for (const item of items) counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
	const kinds = (["video", "model", "image"] as const)
		.filter((k) => counts.has(k))
		.map((k) => {
			const n = counts.get(k)!;
			return `${n} ${NOUN[k][n === 1 ? 0 : 1]}`;
		});
	return items.length > 1 ? [`${items.length} items`, ...kinds] : kinds;
}

/** "Published 2 Nov 2026" in the reader's locale, or `null` when the date is unknown or unreadable. */
export function publishedLabel(iso: string | undefined, locale?: string): string | null {
	if (!iso) return null;
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return null;
	return date.toLocaleDateString(locale, {
		day: "numeric",
		month: "short",
		year: "numeric",
		timeZone: "UTC",
	});
}

/** The next index in a ring of `count`, stepping `dir`. */
export function stepIndex(index: number, count: number, dir: 1 | -1): number {
	if (count <= 0) return 0;
	return (index + dir + count) % count;
}

/** The accessible name of a tile: the title, then who it was for and its category. */
export function tileLabel(
	piece: Pick<WorkPiece, "title" | "client" | "category" | "items">,
): string {
	const parts = [piece.title];
	if (piece.client) parts.push(`for ${piece.client}`);
	parts.push(piece.category);
	if (piece.items.length > 1) parts.push(`${piece.items.length} items`);
	return parts.join(", ");
}
