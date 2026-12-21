import type { CatalogueResult } from "../types/results.ts";
import { apiFetch } from "@web/utils/api-client.ts";
import { catalogueApiPath } from "./api-scope.ts";
import { invalidateCatalogueCache } from "./console-cache.ts";

/**
 * Catalogue transport primitives — the `fetch` helpers the thin {@link CatalogueService} composes over.
 * Reads are GETs; mutations (create / update / setStatus) are JSON POSTs. Any network/parse failure
 * degrades to a soft `{ ok: false, message }` rather than throwing, so islands stay dumb (mirrors
 * `projects/core/api.ts`).
 *
 * Requests go through {@link apiFetch}, so an expired access token on a `/api/catalogue/*` call is
 * silently refreshed and retried (or routed to `/login` with the current path preserved) instead of
 * surfacing as a bare failure or a surprise logout (Decision #46) — important on a write surface where
 * a lost session mid-edit must not silently drop a mutation. A page under `/teams/:handle/catalogue`
 * scopes every catalogue call to its team ({@link catalogueApiPath}, Decision #312).
 *
 * Every write goes through {@link sendCatalogue}, so it is the one place the tab's cached catalogue
 * reads are dropped (`console-cache`): after the write settles, whatever it answered, since a write
 * that failed in transit may still have landed.
 */

/** GET a catalogue endpoint, folding the response into a soft {@link CatalogueResult}. */
export async function getCatalogue<T>(path: string): Promise<CatalogueResult<T>> {
	try {
		const res = await apiFetch(catalogueApiPath(path), { headers: { accept: "application/json" } });
		const body = await res.json().catch(() => null);
		if (body && typeof body.ok === "boolean") return body as CatalogueResult<T>;
		return { ok: false, message: "Unexpected response from the catalogue service." };
	} catch {
		return { ok: false, message: "Network error — please try again." };
	}
}

/**
 * POST JSON to a catalogue endpoint, folding the response into a soft {@link CatalogueResult}. `team`
 * overrides the page's own scope ({@link catalogueApiPath}).
 */
export function postCatalogue<T>(
	path: string,
	payload: unknown,
	team?: string | null,
): Promise<CatalogueResult<T>> {
	return sendCatalogue<T>("POST", path, payload, team);
}

/** PUT JSON to an endpoint the workspace writes (a whole preset), folded the same way. */
export function putCatalogue<T>(path: string, payload: unknown): Promise<CatalogueResult<T>> {
	return sendCatalogue<T>("PUT", path, payload);
}

/** DELETE a catalogue resource (no body), folded the same way. */
export function deleteCatalogue<T>(path: string): Promise<CatalogueResult<T>> {
	return sendCatalogue<T>("DELETE", path, undefined);
}

/** Send one catalogue write, folded the same way; the tab's cached catalogue reads go with it. */
async function sendCatalogue<T>(
	method: "POST" | "PUT" | "DELETE",
	path: string,
	payload: unknown,
	team?: string | null,
): Promise<CatalogueResult<T>> {
	try {
		const res = await apiFetch(catalogueApiPath(path, team), {
			method,
			headers: payload === undefined
				? { accept: "application/json" }
				: { "content-type": "application/json", accept: "application/json" },
			body: payload === undefined ? undefined : JSON.stringify(payload),
		});
		const body = await res.json().catch(() => null);
		if (body && typeof body.ok === "boolean") return body as CatalogueResult<T>;
		return { ok: false, message: "Unexpected response from the catalogue service." };
	} catch {
		return { ok: false, message: "Network error — please try again." };
	} finally {
		invalidateCatalogueCache();
	}
}
