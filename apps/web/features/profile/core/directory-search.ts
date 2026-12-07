import {
	type DirectoryKind,
	type DirectoryLookupResult,
	DirectoryLookupResultSchema,
	type DirectoryOption,
} from "@projective/types/profile";
import { apiFetch } from "@web/utils/api-client.ts";
import { BACKGROUND_HEADER } from "@web/utils/offline.ts";

/**
 * directory-search — the client half of the profile directories (Decision #694): one search function
 * per dialog field, for `EntityCombobox`'s injected `search`. Each asks `GET /api/lookup/[kind]` and
 * answers the options as the route gave them; a failure is "no suggestions", so the field still
 * takes what was typed.
 *
 * Through `apiFetch`, so an access token that expired while the dialog was open is renewed and the
 * search retried. It is marked background work: a session that cannot be renewed leaves the field
 * without suggestions rather than navigating away from a half-filled dialog — the Save carries the
 * sign-in redirect.
 *
 * Client-safe: it only fetches `/api/lookup/*`.
 */

/** The lookup URL for one query. */
export function lookupUrl(kind: DirectoryKind, query: string, issuer?: string | null): string {
	const params = new URLSearchParams({ q: query });
	if (issuer) params.set("issuer", issuer);
	return `/api/lookup/${kind}?${params}`;
}

/** The options in a lookup's answer, or none when it is not one. */
export function optionsOf(body: unknown): DirectoryOption[] {
	const data = (body as { data?: unknown } | null)?.data;
	const parsed = DirectoryLookupResultSchema.safeParse(data);
	return parsed.success ? (parsed.data as DirectoryLookupResult).options : [];
}

/**
 * A search over one directory. `issuer` is read on every call, so a certification field follows the
 * issuer the person has picked since.
 */
export function directorySearch(
	kind: DirectoryKind,
	issuer?: () => string | null | undefined,
): (query: string, signal: AbortSignal) => Promise<DirectoryOption[]> {
	return async (query, signal) => {
		try {
			const res = await apiFetch(lookupUrl(kind, query, issuer?.()), {
				signal,
				headers: { Accept: "application/json", [BACKGROUND_HEADER]: "1" },
			});
			if (!res.ok) return [];
			return optionsOf(await res.json());
		} catch {
			return [];
		}
	};
}
