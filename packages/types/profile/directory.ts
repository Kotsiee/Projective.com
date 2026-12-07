import { z } from "zod";

/**
 * profile.directory — the Zod SSOT for the profile directories (Decision #694): what the Add
 * education ⁄ Add a role ⁄ Add a certification dialogs ask `GET /api/lookup/[kind]` for, and the
 * options it answers with. The tables and their readers are `org.directory_*`,
 * `org.certification_catalog` and `org.lookup_*` (00000011, 00001041).
 *
 * A pick is a MATCH, never a verification: it gives the row a logo and a known name, and the save keeps
 * it only while the row's text is still that name. `org.certifications.verified` stays the platform's
 * own check (§B.11).
 */

// #region Kinds

/**
 * What a dialog field searches. `universities` · `organizations` (the directory plus public
 * Projective businesses) · `issuers` · `certifications` (optionally one issuer's) · and three word
 * lists: `qualifications`, `fields` (of study) and `roles` (titles).
 */
export const DIRECTORY_KINDS = [
	"universities",
	"organizations",
	"issuers",
	"certifications",
	"qualifications",
	"fields",
	"roles",
] as const;
export const DirectoryKind = z.enum(DIRECTORY_KINDS);
export type DirectoryKind = z.infer<typeof DirectoryKind>;

/** The fewest characters each kind searches on; below it the answer is empty, or the focus list. */
export const DIRECTORY_MIN_QUERY: Record<DirectoryKind, number> = {
	universities: 2,
	organizations: 1,
	issuers: 0,
	certifications: 2,
	qualifications: 0,
	fields: 0,
	roles: 0,
};

/** The most options one lookup returns. */
export const DIRECTORY_MAX_LIMIT = 20;
// #endregion

// #region Request

/** `GET /api/lookup/[kind]`'s query. `issuer` narrows `certifications` to one issuer's catalogue. */
export const DirectoryLookupQuerySchema = z.object({
	q: z.string().trim().max(120).default(""),
	issuer: z.string().uuid().optional(),
	limit: z.coerce.number().int().min(1).max(DIRECTORY_MAX_LIMIT).optional(),
});
export type DirectoryLookupQuery = z.infer<typeof DirectoryLookupQuerySchema>;
// #endregion

// #region Options

/**
 * One suggestion. `label` is the exact text the field takes (and the save compares a match against);
 * `meta` is the quiet middot line beside it (a country, an industry, an issuer) — facts, never
 * chips; `logo` a same-origin URL, absent when the institution has none to show.
 */
export const DirectoryOptionSchema = z.object({
	/** The directory row's id (or the business's, when `source` is `business`). */
	id: z.string().uuid(),
	label: z.string().min(1).max(200),
	meta: z.array(z.string().max(120)).max(3),
	logo: z.string().max(2048).optional(),
	/**
	 * Where an organisation option comes from: the curated directory, or a public Projective business
	 * (saved as `businessId`, and its row links to the business's page). Absent on the other kinds.
	 */
	source: z.enum(["directory", "business"]).optional(),
	/** A certification's issuer, so picking one also fills the Issued by field. */
	issuer: z.object({
		id: z.string().uuid(),
		name: z.string(),
		logo: z.string().max(2048).optional(),
	}).optional(),
});
export type DirectoryOption = z.infer<typeof DirectoryOptionSchema>;

/** The lookup's answer. */
export const DirectoryLookupResultSchema = z.object({
	kind: DirectoryKind,
	options: z.array(DirectoryOptionSchema).max(DIRECTORY_MAX_LIMIT),
});
export type DirectoryLookupResult = z.infer<typeof DirectoryLookupResultSchema>;
// #endregion
