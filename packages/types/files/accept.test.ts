import { assert, assertEquals } from "@std/assert";
import {
	ACCEPT_TOKEN_MAX,
	AcceptTokenSchema,
	PROGRAM_EXTENSIONS,
	typedExtension,
} from "./accept.ts";
import {
	ACCEPT_TREE,
	acceptLabel,
	type AcceptNode,
	acceptsFile,
	acceptSummary,
	acceptTokensOf,
	isKnownAcceptToken,
	readAcceptTokens,
} from "./accept-tree.ts";
import { describeFile, FileCategory } from "./categories.ts";
import { REFUSED_UPLOAD_EXTENSIONS } from "./download-risk.ts";
import { FileKind } from "./kinds.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

const all = (nodes: readonly AcceptNode[]): AcceptNode[] =>
	nodes.flatMap((n) => [n, ...all(n.children ?? [])]);
const NODES = all(ACCEPT_TREE);

// #region Typed extensions
test("an extension reads the same however it was typed", () => {
	for (const text of [".usd", "usd", " USD ", "*.usd", "scene.usd"]) {
		assertEquals(typedExtension(text), { token: ".usd" }, text);
	}
	for (
		const text of ["", " ", ".", "two words", "naïve", ".a/b", `.${"x".repeat(ACCEPT_TOKEN_MAX)}`]
	) {
		assertEquals(typedExtension(text), null, text);
	}
});

test("a type no upload accepts is refused with its reason", () => {
	for (const text of [".lnk", "iso", "setup.exe"]) {
		const typed = typedExtension(text);
		assert(typed && "refused" in typed, text);
	}
});

test("the write door takes the three shapes of a token and nothing else", () => {
	for (const token of ["image", "image/vector", "model/3d", ".fig", ".7z", ".c++"]) {
		assert(AcceptTokenSchema.safeParse(token).success, token);
	}
	for (
		const token of ["", ".", "Image", "a/b/c", ".FIG", "image/*", "two words", `.${"x".repeat(32)}`]
	) {
		assert(!AcceptTokenSchema.safeParse(token).success, token);
	}
});
// #endregion

// #region The catalogue
test("every node is a token the write door takes, and no token appears twice", () => {
	for (const { token } of NODES) assert(AcceptTokenSchema.safeParse(token).success, token);
	assertEquals(new Set(NODES.map((n) => n.token)).size, NODES.length);
});

test("the catalogue holds the extensions the picker is searched for", () => {
	for (const token of [".fig", ".blend", ".tsx", ".pdf", ".usd", ".abc", ".psd", ".zip"]) {
		assert(isKnownAcceptToken(token), token);
	}
	assert(!isKnownAcceptToken(".prproj"), "an unknown extension is one somebody types");
	assertEquals(acceptLabel("image/vector"), "Vector and interface design");
	assertEquals(acceptLabel(".prproj"), ".prproj");
});

test("no node asks for a file nobody could upload", () => {
	for (const { token } of NODES) {
		const ext = token.slice(1);
		assert(!REFUSED_UPLOAD_EXTENSIONS.has(ext) && !PROGRAM_EXTENSIONS.has(ext), token);
	}
});

test("every branch has something in it", () => {
	for (const node of NODES) if (node.children) assert(node.children.length > 0, node.token);
});
// #endregion

// #region Stored lists
test("every kind the old flat list could hold still reads as nodes of the tree", () => {
	for (const kind of FileKind.options) {
		const tokens = readAcceptTokens([kind]);
		assert(tokens.length > 0, kind);
		for (const token of tokens) assert(isKnownAcceptToken(token), `${kind} → ${token}`);
	}
	assertEquals(readAcceptTokens(["image", "pdf"]), ["image", ".pdf"]);
	assertEquals(readAcceptTokens(["file", "font", "image"]), [
		"model",
		"data",
		"font",
		"app",
		"image",
	]);
	assertEquals(readAcceptTokens([]), []);
});
// #endregion

