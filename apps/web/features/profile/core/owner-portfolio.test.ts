import { assert, assertEquals } from "@std/assert";
import { type AssetItem, messageAttachmentFacets } from "@projective/types/files";
import { SavePortfolioPieceSchema, type WorkPiece } from "@projective/types/profile";
import {
	categorySuggestions,
	type DraftItem,
	moveItem,
	pieceDirty,
	pieceDraftOf,
	pieceInput,
	roomFor,
	UNFILED_CATEGORY,
	uploadError,
	uploading,
} from "./owner-portfolio.ts";
import { itemKindOfFile, itemOfAsset, sortDrop, sortPicks } from "./portfolio-upload.ts";

const PIECE_ID = "44444444-4444-4444-8444-444444444444";
const ASSET_ID = "55555555-5555-4555-8555-555555555555";
const FILE_A = "66666666-6666-4666-8666-666666666666";
const FILE_B = "77777777-7777-4777-8777-777777777777";
const CROP = { zoom: 1, rotation: 0, cx: 0, cy: 0 };

const piece: WorkPiece = {
	id: PIECE_ID,
	title: "Calm onboarding",
	category: UNFILED_CATEGORY,
	media: { kind: "image", src: "/a.webp", aspect: 1.6, alt: "Calm onboarding", fileId: FILE_A },
	items: [
		{ kind: "image", src: "/a.webp", aspect: 1.6, alt: "Calm onboarding", fileId: FILE_A },
		{
			kind: "video",
			src: "/b.mp4",
			poster: "/b.webp",
			aspect: 1.6,
			alt: "Calm onboarding",
			caption: "The walkthrough",
			fileId: FILE_B,
		},
	],
	href: "/a-lg.webp",
	description: "Four questions.",
	isPublic: false,
};

const newItem = (patch: Partial<DraftItem> = {}): DraftItem => ({
	key: "new-x",
	kind: "image",
	source: { sourceAssetId: ASSET_ID, crop: CROP },
	preview: "blob:x",
	label: "Picture",
	caption: "",
	...patch,
});

// #region Draft

Deno.test("a new piece opens blank and public, with an empty tray and no cover to retire", () => {
	const draft = pieceDraftOf(null);
	assertEquals(draft.isPublic, true);
	assertEquals(draft.items, []);
	assertEquals(draft.clearCover, false);
	assertEquals(roomFor(draft), 5);
	assertEquals(pieceDirty(draft, draft), false);
});

Deno.test("an edit opens its stored items in order: a still draws itself, a video its poster", () => {
	const draft = pieceDraftOf(piece);
	assertEquals(draft.category, "");
	assertEquals(draft.items.map((i) => [i.kind, i.fileId, i.preview, i.caption]), [
		["image", FILE_A, "/a.webp", ""],
		["video", FILE_B, "/b.webp", "The walkthrough"],
	]);
	assertEquals(draft.clearCover, false);
	assertEquals(roomFor(draft), 3);
});

// #endregion

// #region Tray

Deno.test("moveItem moves one item and clamps out-of-range indices", () => {
	assertEquals(moveItem(["a", "b", "c"], 0, 2), ["b", "c", "a"]);
	assertEquals(moveItem(["a", "b", "c"], 2, 0), ["c", "a", "b"]);
	assertEquals(moveItem(["a", "b", "c"], 1, 9), ["a", "c", "b"]);
	assertEquals(moveItem(["a"], 0, 3), ["a"]);
});

Deno.test("an upload in flight is busy; a stopped one is an error, not busy", () => {
	const flying = { items: [newItem({ upload: { progress: 0.4 } })] };
	const stopped = { items: [newItem({ upload: { progress: 0, error: "Too large." } })] };
	assertEquals([uploading(flying), uploadError(flying)], [true, null]);
	assertEquals([uploading(stopped), uploadError(stopped)], [false, "Too large."]);
});

// #endregion

// #region Request

Deno.test("an untouched tray travels as no media, which keeps the stored items", () => {
	const draft = pieceDraftOf(piece);
	const input = pieceInput({ ...draft, title: "Calmer onboarding" }, PIECE_ID, draft);
	assertEquals("media" in input, false);
	assertEquals("cover" in input, false);
	assertEquals(input.category, null);
	assertEquals(SavePortfolioPieceSchema.safeParse(input).success, true);
});

