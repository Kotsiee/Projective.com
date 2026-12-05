import { assertEquals } from "@std/assert";
import { SavePortfolioPieceSchema } from "@projective/types/profile";
import { portfolioPayload, refusalFrom } from "./live-profile-writes.ts";

/**
 * live-profile-writes_test — the snake_case piece `org.save_portfolio_piece` reads (Decisions #439,
 * #688): every field travels, an empty client or category as none, each new item and the cover as
 * the RENDITION the pipeline cut — never the library asset the editor named — and an absent cover or
 * item list as no key at all, because the door reads a present `null` as "clear it".
 */

Deno.test("a new piece travels with its renditions, not the library assets", () => {
	const input = SavePortfolioPieceSchema.parse({
		title: " Calm onboarding ",
		client: "  ",
		category: "Mobile",
		isPublic: false,
		media: [{ sourceAssetId: "0b7c1e2d-3f4a-4b5c-8d6e-7f8091a2b3c4", caption: " Hero " }],
		cover: { sourceAssetId: "1b7c1e2d-3f4a-4b5c-8d6e-7f8091a2b3c4" },
	});
	assertEquals(
		portfolioPayload(input, [{ file_id: "rendition-1", kind: "video", caption: "Hero" }], "rendition-2"),
		{
			id: null,
			title: "Calm onboarding",
			client: null,
			category: "Mobile",
			description: "",
			is_public: false,
			media: [{ file_id: "rendition-1", kind: "video", caption: "Hero" }],
			cover_file_id: "rendition-2",
		},
	);
});

Deno.test("an edit that keeps its items and cover sends neither key", () => {
	const input = SavePortfolioPieceSchema.parse({
		id: "6f1d2b8e-4a1c-4c55-9d1e-2f6b0e3a7c10",
		title: "Night mode",
		client: "Lantern Commerce",
		category: null,
		description: "Contrast and type at low light.",
		isPublic: true,
	});
	assertEquals(portfolioPayload(input, undefined, undefined), {
		id: "6f1d2b8e-4a1c-4c55-9d1e-2f6b0e3a7c10",
		title: "Night mode",
		client: "Lantern Commerce",
		category: null,
		description: "Contrast and type at low light.",
		is_public: true,
	});
});

Deno.test("clearing the cover sends an explicit null", () => {
	const input = SavePortfolioPieceSchema.parse({
		id: "6f1d2b8e-4a1c-4c55-9d1e-2f6b0e3a7c10",
		title: "Night mode",
		isPublic: true,
		cover: null,
	});
	assertEquals(portfolioPayload(input, undefined, null).cover_file_id, null);
	assertEquals("cover_file_id" in portfolioPayload(input, undefined, null), true);
});

// #region Public copy (T&S P2a, #634)
Deno.test("refusalFrom: public copy in the story is a 422 on story, the field the editor shows", () => {
	const result = refusalFrom({
		code: "22023",
		message: "bio: Public text can't include bank account numbers.",
		details: "bio",
		hint: "public_copy",
	});
	assertEquals(result.status, 422);
	assertEquals(result.errors, { story: "Public text can't include bank account numbers." });
});

Deno.test("refusalFrom: public copy in the headline is a 422 on headline", () => {
	assertEquals(
		refusalFrom({
			code: "22023",
			message: "headline: Public text can't include phone numbers.",
			details: "headline",
			hint: "public_copy",
		}).errors,
		{ headline: "Public text can't include phone numbers." },
	);
});
// #endregion
