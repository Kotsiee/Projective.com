import {
	DIRECTORY_MAX_LIMIT,
	DIRECTORY_MIN_QUERY,
	type DirectoryKind,
	type DirectoryLookupQuery,
	type DirectoryLookupResult,
	type DirectoryOption,
} from "@projective/types/profile";
import { getUserClient, useMocks } from "../../core/supabase.ts";
import { publicObjectUrl } from "../../core/storage-url.ts";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { mediaUrl, parseMediaRef } from "../files/public-media.ts";

/**
 * directory — the profile directories' lookup (Decision #694): what the Add education ⁄ Add a role ⁄
 * Add a certification dialogs suggest as the owner types, read through the `org.lookup_*` RPCs
 * (00001041) under the caller's own session, and mapped onto `DirectoryOption`.
 *
 * Also the one place a directory match's logo becomes a URL ({@link directoryLogoUrl}), so the
 * dialog's suggestions and the profile's rows draw the same picture.
 */

// #region Logos

/** The bucket a resolved directory logo is re-hosted in (`directory-logo.ts`). */
export const DIRECTORY_LOGO_BUCKET = "public_assets";

/** A bare, lower-case domain the logo route can be asked about; anything else is not one. */
export function isDirectoryDomain(domain: string): boolean {
	return domain.length <= 253 &&
		/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(domain);
}

/**
 * The logo for a directory match, as a same-origin-or-own-storage URL: the re-hosted file once one
 * was found, else the logo route (`/api/lookup/logo/<domain>`), which finds it on first use. Absent
 * when there is no match. Never the institution's own URL: a visitor's browser calls no third party.
 */
export function directoryLogoUrl(
	logoPath: string | null | undefined,
	domain: string | null | undefined,
): string | undefined {
	const stored = publicObjectUrl(DIRECTORY_LOGO_BUCKET, logoPath);
	if (stored) return stored;
	const d = (domain ?? "").trim().toLowerCase();
	return d && isDirectoryDomain(d) ? `/api/lookup/logo/${d}` : undefined;
}
// #endregion

// #region Rows → options

interface UniversityRow {
	id: string;
	name: string;
	country: string | null;
	domain: string | null;
	logo_path: string | null;
}
interface OrganizationRow {
	source: "directory" | "business";
	id: string;
	name: string;
	domain: string | null;
	industry: string | null;
	logo_path: string | null;
	logo: unknown;
	slug: string | null;
}
interface IssuerRow {
	id: string;
	name: string;
	domain: string;
	category: string;
	logo_path: string | null;
}
interface CertificationRow {
	id: string;
	name: string;
	issuer_id: string;
	issuer_name: string;
	issuer_domain: string;
	logo_path: string | null;
}
interface TermRow {
	id: string;
	label: string;
}

/** An issuer's category as the dialog's meta line says it. */
const ISSUER_CATEGORY: Record<string, string> = {
	platform: "Platform",
	cloud_dev: "Cloud & developer",
	design: "Design",
	course_provider: "Online courses",
	university: "University",
};

const words = (...parts: (string | null | undefined)[]) =>
	parts.map((p) => (p ?? "").trim()).filter((p) => p.length > 0);

/** One kind's rows as options. Pure: the test pins every kind's shape. */
export function toDirectoryOptions(
	kind: DirectoryKind,
	rows: readonly unknown[],
): DirectoryOption[] {
	switch (kind) {
		case "universities":
			return (rows as UniversityRow[]).map((r) => ({
				id: r.id,
				label: r.name,
				meta: words(r.country),
				logo: directoryLogoUrl(r.logo_path, r.domain),
			}));
		case "organizations":
			return (rows as OrganizationRow[]).map((r) =>
				r.source === "business"
					? {
						id: r.id,
						label: r.name,
						meta: ["On Projective"],
						logo: mediaUrl(parseMediaRef(r.logo), "sm") ?? undefined,
						source: "business" as const,
					}
					: {
						id: r.id,
						label: r.name,
						meta: words(r.industry),
						logo: directoryLogoUrl(r.logo_path, r.domain),
						source: "directory" as const,
					}
			);
		case "issuers":
			return (rows as IssuerRow[]).map((r) => ({
				id: r.id,
				label: r.name,
				meta: words(ISSUER_CATEGORY[r.category]),
				logo: directoryLogoUrl(r.logo_path, r.domain),
			}));
		case "certifications":
			return (rows as CertificationRow[]).map((r) => {
				const logo = directoryLogoUrl(r.logo_path, r.issuer_domain);
				return {
					id: r.id,
					label: r.name,
					meta: words(r.issuer_name),
					logo,
					issuer: { id: r.issuer_id, name: r.issuer_name, logo },
				};
			});
		default:
			return (rows as TermRow[]).map((r) => ({ id: r.id, label: r.label, meta: [] }));
	}
}
// #endregion

// #region Lookup

/** The word-list kinds, as `org.directory_terms.kind` names them. */
const TERM_KIND: Partial<Record<DirectoryKind, string>> = {
	qualifications: "qualification",
	fields: "field_of_study",
	roles: "role_title",
};

/** The RPC and its arguments for one lookup. */
export function lookupCall(
	kind: DirectoryKind,
	query: DirectoryLookupQuery,
): { fn: string; args: Record<string, unknown> } {
	// A typed query wants the few best matches; an empty one is someone browsing a short list (every
	// issuer, or one issuer's certifications), so it shows the whole of it, up to the ceiling.
	const p_limit = query.limit ?? (query.q === "" ? DIRECTORY_MAX_LIMIT : 8);
	const p_q = query.q;
	switch (kind) {
		case "universities":
			return { fn: "lookup_universities", args: { p_q, p_limit } };
		case "organizations":
			return { fn: "lookup_organizations", args: { p_q, p_limit } };
		case "issuers":
			return { fn: "lookup_cert_issuers", args: { p_q, p_limit } };
		case "certifications":
			return {
				fn: "lookup_certifications",
				args: { p_q, p_issuer_id: query.issuer ?? null, p_limit },
			};
		default:
			return { fn: "lookup_directory_terms", args: { p_kind: TERM_KIND[kind], p_q, p_limit } };
	}
}

/**
 * The suggestions for one dialog field. A signed-in caller only (the dialogs are the owner's), read
 * as them. Below a kind's shortest query — and with the database switched off — the answer is no
 * suggestions, which the dialog shows as its "use what you typed" row alone.
 */
export async function lookupDirectory(
	kind: DirectoryKind,
	query: DirectoryLookupQuery,
	actor: ReadActor,
): Promise<ServiceResult<DirectoryLookupResult>> {
	if (!canReadLive(actor)) return fail(401, { message: "Sign in to search the directory." });
	const shortest = kind === "certifications" && query.issuer ? 0 : DIRECTORY_MIN_QUERY[kind];
	if (useMocks() || query.q.length < shortest) return ok({ kind, options: [] });
	const { fn, args } = lookupCall(kind, query);
	try {
		const { data, error } = await getUserClient(actor.accessToken).schema("org").rpc(fn, args);
		if (error) return fail(503, { message: "Suggestions aren't available right now." });
		return ok({ kind, options: toDirectoryOptions(kind, (data ?? []) as unknown[]) });
	} catch {
		return fail(503, { message: "Suggestions aren't available right now." });
	}
}
// #endregion