// #region Checking a file
const named = (name: string, source = "supabase") => {
	const { extension, category } = describeFile(name);
	return { ext: extension, category, source };
};

test("a file is taken by its category, its part and its extension, and by nothing else", () => {
	assertEquals(acceptTokensOf(named("mark.svg")), ["image", "image/vector", ".svg"]);
	assertEquals(acceptTokensOf(named("Final cut.MP4")), ["video", ".mp4"]);
	assertEquals(acceptTokensOf(named("budget.xlsx")), ["doc", "doc/sheet", ".xlsx"]);
	assertEquals(acceptTokensOf(named("edit.prproj")), [".prproj"]);

	for (const tokens of [["image"], ["image/vector"], [".svg"], ["video", ".svg"], []]) {
		assert(acceptsFile(tokens, named("mark.svg")), tokens.join());
	}
	for (const tokens of [["image/raster"], [".png"], ["doc"], ["link"]]) {
		assert(!acceptsFile(tokens, named("mark.svg")), tokens.join());
	}
});

test("an extension nobody has heard of is taken only by its own name", () => {
	assert(acceptsFile([".prproj"], named("edit.prproj")));
	assert(!acceptsFile(["video", "app", "data"], named("edit.prproj")));
	assert(acceptsFile([], named("edit.prproj")));
});

test("a saved link is a link, whatever its address ends in", () => {
	const link = { ext: "pdf", category: "Document" as const, source: "link" };
	assert(acceptsFile(["link"], link));
	assert(!acceptsFile([".pdf", "doc"], link));
	assert(!acceptsFile(["link"], named("brief.pdf")));
	assert(acceptsFile([".pdf"], named("brief.pdf", "google_drive")));
});

test("the two retired words take what their nodes take", () => {
	assert(acceptsFile(["pdf"], named("brief.pdf")));
	assert(!acceptsFile(["pdf"], named("brief.docx")));
	assert(acceptsFile(["file"], named("scene.blend")));
	assert(!acceptsFile(["file"], named("photo.png")));
});

test("every extension in the tree is taken by its own token and by each branch above it", () => {
	const walk = (nodes: readonly AcceptNode[], above: string[]): void => {
		for (const { token, children } of nodes) {
			if (children) walk(children, [...above, token]);
			if (!token.startsWith(".")) continue;
			for (const t of [...above, token]) {
				assert(acceptsFile([t], named(`x${token}`)), `${t} ${token}`);
			}
		}
	};
	walk(ACCEPT_TREE, []);
});

test("the review door files each category under the same branch of the tree", () => {
	const sql = readFileSync(
		new URL(
			"../../../supabase/migrations/00001150_functions_projects_stage_funding_submissions.sql",
			import.meta.url,
		),
		"utf8",
	).replaceAll("\r\n", "\n");
	const body = sql.slice(sql.indexOf("FUNCTION projects.fn_accept_tokens_of("));
	const rows = new Map(
		[...body.slice(0, body.indexOf("END;\n$$;")).matchAll(/WHEN '([^']+)' +THEN '([^']+)'/g)]
			.map((m) => [m[1], m[2]]),
	);
	for (const category of FileCategory.options) {
		const branch = rows.get(category);
		const door = branch ? [...new Set([branch.split("/")[0], branch])] : [];
		assertEquals(door, acceptTokensOf({ ext: "", category, source: "supabase" }), category);
	}
});

test("a list of types reads as one line, and a long one is counted", () => {
	assertEquals(acceptSummary(["image", "doc/sheet", "pdf"]), "Images · Spreadsheets · .pdf");
	assertEquals(acceptSummary([".fig", ".psd", ".ai", ".svg"], 2), ".fig · .psd and 2 more");
	assertEquals(acceptSummary([".fig", ".psd", ".ai"], 2), ".fig · .psd · .ai");
	assertEquals(acceptSummary([]), "");
});
// #endregion
