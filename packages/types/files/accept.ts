import { z } from "zod";
import { REFUSED_TYPE_MESSAGE, REFUSED_UPLOAD_EXTENSIONS } from "./download-risk.ts";

/**
 * files.accept — the words a stage says which files it takes in (`project_stages.allowed_file_kinds`).
 *
 * One token is one of three things, told apart by its shape:
 *
 * - a **category**: `image`, `doc`, `model`. Everything in it, including extensions added later;
 * - a **part** of one: `image/vector`, `doc/spreadsheet`;
 * - an **extension**: `.fig`, `.usd`. It may be one this platform has never heard of.
 *
 * An empty list accepts anything. The first two are named by the catalogue in `./accept-tree.ts`; this
 * module is the grammar alone, so a schema can check a token without loading 700 extensions.
 */

// #region Tokens
/** The longest token. */
export const ACCEPT_TOKEN_MAX = 32;
/**
 * The most tokens one stage may list. More than the catalogue holds, so no choice made in the picker
 * can be one the save refuses.
 */
export const MAX_ACCEPT_TOKENS = 800;

export const ACCEPT_TOKENS_TOO_MANY =
	`List up to ${MAX_ACCEPT_TOKENS} file types. Pick a whole category instead.`;

const EXTENSION_TOKEN = /^\.[a-z0-9][a-z0-9_+-]*$/;
const GROUP_TOKEN = /^[a-z0-9]+(?:\/[a-z0-9]+)?$/;

/** Whether `token` names one extension rather than a category. */
export function isExtensionToken(token: string): boolean {
	return EXTENSION_TOKEN.test(token);
}

/** One accept token, as the write door takes it. */
export const AcceptTokenSchema = z.string().max(
	ACCEPT_TOKEN_MAX,
	`Keep each file type to ${ACCEPT_TOKEN_MAX} characters or fewer.`,
).refine(
	(token) => EXTENSION_TOKEN.test(token) || GROUP_TOKEN.test(token),
	"Enter a file type such as .fig.",
);
// #endregion

// #region A typed extension
/** What a typed file type comes to: a token to add, or why it cannot be one. */
export type TypedExtension = { token: string } | { refused: string };

/**
 * Read an extension somebody typed: `.usd`, `usd`, `*.USD` and `scene.usd` are all `.usd`. `null` when
 * the text is not an extension at all, and `refused` when it is one no upload here accepts, so a stage
 * can never ask for a file nobody is able to send.
 */
export function typedExtension(text: string): TypedExtension | null {
	const bare = text.trim().toLowerCase();
	if (bare === "" || /\s/.test(bare)) return null;
	const token = `.${bare.slice(bare.lastIndexOf(".") + 1)}`;
	if (token.length > ACCEPT_TOKEN_MAX || !isExtensionToken(token)) return null;
	if (REFUSED_UPLOAD_EXTENSIONS.has(token.slice(1))) return { refused: REFUSED_TYPE_MESSAGE };
	if (PROGRAM_EXTENSIONS.has(token.slice(1))) return { refused: PROGRAM_REFUSED };
	return { token };
}

/** Compiled programs, which the uploader refuses by their bytes whatever they are called. */
export const PROGRAM_EXTENSIONS: ReadonlySet<string> = new Set(["exe", "dll", "so", "sys", "drv"]);
const PROGRAM_REFUSED = "Programs can't be uploaded here.";
// #endregion
