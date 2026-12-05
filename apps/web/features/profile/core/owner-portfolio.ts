import type { CropState } from "@projective/types/files";
import {
	PORTFOLIO_LIMITS,
	type PortfolioCover,
	type PortfolioMediaInput,
	type SavePortfolioPiece,
	type WorkPiece,
	type WorkPieceMediaKind,
} from "@projective/types/profile";

/**
 * owner-portfolio — the pure half of the owner's piece editor (Decisions #439, #688): the draft a
 * piece opens on, the edits its media tray makes, and the request a save sends to
 * `org.save_portfolio_piece`.
 */

// #region Draft

/**
 * The category the public read shows for a piece filed under none (`live-profile.ts`
 * `workPieceOf`). It is a display fallback, not a stored value, so the editor opens it as empty
 * rather than writing it back.
 */
export const UNFILED_CATEGORY = "Work";

/** One item in the editor's tray. */
export interface DraftItem {
	/** Stable across reorders — the tray's key and the drag handle's identity. */
	key: string;
	kind: WorkPieceMediaKind;
	/** A KEPT item: the stored file the owner's read named. */
	fileId?: string;
	/** A NEW item: the library asset to publish, and a still's crop. */
	source?: { sourceAssetId: string; crop?: CropState };
	/** The still the tray draws (a picture, a video's poster); `null` for a model. */
	preview: string | null;
	/** A new video with no poster yet: the source the tray draws its first frame from. */
	videoSrc?: string;
	/** What the item is called to a screen reader and on a model's tile. */
	label: string;
	caption: string;
	/** A dropped file on its way into the library; `error` once it has stopped. */
	upload?: { progress: number; error?: string };
}

/** What a save does with the tile's cover: keep the stored one, clear it, or set a new still. */
export type CoverChoice =
	| { mode: "keep" }
	| { mode: "clear" }
	| { mode: "set"; value: PortfolioCover };

/** A piece as the editor edits it. */
export interface PieceDraft {
	title: string;
	client: string;
	category: string;
	description: string;
	isPublic: boolean;
	items: DraftItem[];
	cover: CoverChoice;
	/** What the cover control shows: the chosen still, else the stored cover, else none. */
	coverPreview: string | null;
}

let keySeq = 0;
/** A fresh tray key for an item that has no stored file yet. */
export function newItemKey(): string {
	keySeq += 1;
	return `new-${keySeq}`;
}

/** The draft a piece opens on — blank and public for a new one. */
export function pieceDraftOf(piece: WorkPiece | null): PieceDraft {
	if (!piece) {
		return {
			title: "",
			client: "",
			category: "",
			description: "",
			isPublic: true,
			items: [],
			cover: { mode: "keep" },
			coverPreview: null,
		};
	}
	return {
		title: piece.title,
		client: piece.client ?? "",
		category: piece.category === UNFILED_CATEGORY ? "" : piece.category,
		description: piece.description ?? "",
		isPublic: piece.isPublic ?? true,
		items: piece.items.map((item, i) => ({
			key: item.fileId ?? `stored-${i}`,
			kind: item.kind,
			fileId: item.fileId,
			preview: item.kind === "video"
				? item.poster ?? null
				: item.kind === "image"
				? item.src
				: null,
			label: item.caption || `${piece.title} — ${i + 1}`,
			caption: item.caption ?? "",
		})),
		cover: { mode: "keep" },
		coverPreview: piece.cover?.src ?? null,
	};
}

// #endregion

// #region Tray edits

/** How many more items the piece takes. */
export function roomFor(draft: Pick<PieceDraft, "items">): number {
	return Math.max(0, PORTFOLIO_LIMITS.items - draft.items.length);
}

/** The list with the item at `from` moved to `to` (both clamped); the same list when nothing moves. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
	const last = list.length - 1;
	const a = Math.max(0, Math.min(last, from));
	const b = Math.max(0, Math.min(last, to));
	if (a === b || list.length < 2) return [...list];
	const next = [...list];
	const [moved] = next.splice(a, 1);
	next.splice(b, 0, moved);
	return next;
}

/** Whether a dropped file is still on its way (a stopped one is not "busy", it is an error). */
export function uploading(draft: Pick<PieceDraft, "items">): boolean {
	return draft.items.some((i) => i.upload && !i.upload.error);
}

