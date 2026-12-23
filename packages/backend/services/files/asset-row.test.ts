import { assertEquals, assertFalse } from "@std/assert";
import { AssetItemSchema, type AssetMetadata } from "@projective/types/files";
import { type FileItem, FileItemSchema } from "@projective/types/projects";
import {
	assetAddress,
	type ItemRow,
	toAssetFolder,
	toAssetItem,
	withMediaFacts,
} from "./asset-row.ts";
import { test } from "@projective/testing";
import process from "node:process";

const ID = "f3f21bc4-161f-4c1a-94d9-d1d0376bc346";

function row(over: Partial<ItemRow> = {}): ItemRow {
	return {
		id: ID,
		slug: "fil-abcdefghjk",
		owner_user_id: "950d68d1-8777-4bbe-ae59-3343e3e7f858",
		owner_type: "user",
		owner_entity_id: null,
		folder_id: null,
		bucket_id: "personal",
		storage_path: "950d68d1-8777-4bbe-ae59-3343e3e7f858/poster.png",
		display_name: "poster.png",
		original_name: "poster.png",
		mime_type: "image/png",
		size_bytes: 30316,
		category: "Image",
		metadata: {},
		status: "uploaded",
		source: "supabase",
		visibility: "private",
		purpose: null,
		starred: false,
		content_hash: null,
		hash_sampled: false,
		download_count: 0,
		external_web_url: null,
		link_url: null,
		link_domain: null,
		link_title: null,
		link_description: null,
		link_favicon_url: null,
		link_scan_status: null,
		link_scanned_at: null,
		created_at: "2026-10-09T12:00:00.000Z",
		...over,
	};
}

const CTX = {
	viewerId: "950d68d1-8777-4bbe-ae59-3343e3e7f858",
	folderPaths: new Map<string, string[]>(),
	downloaded: new Set<string>(),
	shareSlugs: new Map<string, string>(),
	now: Date.parse("2026-10-10T00:00:00.000Z"),
};

const IMAGE_METADATA: AssetMetadata = {
	version: 1,
	source: "client",
	extractedAt: "2026-10-09T12:00:00.000Z",
	media: {
		kind: "image",
		width: 1600,
		height: 900,
		aspectRatio: 1.7778,
		blurhash: "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
		colors: null,
		animated: false,
		vector: false,
		hasAlpha: null,
	},
	notes: [],
};

// #region assetAddress
test("assetAddress: a stored private image streams through the proxy, thumbnail at sm", () => {
	assertEquals(assetAddress(row(), "image"), {
		url: `/api/media/proxy/${ID}`,
		thumbnailUrl: `/api/media/proxy/${ID}?tier=sm`,
	});
});

test("assetAddress: a public-bucket object is proxied too — no storage host or path", () => {
	const previous = process.env.SUPABASE_PUBLIC_URL;
	process.env.SUPABASE_PUBLIC_URL = "https://storage.example.test";
	try {
		const address = assetAddress(
			row({ bucket_id: "avatars", storage_path: "u/brand.png" }),
			"image",
		);
		const json = JSON.stringify(address);
		assertFalse(json.includes("storage"));
		assertFalse(json.includes("avatars"));
		assertEquals(address.url, `/api/media/proxy/${ID}`);
	} finally {
		if (previous === undefined) delete process.env.SUPABASE_PUBLIC_URL;
		else process.env.SUPABASE_PUBLIC_URL = previous;
	}
});

test("assetAddress: a non-image has no thumbnail; an unsettled upload has no address", () => {
	assertEquals(assetAddress(row({ mime_type: "video/webm" }), "video"), {
		url: `/api/media/proxy/${ID}`,
		thumbnailUrl: null,
	});
	for (const status of ["pending_upload", "scanning", "error", "quarantined"]) {
		assertEquals(assetAddress(row({ status }), "image"), { url: "#", thumbnailUrl: null });
	}
});

test("assetAddress: a link and a mounted file keep their own URLs, trimmed", () => {
	assertEquals(assetAddress(row({ source: "link", link_url: " https://example.org/a " }), "link"), {
		url: "https://example.org/a",
		thumbnailUrl: null,
	});
	assertEquals(
		assetAddress(
			row({ source: "google_drive", external_web_url: "https://drive.example/x" }),
			"doc",
		),
		{ url: "https://drive.example/x", thumbnailUrl: null },
	);
	assertEquals(assetAddress(row({ source: "dropbox", external_web_url: null }), "doc"), {
		url: "#",
		thumbnailUrl: null,
	});
});
// #endregion

// #region toAssetItem + withMediaFacts
test("toAssetItem: a library row's assetId is its own id", () => {
	const item = AssetItemSchema.parse(toAssetItem(row(), CTX));
	assertEquals([item.id, item.assetId], [ID, ID]);
	assertEquals(item.url, `/api/media/proxy/${ID}`);
});

test("toAssetItem: a key that is not a files.items id carries no assetId", () => {
	const item = AssetItemSchema.parse(toAssetItem(row({ id: "fixture-1" }), CTX));
	assertEquals(item.assetId, null);
});