Deno.test("a reordered tray is dirty and travels whole, kept items by file id", () => {
	const draft = pieceDraftOf(piece);
	const moved = { ...draft, items: moveItem(draft.items, 1, 0) };
	assertEquals(pieceDirty(draft, moved), true);
	assertEquals(pieceInput(moved, PIECE_ID, draft).media, [
		{ fileId: FILE_B, caption: "The walkthrough" },
		{ fileId: FILE_A },
	]);
});

Deno.test("a new item travels as its library asset; one still uploading never travels", () => {
	const draft = pieceDraftOf(piece);
	const added = {
		...draft,
		items: [
			...draft.items,
			newItem({ caption: "  Detail  " }),
			newItem({ key: "new-y", source: undefined, upload: { progress: 0.2 } }),
		],
	};
	assertEquals(pieceInput(added, PIECE_ID, draft).media?.slice(2), [
		{ sourceAssetId: ASSET_ID, crop: CROP, caption: "Detail" },
	]);
});

Deno.test("slot 1 is the tile: a stored cover still opens dirty and a save retires it", () => {
	const withCover: WorkPiece = {
		...piece,
		cover: { kind: "image", src: "/c.webp", aspect: 1.6, alt: "" },
	};
	const draft = pieceDraftOf(withCover);
	assertEquals(draft.clearCover, true);
	assertEquals(pieceDirty(draft, draft), true);
	const input = pieceInput(draft, PIECE_ID, draft);
	assertEquals(input.cover, null);
	assertEquals("media" in input, false);
	assertEquals(SavePortfolioPieceSchema.safeParse(input).success, true);
});

Deno.test("a new piece is trimmed, sends its items, and the schema accepts it", () => {
	const input = pieceInput(
		{ ...pieceDraftOf(null), title: "  Night mode ", client: "  ", items: [newItem()] },
		null,
	);
	assertEquals(input.title, "Night mode");
	assertEquals(input.client, null);
	assertEquals("id" in input, false);
	assertEquals(input.media?.length, 1);
	assertEquals(SavePortfolioPieceSchema.safeParse(input).success, true);
});

Deno.test("a new piece with no item is refused before it travels", () => {
	const parsed = SavePortfolioPieceSchema.safeParse(
		pieceInput({ ...pieceDraftOf(null), title: "x" }, null),
	);
	assertEquals(parsed.success, false);
});

// #endregion

// #region Category

Deno.test("category suggestions rank a prefix, then a word, then anywhere", () => {
	const curated = ["Brand Identity", "Product Design", "3D & Motion", "Web Development"];
	assertEquals(categorySuggestions("", curated, 2), ["Brand Identity", "Product Design"]);
	assertEquals(categorySuggestions("de", curated), [
		"Product Design",
		"Web Development",
		"Brand Identity",
	]);
	assertEquals(categorySuggestions("mot", curated), ["3D & Motion"]);
	assertEquals(categorySuggestions("sign", curated), ["Product Design"]);
	assertEquals(categorySuggestions("knitting", curated), []);
});

// #endregion

// #region Drops

const file = (name: string, type: string, size = 10) =>
	new File([new Uint8Array(size)], name, { type });

Deno.test("a dropped file is a picture, a video, a glTF model, or nothing a piece holds", () => {
	assertEquals(itemKindOfFile(file("a.png", "image/png")), "image");
	assertEquals(itemKindOfFile(file("a.mp4", "video/mp4")), "video");
	assertEquals(itemKindOfFile(file("a.glb", "")), "model");
	assertEquals(itemKindOfFile(file("a.gltf", "model/gltf+json")), "model");
	assertEquals(itemKindOfFile(file("a.pdf", "application/pdf")), null);
	assertEquals(itemKindOfFile(file("a.svg", "image/svg+xml")), null);
});

