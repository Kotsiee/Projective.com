import { assertEquals } from "@std/assert";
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
import { itemKindOfFile, sortDrop } from "./portfolio-upload.ts";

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

Deno.test("a new piece opens blank and public, with an empty tray and the stored cover kept", () => {
	const draft = pieceDraftOf(null);
	assertEquals(draft.isPublic, true);
	assertEquals(draft.items, []);
	assertEquals(draft.cover, { mode: "keep" });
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
	assertEquals(draft.coverPreview, null);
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

Deno.test("a chosen cover travels; clearing a stored one travels as null", () => {
	const draft = pieceDraftOf(piece);
	const set = { ...draft, cover: { mode: "set" as const, value: { sourceAssetId: ASSET_ID } } };
	const cleared = { ...draft, cover: { mode: "clear" as const } };
	assertEquals(pieceInput(set, PIECE_ID, draft).cover, { sourceAssetId: ASSET_ID });
	assertEquals(pieceInput(cleared, PIECE_ID, draft).cover, null);
	assertEquals(pieceDirty(draft, cleared), true);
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
