/**
 * public-copy — the database's public-copy floor, as a write service answers it (T&S P2a; Decision
 * #147 §1.B, #622 (A), #634).
 *
 * `security.tg_refuse_public_pii` and `security.tg_refuse_public_link` (00001001, triggers in
 * 00001895) refuse a public field that carries a contact or payment detail, before it is stored:
 * SQLSTATE `22023`, the message `<column>: <sentence>`, DETAIL the column and HINT `public_copy`.
 * Every service that writes public copy turns that into a `422` on the field the form shows, so the
 * author sees which control to fix. Public copy is refused, never masked.
 */

// #region Recognising the refusal
/** The HINT the floor tags its refusals with. */
export const PUBLIC_COPY_HINT = "public_copy";

/** The part of a PostgREST error the floor's refusal is read from. */
export interface PublicCopyError {
	code?: string | null;
	message?: string | null;
	details?: string | null;
	hint?: string | null;
}

/**
 * A public-copy refusal: the column the database named, the form field it is, and the sentence. A door
 * that writes a list names the row as well (`experience.2.org_name`, `org.save_profile`, PRD-D17), and
 * the field keeps that path (`experience.2.orgName`).
 */
export interface PublicCopyRefusal {
	column: string;
	field: string;
	message: string;
}

/** A column, or a list row's column (`certifications.0.credential_url`). */
const COLUMN = String.raw`[a-z_]+(?:\.\d+\.[a-z_]+)?`;

/** The floor's two sentence shapes, for a writer whose own door re-raises without the HINT. */
const SENTENCE = new RegExp(
	String.raw`^(${COLUMN}): ((?:Public text can't include|A link (?:must|can't)) .+)$`,
	"s",
);

/** A DETAIL that is exactly a column or a row's column. */
const DETAIL = new RegExp(String.raw`^${COLUMN}$`);

/** The fallback sentence when the database's own is missing. */
const FALLBACK = "Public text can't include contact or payment details.";

/**
 * The form field a column is shown as: camelCase, and a `*_text` twin is its rich column's field
 * (`description_text` → `description`, `body_text` → `body`). `aliases` maps a column a form names
 * differently (`bio` is the profile form's `story`). A list row's column keeps its path, each name
 * camelCased (`experience.2.org_name` → `experience.2.orgName`).
 */
export function publicCopyField(
	column: string,
	aliases: Readonly<Record<string, string>> = {},
): string {
	if (aliases[column]) return aliases[column];
	return column.split(".").map((part) =>
		part.replace(/_text$/, "").replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
	).join(".");
}

/**
 * The floor's refusal, or null for any other error. Recognised by its HINT, or (for a door that
 * re-raises a refusal under its own HINT) by its `22023` code and its exact sentence shape.
 */
export function publicCopyRefusal(
	error: PublicCopyError | null | undefined,
	aliases: Readonly<Record<string, string>> = {},
): PublicCopyRefusal | null {
	if (!error) return null;
	const message = (error.message ?? "").trim();
	const shaped = SENTENCE.exec(message);
	const tagged = error.hint === PUBLIC_COPY_HINT;
	if (
		!tagged &&
		!(shaped && (error.code === "22023" || error.code === undefined || error.code === null))
	) {
		return null;
	}
	// The sentence's own column wins: a door that re-raises keeps the message but may set its own DETAIL.
	const column = shaped?.[1] ?? (error.details ?? "").trim().match(DETAIL)?.[0];
	if (!column) return null;
	const sentence = shaped && shaped[1] === column ? shaped[2].trim() : FALLBACK;
	return { column, field: publicCopyField(column, aliases), message: sentence };
}
// #endregion
