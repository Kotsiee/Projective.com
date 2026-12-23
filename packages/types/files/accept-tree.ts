import { isExtensionToken, PROGRAM_EXTENSIONS } from "./accept.ts";
import { categorizeFile, EXTENSION_CATEGORIES, type FileCategory } from "./categories.ts";
import { REFUSED_UPLOAD_EXTENSIONS } from "./download-risk.ts";

/**
 * files.accept-tree — the file types a stage can ask for, as the tree a person picks them from:
 * categories, their parts, and the extensions in each (`./accept.ts` is the grammar of a token).
 *
 * The extensions are `EXTENSION_CATEGORIES`' own. Each sits under the one category `categorizeFile`
 * gives it, so a file and the part that names it can never disagree. Types no upload accepts are left
 * out, and so are system files, keys and disk images: nobody hands those over as work, and a stage that
 * really wants one can still type its extension.
 */

// #region The catalogue
/** One node: a category, a part of one, or an extension. */
export interface AcceptNode {
	/** What is stored when this node is picked. */
	token: string;
	label: string;
	/** What an extension is, in words ("Figma Design File"). */
	detail?: string;
	children?: AcceptNode[];
}

type Category = Exclude<FileCategory, "Other">;

interface Part {
	key: string;
	label: string;
	categories: readonly Category[];
}

/** A category with one part shows its extensions directly: a level with one choice is not a level. */
const GROUPS: readonly { key: string; label: string; parts: readonly Part[] }[] = [
	{
		key: "image",
		label: "Images",
		parts: [
			{ key: "raster", label: "Photos and raster images", categories: ["Image"] },
			{ key: "vector", label: "Vector and interface design", categories: ["Vector"] },
		],
	},
	{ key: "video", label: "Video", parts: [{ key: "all", label: "Video", categories: ["Video"] }] },
	{ key: "audio", label: "Audio", parts: [{ key: "all", label: "Audio", categories: ["Audio"] }] },
	{
		key: "doc",
		label: "Documents",
		parts: [
			{ key: "text", label: "Text, PDF and eBooks", categories: ["Document", "Ebook"] },
			{ key: "sheet", label: "Spreadsheets", categories: ["Spreadsheet"] },
			{ key: "slides", label: "Presentations", categories: ["Presentation"] },
		],
	},
	{
		key: "model",
		label: "3D and CAD",
		parts: [
			{ key: "3d", label: "3D models", categories: ["3D"] },
			{ key: "cad", label: "CAD drawings", categories: ["CAD"] },
		],
	},
	{
		key: "code",
		label: "Code",
		parts: [
			{ key: "source", label: "Source code", categories: ["Code"] },
			{ key: "config", label: "Configuration", categories: ["Config"] },
		],
	},
	{
		key: "data",
		label: "Data",
		parts: [
			{ key: "file", label: "Data files", categories: ["Data"] },
			{ key: "database", label: "Databases", categories: ["Database"] },
			{ key: "map", label: "Maps", categories: ["GIS"] },
			{ key: "science", label: "Scientific and medical", categories: ["Scientific", "Medical"] },
		],
	},
	{ key: "font", label: "Fonts", parts: [{ key: "all", label: "Fonts", categories: ["Font"] }] },
	{
		key: "archive",
		label: "Archives",
		parts: [{ key: "all", label: "Archives", categories: ["Compression"] }],
	},
	{
		key: "app",
		label: "Apps and packages",
		parts: [
			{ key: "installer", label: "Apps and installers", categories: ["Executable"] },
			{ key: "package", label: "Code packages", categories: ["Package"] },
		],
	},
	{ key: "link", label: "Links", parts: [] },
];

function extensionsOf(categories: readonly Category[]): AcceptNode[] {
	const seen = new Set<string>();
	const out: AcceptNode[] = [];
	for (const category of categories) {
		for (const { extension, application } of EXTENSION_CATEGORIES[category]) {
			const ext = extension.toLowerCase();
			const token = `.${ext}`;
			if (seen.has(ext) || !isExtensionToken(token)) continue;
			if (REFUSED_UPLOAD_EXTENSIONS.has(ext) || PROGRAM_EXTENSIONS.has(ext)) continue;
			if (categorizeFile(`x${token}`) !== category) continue;
			seen.add(ext);
			out.push({ token, label: token, detail: application });
		}
	}
	return out;
}