test("toAssetItem: a mounted connector row is read-only even to its owner; a link stays manageable", () => {
	const mounted = toAssetItem(
		row({ source: "onedrive", external_web_url: "https://contoso.sharepoint.com/f" }),
		CTX,
	);
	const link = toAssetItem(row({ source: "link", link_url: "https://figma.com/file/x" }), CTX);
	const stored = toAssetItem(row(), CTX);
	assertEquals([mounted.source, mounted.canManage], ["onedrive", false]);
	assertEquals([link.canManage, stored.canManage], [true, true]);
});

test("toAssetItem: only the person who added a mount may take it out of the library (#568 (c))", () => {
	const own = AssetItemSchema.parse(toAssetItem(row({ source: "google_drive" }), CTX));
	const theirs = toAssetItem(row({ source: "google_drive", owner_user_id: "someone-else" }), CTX);
	const signedOut = toAssetItem(row({ source: "google_drive" }), { ...CTX, viewerId: "" });
	const stored = toAssetItem(row(), CTX);
	assertEquals([own.canManage, own.canUnmount], [false, true]);
	assertEquals([theirs.canUnmount, signedOut.canUnmount], [undefined, undefined]);
	// A stored file or link is governed by canManage alone.
	assertEquals([stored.canManage, stored.canUnmount], [true, undefined]);
});

test("toAssetItem: a library's owners and admins may take any member's mount out (#568 ruling 2)", () => {
	const admin = { ...CTX, managesLibrary: true };
	const theirs = AssetItemSchema.parse(
		toAssetItem(row({ source: "google_drive", owner_user_id: "someone-else" }), admin),
	);
	const theirStored = toAssetItem(row({ owner_user_id: "someone-else" }), admin);
	assertEquals([theirs.canManage, theirs.canUnmount], [false, true]);
	// Governing the library never makes another member's upload theirs to manage or take out.
	assertEquals([theirStored.canManage, theirStored.canUnmount], [false, undefined]);
	// Without the flag, the same row stays its adder's alone.
	assertEquals(
		toAssetItem(row({ source: "google_drive", owner_user_id: "someone-else" }), CTX).canUnmount,
		undefined,
	);
});

test("toAssetItem: a console drive names a row's uploader; a personal library names nobody", () => {
	const maris = { id: CTX.viewerId, name: "Maris Delacroix", avatar: null, handle: "maris" };
	const named = AssetItemSchema.parse(
		toAssetItem(row(), { ...CTX, uploaders: new Map([[CTX.viewerId, maris]]) }),
	);
	assertEquals(named.sender, maris);
	assertEquals(toAssetItem(row(), CTX).sender, null);
	const stranger = toAssetItem(row({ owner_user_id: "someone-else" }), {
		...CTX,
		uploaders: new Map([[CTX.viewerId, maris]]),
	});
	assertEquals(stranger.sender, null);
});

test("toAssetFolder: a mounted folder is read-only even to its owner", () => {
	const folder = (source: string, color: string | null = null) =>
		toAssetFolder(
			{
				id: "a5f0c0de-0000-4000-8000-000000000001",
				name: "Clients",
				parent_folder_id: null,
				path: [],
				owner_type: "user",
				owner_user_id: CTX.viewerId,
				owner_entity_id: null,
				source,
				external_folder_id: source === "supabase" ? null : "0AbcFolder",
				visibility: "private",
				color,
				created_at: "2026-10-09T12:00:00.000Z",
				updated_at: "2026-10-09T12:00:00.000Z",
			},
			{ itemCount: 0, sizeBytes: 0 },
			{ viewerId: CTX.viewerId, shareSlug: null },
		);
	assertEquals([folder("google_drive").canManage, folder("supabase").canManage], [false, true]);
	assertEquals([folder("supabase").color, folder("supabase", "#3b82f6").color], [null, "#3b82f6"]);
});

test("withMediaFacts keeps a FileItem a FileItem and overlays the envelope", () => {
	const base: FileItem = FileItemSchema.parse({
		...toAssetItem(row(), CTX),
		id: "link-row-1",
		channelId: "c-1",
		channelName: "Discussion",
		channelKind: "general",
		messageId: "m-1",
		messageText: "",
		messageAudioUrl: null,
		sender: { id: "u-1", name: "Chloe", avatar: null, handle: "chloewinters" },
	});
	const merged = withMediaFacts(base, IMAGE_METADATA);
	FileItemSchema.parse(merged);
	assertEquals([merged.width, merged.height], [1600, 900]);
	assertEquals(merged.metadata?.media.kind, "image");
	assertEquals(merged.sender.name, "Chloe");
});

test("a renamed file keeps the extension it was uploaded with", () => {
	const renamed = (display_name: string) => toAssetItem(row({ display_name }), CTX);
	assertEquals([renamed("Launch poster").name, renamed("Launch poster").ext], [
		"Launch poster",
		"png",
	]);
	assertEquals(renamed("poster.fig").ext, "png");
	const link = toAssetItem(
		row({
			source: "link",
			original_name: "https://x.test/a.pdf",
			link_url: "https://x.test/a.pdf",
		}),
		CTX,
	);
	assertEquals([link.kind, link.ext], ["link", ""]);
});

test("withMediaFacts leaves a row nobody extracted untouched, with no envelope key", () => {
	const base = toAssetItem(row(), CTX);
	const merged = withMediaFacts(base, {});
	assertEquals([merged.width, merged.height], [null, null]);
	assertFalse("metadata" in merged && merged.metadata !== undefined);
});
// #endregion
