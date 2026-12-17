/**
 * The size limit on an `/api` request body (Decision #771): one place reads every body, counting as it
 * goes, before the route's handler runs. `handlerLayer` (`api-context.ts`) calls it for every route, so
 * a new route is covered with nothing to register.
 *
 * A route that needs a different limit exports it beside its handler:
 *
 * ```ts
 * // 50 stages, each with its full text.
 * export const bodyLimit = 4 * 1024 * 1024;
 * ```
 *
 * **Why the body is read before the handler, not while the handler reads it.** Most handlers read an
 * unreadable body as `null` or `{}` and carry on, and for some that is a request: an empty `DELETE
 * /api/projects/:id` archives the project. A limit that failed the handler's own read would let those
 * act on a body nobody sent. Here the handler runs only on a body that arrived whole.
 */

// #region Limit

/**
 * The most an `/api` request body may hold, in bytes, unless its route names its own `bodyLimit`.
 *
 * Sized from the schemas: filled with plain text, every request schema but the few whose routes name
 * their own fits inside it. The largest of those is an upload's record, whose poster picture is a
 * `data:` URL of up to 400,000 characters. File bytes never pass through `/api` (they go to storage on
 * a signed URL), and a page's beacon is at most 64 KiB by the browser's own rule.
 */
export const API_BODY_LIMIT = 1024 * 1024;

/** The limit a route module names in its `bodyLimit` export, else {@link API_BODY_LIMIT}. */
export function bodyLimitOf(mod: { bodyLimit?: unknown }, file: string): number {
	const limit = mod.bodyLimit;
	if (limit === undefined) return API_BODY_LIMIT;
	if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1) {
		throw new TypeError(`${file} exports a bodyLimit that is not a whole number of bytes.`);
	}
	return limit;
}

// #endregion

// #region Refusals

/** A refusal in the shape every `/api` answer has, never stored. */
function refusal(status: number, message: string): Response {
	return Response.json({ ok: false, message }, {
		status,
		headers: { "cache-control": "no-store" },
	});
}

// #endregion

// #region Reading

/** The first allocation for a body. It grows with what arrives, never with what was declared. */
const FIRST_CHUNK = 4096;

/**
 * Read `req`'s body if it fits in `limit` bytes, and answer the request to hand the route: the same
 * one when it has no body, else one carrying the bytes read, exactly as they arrived (a webhook's
 * signature still verifies). Answers the refusal instead when it does not fit:
 * - `413` from the declared `Content-Length`, before a byte is read;
 * - `413` from the bytes counted, when the header is missing or understates the body;
 * - `400` when the body stopped arriving part-way.
 *
 * Bytes are copied into one growing buffer, so a body sent as a million one-byte chunks costs no more
 * than the same body sent whole.
 */
export async function readWithinLimit(req: Request, limit: number): Promise<Request | Response> {
	const tooLarge = () => refusal(413, "That is too large to send. Shorten it and try again.");
	if (Number(req.headers.get("content-length") ?? "") > limit) return tooLarge();
	if (req.method === "GET" || req.method === "HEAD" || req.body === null) return req;

	const reader = req.body.getReader();
	let bytes = new Uint8Array(0);
	let size = 0;
	for (;;) {
		let chunk: ReadableStreamReadResult<Uint8Array>;
		try {
			chunk = await reader.read();
		} catch {
			return refusal(400, "That did not arrive in full. Try again.");
		}
		if (chunk.done) break;
		const end = size + chunk.value.byteLength;
		// The rest is left unread and uncancelled: cancelling closes the connection under the answer, and
		// the server discards what is still on its way once the answer is sent.
		if (end > limit) return tooLarge();
		if (end > bytes.byteLength) {
			const grown = new Uint8Array(
				Math.min(limit, Math.max(end, bytes.byteLength * 2, FIRST_CHUNK)),
			);
			grown.set(bytes.subarray(0, size));
			bytes = grown;
		}
		bytes.set(chunk.value, size);
		size = end;
	}
	// Built from its parts, not from `req`: the server's request is the Node adapter's own class, which
	// the global `Request` cannot copy.
	return new Request(req.url, {
		method: req.method,
		headers: req.headers,
		body: bytes.subarray(0, size),
		signal: req.signal,
	});
}

// #endregion
