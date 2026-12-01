import { serverEnv } from "./env.ts";
import { assertDatabaseAllowed } from "./supabase.ts";
import { encodeObjectPath } from "./storage-url.ts";

/**
 * storage-stream.ts — the service-role byte transport behind the media proxy.
 *
 * `storage-js` cannot forward `Range` or the conditional headers and drops the upstream status, so a
 * seekable stream needs the storage REST endpoint directly. The request goes to the INTERNAL origin
 * (`SUPABASE_URL`) as the service role and never reaches the browser; the caller builds its own response
 * from an allowlist of what comes back.
 *
 * Authorisation is NOT this module's job — the same trust note as `storage-signed.ts`: it is reached only
 * after the fat service has decided the caller may read the row. Never call it with a client-supplied path.
 */

/** What a proxied read forwards to storage. */
export interface StoredObjectRequest {
	method: "GET" | "HEAD";
	range?: string | null;
	ifRange?: string | null;
	ifNoneMatch?: string | null;
	ifModifiedSince?: string | null;
	/** Aborts the upstream read when the browser goes away (a seek, a closed tab). */
	signal?: AbortSignal;
}

/**
 * Fetch one stored object as the service role, forwarding the range and conditional headers.
 *
 * Answers storage's raw response, whatever its status; throws when the project is not configured or the
 * request cannot be made, and `MocksForcedError` under `USE_MOCKS` (it bypasses the client factories, so
 * it refuses for them). The caller owns the body and must cancel any it does not forward.
 */
export async function fetchStoredObject(
	bucket: string,
	path: string,
	request: StoredObjectRequest,
): Promise<Response> {
	assertDatabaseAllowed("fetchStoredObject");
	const env = serverEnv();
	const base = env.supabaseUrl?.replace(/\/+$/, "");
	const key = env.supabaseServiceRoleKey;
	if (!base || !key) throw new Error("Supabase storage is not configured.");
	const encoded = encodeObjectPath(path);
	if (!encoded) throw new Error("A stored object needs a path.");

	const headers = new Headers({ authorization: `Bearer ${key}`, apikey: key });
	if (request.range) headers.set("range", request.range);
	if (request.ifRange) headers.set("if-range", request.ifRange);
	if (request.ifNoneMatch) headers.set("if-none-match", request.ifNoneMatch);
	if (request.ifModifiedSince) headers.set("if-modified-since", request.ifModifiedSince);

	return await fetch(
		`${base}/storage/v1/object/authenticated/${encodeURIComponent(bucket)}/${encoded}`,
		{
			method: request.method,
			headers,
			signal: request.signal,
			redirect: "manual",
		},
	);
}

// #region Large objects (MARKETPLACE SC9 phase 2, Decision #659)

/**
 * A stored object's size in bytes, from a `HEAD`; `null` when it does not exist or storage refuses.
 * Read before an object is downloaded, so nothing larger than its caller expects is ever buffered.
 */
export async function storedObjectSize(bucket: string, path: string): Promise<number | null> {
	const response = await fetchStoredObject(bucket, path, { method: "HEAD" });
	await response.body?.cancel();
	if (response.status !== 200) return null;
	const length = Number(response.headers.get("content-length"));
	return Number.isSafeInteger(length) && length >= 0 ? length : null;
}

/** Bytes `[start, end)` of a stored object; throws when storage does not answer them. */
export async function readStoredRange(
	bucket: string,
	path: string,
	start: number,
	end: number,
): Promise<Uint8Array> {
	if (end <= start) return new Uint8Array(0);
	const response = await fetchStoredObject(bucket, path, {
		method: "GET",
		range: `bytes=${start}-${end - 1}`,
	});
	if ((response.status !== 206 && response.status !== 200) || !response.body) {
		await response.body?.cancel();
		throw new Error(`storage answered ${response.status} for a ranged read`);
	}
	const bytes = new Uint8Array(await response.arrayBuffer());
	// A 200 is the whole object: a storage that ignores Range still answers the right bytes.
	return response.status === 200 ? bytes.slice(start, end) : bytes;
}

/** A stored object from its first byte; throws when storage does not answer it. */
export async function streamStoredObject(
	bucket: string,
	path: string,
	signal?: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
	const response = await fetchStoredObject(bucket, path, { method: "GET", signal });
	if (response.status !== 200 || !response.body) {
		await response.body?.cancel();
		throw new Error(`storage answered ${response.status} for a streamed read`);
	}
	return response.body;
}

// #endregion
