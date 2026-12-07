import type { MessagingResult } from "../types/results.ts";
import { apiFetch } from "@web/utils/api-client.ts";
import { BACKGROUND_HEADER } from "@web/utils/offline.ts";
import { invalidateMessagesCache } from "./messages-cache.ts";

/**
 * Messaging transport primitives — the `fetch` helpers the thin {@link MessagingService} composes over.
 * Reads are GETs; mutations (create conversation, save settings) are JSON POSTs. Any network/parse
 * failure degrades to a soft `{ ok: false, message }` rather than throwing, so islands stay dumb
 * (mirrors `projects/core/api.ts`).
 *
 * Requests go through {@link apiFetch}, so an expired access token on a live `/api/messaging/*` read is
 * silently refreshed and retried (or routed to `/login` with the current path preserved) instead of
 * surfacing as a bare failure or a surprise logout.
 *
 * The two write helpers are the slice's one invalidation point: every messaging write, settled either
 * way, drops the cached conversation lists (`messages-cache`) before its caller sees the answer — a
 * send, a folder move, a mute, a delete or a read mark changes which rows a list holds or what they
 * say, and a write whose answer was lost may still have landed.
 */

/** GET a messaging endpoint, folding the response into a soft {@link MessagingResult}. */
export async function getMessaging<T>(path: string): Promise<MessagingResult<T>> {
	try {
		const res = await apiFetch(path, { headers: { accept: "application/json" } });
		const body = await res.json().catch(() => null);
		if (body && typeof body.ok === "boolean") return body as MessagingResult<T>;
		return { ok: false, message: "Unexpected response from the messaging service." };
	} catch {
		return { ok: false, message: "Network error — please try again." };
	}
}

/** POST JSON to a messaging endpoint, folding the response into a soft {@link MessagingResult}. */
export async function postMessaging<T>(
	path: string,
	payload: unknown,
): Promise<MessagingResult<T>> {
	try {
		const res = await apiFetch(path, {
			method: "POST",
			headers: { "content-type": "application/json", accept: "application/json" },
			body: JSON.stringify(payload),
		});
		const body = await res.json().catch(() => null);
		if (body && typeof body.ok === "boolean") return body as MessagingResult<T>;
		return { ok: false, message: "Unexpected response from the messaging service." };
	} catch {
		return { ok: false, message: "Network error — please try again." };
	} finally {
		invalidateMessagesCache();
	}
}

/**
 * What one conditional, background GET came to: a new body (with its `ETag`), the same as before
 * (`304`), a refusal or a network failure (`status` 0), or an abort. `retryAfterMs` is the server's
 * `Retry-After`, when it sent one.
 */
export type PollAnswer<T> =
	| { kind: "changed"; data: T; etag: string | null; retryAfterMs: number | null }
	| { kind: "unchanged"; etag: string | null; retryAfterMs: number | null }
	| { kind: "failed"; status: number; retryAfterMs: number | null }
	| { kind: "aborted" };

/** A `Retry-After` header (delay-seconds or an HTTP date) in milliseconds; null when absent. */
export function retryAfterMs(header: string | null, now: number = Date.now()): number | null {
	if (!header) return null;
	const seconds = Number(header.trim());
	if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
	const at = Date.parse(header);
	return Number.isNaN(at) ? null : Math.max(0, at - now);
}

/**
 * GET a messaging endpoint as background work the page polls (never a navigation to `/login` over a
 * 401, Decision #374), conditionally on `etag` when it is given. A `304` is `unchanged`; anything a
 * `200` body does not carry as `{ ok: true, data }` is `failed`. Never throws.
 */
export async function pollMessaging<T>(
	path: string,
	etag: string | null,
	signal?: AbortSignal,
): Promise<PollAnswer<T>> {
	try {
		const headers: Record<string, string> = {
			accept: "application/json",
			[BACKGROUND_HEADER]: "1",
		};
		if (etag) headers["If-None-Match"] = etag;
		const res = await apiFetch(path, { headers, signal, cache: "no-store" });
		const retry = retryAfterMs(res.headers.get("Retry-After"));
		const tag = res.headers.get("ETag");
		if (res.status === 304) return { kind: "unchanged", etag: tag ?? etag, retryAfterMs: retry };
		const body = await res.json().catch(() => null);
		if (res.ok && body?.ok === true && body.data !== undefined) {
			return { kind: "changed", data: body.data as T, etag: tag, retryAfterMs: retry };
		}
		return { kind: "failed", status: res.status, retryAfterMs: retry };
	} catch {
		return signal?.aborted
			? { kind: "aborted" }
			: { kind: "failed", status: 0, retryAfterMs: null };
	}
}

/**
 * POST a bodiless write the page makes on the person's behalf rather than at their click: the read
 * mark. It is background work, so it is sent `keepalive` (it survives the person leaving the page
 * mid-flight) with the background marker (an expired session never sends them to `/login`, Decision
 * #374, and an offline refusal raises no notice). No body and no `Content-Type`, which is what the
 * `/api` origin guard expects of a bodiless write. Resolves to whether the server accepted it.
 */
export async function signalMessaging(path: string): Promise<MessagingResult<null>> {
	try {
		const res = await apiFetch(path, {
			method: "POST",
			headers: { accept: "application/json", [BACKGROUND_HEADER]: "1" },
			keepalive: true,
		});
		if (res.ok) return { ok: true, data: null };
		const body = await res.json().catch(() => null);
		return {
			ok: false,
			message: typeof body?.message === "string"
				? body.message
				: "The messaging service refused it.",
		};
	} catch {
		return { ok: false, message: "Network error — please try again." };
	} finally {
		invalidateMessagesCache();
	}
}