/** Every file type a stage can ask for, in the order the picker lists them. */
export const ACCEPT_TREE: readonly AcceptNode[] = GROUPS.map(({ key, label, parts }) => {
	if (parts.length === 0) return { token: key, label };
	if (parts.length === 1) {
		return { token: key, label, children: extensionsOf(parts[0].categories) };
	}
	return {
		token: key,
		label,
		children: parts.map((part) => ({
			token: `${key}/${part.key}`,
			label: part.label,
			children: extensionsOf(part.categories),
		})),
	};
});
// #endregion

// #region Reading stored tokens
const LABELS: ReadonlyMap<string, string> = new Map(
	(function walk(nodes: readonly AcceptNode[]): [string, string][] {
		return nodes.flatMap((n) => [[n.token, n.label], ...walk(n.children ?? [])]);
	})(ACCEPT_TREE),
);

/** Whether the catalogue has this token. An extension it does not have is one somebody typed. */
export function isKnownAcceptToken(token: string): boolean {
	return LABELS.has(token);
}

/** What a stored token is called. One the catalogue does not have is its own name. */
export function acceptLabel(token: string): string {
	return LABELS.get(token) ?? token;
}

/** The two words of the old flat list that are no longer nodes of their own. */
const RETIRED: Readonly<Record<string, readonly string[]>> = {
	pdf: [".pdf"],
	// "Any other file": the categories that list had no word for.
	file: ["model", "data", "font", "app"],
};

/**
 * Stored tokens as the picker reads them. The column held a flat list of file kinds before it held a
 * tree; `image`, `video`, `audio`, `doc`, `code`, `archive` and `link` mean what they meant, and the
 * two retired words become the nodes that say the same.
 */
export function readAcceptTokens(stored: readonly string[]): string[] {
	return [...new Set(stored.flatMap((token) => RETIRED[token] ?? [token]))];
}
// #endregion

// #region Checking a file
/** What a file is judged by: the extension it was uploaded with, its category and where it lives. */
export interface AcceptSubject {
	/** Lower-cased, no dot. */
	ext: string;
	category: FileCategory;
	/** `files.items.source`. A saved link is a `link` and nothing else, whatever its address ends in. */
	source: string;
}

const CATEGORY_TOKENS: ReadonlyMap<FileCategory, readonly string[]> = new Map(
	GROUPS.flatMap(({ key, parts }) =>
		parts.flatMap((part) =>
			part.categories.map((category): [FileCategory, string[]] => [
				category,
				parts.length === 1 ? [key] : [key, `${key}/${part.key}`],
			])
		)
	),
);

/**
 * Every token that takes this file: its category, the part it sits in and its extension. The twin of
 * `projects.fn_accept_tokens_of` (00001150), which the review door judges a delivery by; the
 * `submission_door` probe checks that one against the answers `accept.test.ts` checks here.
 */
export function acceptTokensOf(file: AcceptSubject): string[] {
	if (file.source === "link") return ["link"];
	const groups = CATEGORY_TOKENS.get(file.category) ?? [];
	return file.ext ? [...groups, `.${file.ext.toLowerCase()}`] : [...groups];
}

/** Whether a stage's stored tokens take this file. An empty list takes any. */
export function acceptsFile(stored: readonly string[], file: AcceptSubject): boolean {
	if (stored.length === 0) return true;
	const tokens = new Set(readAcceptTokens(stored));
	return acceptTokensOf(file).some((token) => tokens.has(token));
}

/**
 * Stored tokens in words, for a line of text: "Images · Spreadsheets · .pdf". Past `max` names the
 * rest are counted ("and 4 more").
 */
export function acceptSummary(stored: readonly string[], max = Infinity): string {
	const names = readAcceptTokens(stored).map(acceptLabel);
	// One left over is named: "and 1 more" is no shorter than the name it hides.
	if (names.length <= max + 1) return names.join(" · ");
	return `${names.slice(0, max).join(" · ")} and ${names.length - max} more`;
}
// #endregion