/** The first stopped upload's sentence, when one stopped. */
export function uploadError(draft: Pick<PieceDraft, "items">): string | null {
	return draft.items.find((i) => i.upload?.error)?.upload?.error ?? null;
}

// #endregion

// #region Dirty + request

/** One item's identity for the dirty check: which file, how cropped, what caption, in this order. */
function itemsSignature(items: readonly DraftItem[]): string {
	return items.map((i) =>
		[
			i.fileId ?? i.source?.sourceAssetId ?? i.key,
			i.caption.trim(),
			JSON.stringify(i.source?.crop ?? null),
		].join("|")
	).join("\n");
}

/** Whether the tray differs from the one the piece opened with. */
export function itemsChanged(initial: PieceDraft, draft: PieceDraft): boolean {
	return itemsSignature(initial.items) !== itemsSignature(draft.items);
}

/** Whether the draft holds anything a save would change. */
export function pieceDirty(initial: PieceDraft, draft: PieceDraft): boolean {
	return draft.cover.mode !== "keep" ||
		itemsChanged(initial, draft) ||
		draft.title !== initial.title ||
		draft.client !== initial.client ||
		draft.category !== initial.category ||
		draft.description !== initial.description ||
		draft.isPublic !== initial.isPublic;
}

/** One tray item as the request names it; `null` for one still uploading (it is never sent). */
function mediaInput(item: DraftItem): PortfolioMediaInput | null {
	const caption = item.caption.trim();
	const withCaption = caption ? { caption } : {};
	if (item.fileId) return { fileId: item.fileId, ...withCaption };
	if (item.source) {
		return {
			sourceAssetId: item.source.sourceAssetId,
			...(item.source.crop ? { crop: item.source.crop } : {}),
			...withCaption,
		};
	}
	return null;
}

/**
 * The request a save sends: trimmed, an empty caption sent as none. The item list travels for a new
 * piece and whenever the tray changed (it then REPLACES the stored list); an untouched tray sends
 * none, which keeps it. The cover travels only when chosen or cleared.
 */
export function pieceInput(
	draft: PieceDraft,
	id: string | null,
	initial: PieceDraft | null = null,
): SavePortfolioPiece {
	const client = draft.client.trim();
	const category = draft.category.trim();
	const sendItems = id === null || initial === null || itemsChanged(initial, draft);
	const media = sendItems
		? draft.items.map(mediaInput).filter((m): m is PortfolioMediaInput => m !== null)
		: undefined;
	return {
		...(id ? { id } : {}),
		title: draft.title.trim(),
		client: client || null,
		category: category || null,
		description: draft.description.trim(),
		isPublic: draft.isPublic,
		...(media ? { media } : {}),
		...(draft.cover.mode === "set"
			? { cover: draft.cover.value }
			: draft.cover.mode === "clear"
			? { cover: null }
			: {}),
	};
}

// #endregion

// #region Category suggestions

/**
 * The curated disciplines that match what the owner typed, best first: a prefix match on the whole
 * name or on any word, then a match anywhere. The owner's own text is a valid category whether or
 * not anything matches — the store keeps free text.
 */
export function categorySuggestions(
	query: string,
	curated: readonly string[],
	limit = 8,
): string[] {
	const q = query.trim().toLowerCase();
	if (!q) return curated.slice(0, limit);
	const starts: string[] = [];
	const words: string[] = [];
	const anywhere: string[] = [];
	for (const c of curated) {
		const lower = c.toLowerCase();
		if (lower.startsWith(q)) starts.push(c);
		else if (lower.split(/[\s&/-]+/).some((w) => w.startsWith(q))) words.push(c);
		else if (lower.includes(q)) anywhere.push(c);
	}
	return [...starts, ...words, ...anywhere].slice(0, limit);
}

// #endregion