Deno.test("a drop takes what fits, in order, and says what it left", () => {
	const drop = [
		file("a.png", "image/png"),
		file("notes.pdf", "application/pdf"),
		file("b.mp4", "video/mp4"),
		file("c.glb", ""),
	];
	const { take, refused } = sortDrop(drop, 2);
	assertEquals(take.map((t) => [t.file.name, t.kind]), [["a.png", "image"], ["b.mp4", "video"]]);
	assertEquals(
		refused,
		"That file isn't a picture, a video or a 3D model (.glb or .gltf). A piece holds up to 5 items.",
	);
	assertEquals(sortDrop([file("a.png", "image/png")], 5).refused, null);
});

// #endregion

// #region Picked from the library

function libraryRow(overrides: Partial<AssetItem>): AssetItem {
	return {
		id: "a1",
		kind: "image",
		category: "Image",
		name: "spread.jpg",
		ext: "jpg",
		url: "/api/files/object/a1",
		thumbnailUrl: "/api/files/object/a1?tier=sm",
		sizeBytes: 1000,
		sizeLabel: "1 KB",
		width: 1600,
		height: 1200,
		durationLabel: null,
		channelId: null,
		channelName: null,
		channelKind: null,
		messageId: null,
		messageText: null,
		messageAudioUrl: null,
		sender: null,
		createdAt: "2026-12-06T00:00:00Z",
		timeLabel: "",
		dayLabel: "",
		dateLabel: "",
		starred: false,
		...messageAttachmentFacets("u1", { visibility: "private" }),
		...overrides,
	};
}

Deno.test("a library pick becomes a picture, a video or a glTF model, drawn from what it has", () => {
	const still = itemOfAsset(libraryRow({}));
	assert(!("refusal" in still));
	assertEquals([still.kind, still.sourceAssetId, still.preview], [
		"image",
		"a1",
		"/api/media/proxy/a1?tier=md",
	]);

	const reel = itemOfAsset(
		libraryRow({ id: "v1", kind: "video", category: "Video", name: "reel.mp4" }),
	);
	assert(!("refusal" in reel));
	assertEquals([reel.kind, reel.preview, reel.videoSrc], [
		"video",
		"/api/files/object/a1?tier=sm",
		undefined,
	]);
	const bare = itemOfAsset(
		libraryRow({ kind: "video", category: "Video", name: "reel.mp4", thumbnailUrl: null }),
	);
	assert(!("refusal" in bare));
	assertEquals([bare.preview, bare.videoSrc], [null, "/api/files/object/a1"]);

	const model = itemOfAsset(
		libraryRow({
			id: "m1",
			kind: "file",
			category: "3D",
			name: "chair.glb",
			width: null,
			height: null,
		}),
	);
	assert(!("refusal" in model));
	assertEquals([model.kind, model.preview, model.label], ["model", null, "chair.glb"]);
});

Deno.test("a library pick refuses what the showcase would, and takes only what fits", () => {
	const refusal = (row: Partial<AssetItem>) => {
		const item = itemOfAsset(libraryRow(row));
		return "refusal" in item ? item.refusal : null;
	};
	assertEquals(
		refusal({ source: "google_drive" }),
		"Files from a connected drive can't be used here. Upload the picture instead.",
	);
	assertEquals(
		refusal({ status: "scanning" }),
		"That file is still being processed. Choose it again in a moment.",
	);
	assertEquals(
		refusal({ kind: "pdf", category: "Document", name: "brief.pdf" }),
		"That file isn't a picture, a video or a 3D model (.glb or .gltf).",
	);
	assertEquals(
		refusal({ kind: "file", category: "3D", name: "chair.obj" }),
		"Choose a glTF model (.glb or .gltf).",
	);
	assertEquals(
		refusal({ kind: "file", category: "3D", name: "big.glb", sizeBytes: 26 * 1024 * 1024 }),
		"A 3D model can be up to 25 MB.",
	);

	const { take, refused } = sortPicks(
		[
			libraryRow({ id: "a" }),
			libraryRow({ id: "b", status: "scanning" }),
			libraryRow({ id: "c", kind: "video", category: "Video", name: "c.mp4" }),
			libraryRow({ id: "d" }),
		],
		2,
	);
	assertEquals(take.map((t) => t.sourceAssetId), ["a", "c"]);
	assertEquals(
		refused,
		"That file is still being processed. Choose it again in a moment. A piece holds up to 5 items.",
	);
	assertEquals(sortPicks([libraryRow({})], 5).refused, null);
});

// #endregion
