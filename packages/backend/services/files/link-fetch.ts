import { Resolver } from "node:dns/promises";
import { isIP } from "node:net";
import {
	checkServerIdentity,
	connect as tlsConnect,
	type ConnectionOptions,
	type TLSSocket,
} from "node:tls";
import { isFetchableUrl, isForbiddenAddress, isIpLiteral } from "./link-guards.ts";

/**
 * link-fetch — the SSRF-hardened GET behind link scanning. A URL a stranger chose is fetched by the
 * SERVER, so every rule in `link-scan.ts`'s module note is applied here, on every hop:
 *
 * - `https:` on the standard port only, no credentials, no local-only names (`isFetchableUrl`);
 * - DNS is resolved FIRST and the hop is refused if ANY answer is a forbidden address — a name that
 *   resolves to one public and one private address is a rebinding attempt;
 * - the connection is made to the ADDRESS THAT WAS CHECKED. `fetch()` would resolve the name a second
 *   time, so this opens TCP to the pinned IP and speaks TLS over it verified against the original
 *   hostname ({@link pinnedTlsOptions}), then a minimal HTTP/1.1 `GET` with `Connection: close`;
 * - at most `MAX_REDIRECTS` redirects, each re-validated from scratch;
 * - one deadline for the whole operation, enforced by closing the socket;
 * - the body is capped by READING it — `Content-Length` is the origin's claim, and a chunked response
 *   has none — and no cookie, credential or Authorization header is ever sent.
 *
 * The transport is injectable so the redirect and rebinding rules are tested without a network.
 *
 * {@link pinnedRequest} is the same pinned socket for a caller that has ALREADY checked the address —
 * a custom S3 endpoint (Decision #314) — and sends exactly that caller's headers, signed ones included.
 */

// #region Limits
/** Maximum redirect hops; each is re-validated from scratch. */
export const MAX_REDIRECTS = 2;

/** Hard ceiling on one scan, in milliseconds. */
export const FETCH_TIMEOUT_MS = 5_000;

/** Maximum body bytes read from an origin. */
export const MAX_RESPONSE_BYTES = 512 * 1024;

const MAX_HEAD_BYTES = 32 * 1024;
const USER_AGENT = "ProjectiveLinkScanner/1.0 (+link previews; no tracking)";
// #endregion

// #region Shapes
/** One HTTP response as read off the wire. */
export interface RawResponse {
	status: number;
	headers: Headers;
	body: Uint8Array;
	/** The body was cut at the byte cap. */
	truncated: boolean;
}

/** A completed fetch: the final URL after redirects and its response. */
export interface FetchedPage extends RawResponse {
	url: string;
}

/**
 * Why a fetch did not complete. `refused` is a guard saying no — the link points somewhere the
 * platform will not go, which is a fact about the LINK. `unreachable` is the network failing — a fact
 * about the moment, never evidence against the link.
 */
export type FetchFailure =
	| { kind: "refused"; reason: string }
	| { kind: "unreachable"; reason: string };

export type FetchOutcome = { ok: true; page: FetchedPage } | { ok: false; failure: FetchFailure };

/** One request for {@link pinnedRequest}: no body, and the caller's own headers. */
export interface PinnedRequest {
	method: "GET" | "HEAD";
	/** An `https:` URL; its host is the `Host` header and the TLS name, its port the socket's. */
	url: URL;
	/**
	 * Sent as given after `Host`. `host`, `connection`, `content-length` and `transfer-encoding` belong
	 * to the transport and are dropped.
	 */
	headers: Headers;
}

/** The two network operations a fetch needs; the default speaks to the real network. */
export interface LinkTransport {
	resolve(hostname: string, deadline: number): Promise<string[]>;
	request(
		url: URL,
		address: string,
		deadline: number,
		maxBytes: number,
		accept: string,
	): Promise<RawResponse>;
}
// #endregion

// #region Wire format
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** The request head for one GET. */
export function requestHead(url: URL, accept: string): string {
	return [
		`GET ${url.pathname || "/"}${url.search} HTTP/1.1`,
		`Host: ${url.host}`,
		`User-Agent: ${USER_AGENT}`,
		`Accept: ${accept}`,
		"Accept-Encoding: identity",
		"Connection: close",
		"",
		"",
	].join("\r\n");
}

const TRANSPORT_HEADERS = new Set(["host", "connection", "content-length", "transfer-encoding"]);

/** The request head for one {@link PinnedRequest}. */
export function pinnedRequestHead(request: PinnedRequest): string {
	const lines = [
		`${request.method} ${request.url.pathname || "/"}${request.url.search} HTTP/1.1`,
		`Host: ${request.url.host}`,
	];
	for (const [name, value] of request.headers) {
		if (!TRANSPORT_HEADERS.has(name)) lines.push(`${name}: ${value}`);
	}
	return [...lines, "Accept-Encoding: identity", "Connection: close", "", ""].join("\r\n");
}

function indexOfSequence(bytes: Uint8Array, seq: number[], from = 0): number {
	outer: for (let i = from; i <= bytes.length - seq.length; i++) {
		for (let j = 0; j < seq.length; j++) if (bytes[i + j] !== seq[j]) continue outer;
		return i;
	}
	return -1;
}

const CRLF = [13, 10];
const CRLFCRLF = [13, 10, 13, 10];

/** Parse a status line + headers. Returns null until the head is complete. */
export function parseResponseHead(
	bytes: Uint8Array,
): { status: number; headers: Headers; bodyStart: number } | null {
	const end = indexOfSequence(bytes, CRLFCRLF);
	if (end < 0) return null;
	const lines = decoder.decode(bytes.subarray(0, end)).split("\r\n");
	const statusMatch = lines[0].match(/^HTTP\/1\.[01] (\d{3})/);
	if (!statusMatch) throw new Error("Malformed status line.");
	const headers = new Headers();
	for (const line of lines.slice(1)) {
		const colon = line.indexOf(":");
		if (colon <= 0) continue;
		try {
			headers.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
		} catch {
			continue;
		}
	}
	return { status: Number(statusMatch[1]), headers, bodyStart: end + 4 };
}

/**
 * Decode a chunked body as far as it goes. `complete` is true once the terminating zero-size chunk
 * has been seen; a body cut short simply decodes to what arrived.
 */
export function decodeChunked(
	bytes: Uint8Array,
	maxBytes: number,
): { body: Uint8Array; complete: boolean } {
	const parts: Uint8Array[] = [];
	let total = 0;
	let pos = 0;
	while (pos < bytes.length) {
		const lineEnd = indexOfSequence(bytes, CRLF, pos);
		if (lineEnd < 0) break;
		const size = parseInt(decoder.decode(bytes.subarray(pos, lineEnd)).split(";")[0].trim(), 16);
		if (!Number.isFinite(size) || size < 0) break;
		if (size === 0) return { body: concat(parts, total), complete: true };
		const start = lineEnd + 2;
		const take = Math.min(size, bytes.length - start, maxBytes - total);
		if (take > 0) {
			parts.push(bytes.subarray(start, start + take));
			total += take;
		}
		if (total >= maxBytes || start + size > bytes.length) break;
		pos = start + size + 2;
	}
	return { body: concat(parts, total), complete: false };
}

function concat(parts: Uint8Array[], total: number): Uint8Array {
	const out = new Uint8Array(total);
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}

/** Whether a response's body has fully arrived, so reading can stop before the peer closes. */
function bodyComplete(headers: Headers, body: Uint8Array): boolean {
	if ((headers.get("transfer-encoding") ?? "").toLowerCase().includes("chunked")) {
		return indexOfSequence(body, [48, 13, 10, 13, 10]) >= 0 &&
			decodeChunked(body, Number.MAX_SAFE_INTEGER).complete;
	}
	const length = Number(headers.get("content-length"));
	return Number.isFinite(length) && headers.has("content-length") && body.length >= length;
}

/** Turn the raw bytes after the head into a capped body. */
export function finishBody(
	headers: Headers,
	raw: Uint8Array,
	maxBytes: number,
): { body: Uint8Array; truncated: boolean } {
	if ((headers.get("transfer-encoding") ?? "").toLowerCase().includes("chunked")) {
		const { body, complete } = decodeChunked(raw, maxBytes);
		return { body, truncated: !complete };
	}
	const declared = Number(headers.get("content-length"));
	const limit = headers.has("content-length") && Number.isFinite(declared)
		? Math.min(declared, maxBytes)
		: maxBytes;
	return { body: raw.slice(0, limit), truncated: raw.length > maxBytes };
}
// #endregion

// #region The real network
/**
 * Opens one TLS socket: `node:tls`'s `connect` on the real network, a fake in a test that reads the
 * options and drives the socket without one.
 */
export type TlsConnect = (options: ConnectionOptions) => TLSSocket;

/**
 * The socket options of one pinned exchange. TCP goes to `address`, never to a name, so nothing
 * resolves `hostname` again after the guard checked it. TLS is verified against `hostname`: it is the
 * SNI (none when it is itself an IP literal, which SNI cannot carry), and the certificate's identity
 * is checked against it, never against the address the socket went to. An untrusted chain is refused.
 */
export function pinnedTlsOptions(
	hostname: string,
	address: string,
	port: number,
): ConnectionOptions {
	return {
		host: address,
		port,
		servername: isIP(hostname) ? undefined : hostname,
		rejectUnauthorized: true,
		checkServerIdentity: (_name, cert) => checkServerIdentity(hostname, cert),
	};
}

/** Settles once the TLS handshake completes; rejects if the socket fails or closes first. */
function secureConnected(socket: TLSSocket): Promise<void> {
	return new Promise((resolve, reject) => {
		const cleanup = () => {
			socket.off("secureConnect", done);
			socket.off("error", fail);
			socket.off("close", closedEarly);
		};
		const done = () => {
			cleanup();
			resolve();
		};
		const fail = (error: Error) => {
			cleanup();
			reject(error);
		};
		const closedEarly = () => fail(new Error("The connection closed during the TLS handshake."));
		socket.once("secureConnect", done);
		socket.once("error", fail);
		socket.once("close", closedEarly);
	});
}

function writeAll(socket: TLSSocket, bytes: Uint8Array): Promise<void> {
	return new Promise((resolve, reject) => {
		socket.write(bytes, (error) => (error ? reject(error) : resolve()));
	});
}

/**
 * Read one HTTP/1.1 response from a connection's byte stream, at most `maxBytes` of body. A response
 * `bodyless` says carries none (a `HEAD` answer) ends at its head, whatever its `Content-Length`
 * claims.
 */
async function readResponse(
	source: AsyncIterable<Uint8Array>,
	maxBytes: number,
	bodyless: (status: number) => boolean = () => false,
): Promise<RawResponse> {
	let buffer = new Uint8Array(0);
	let head: ReturnType<typeof parseResponseHead> = null;
	const slack = 64 * 1024;
	for await (const chunk of source) {
		const next = new Uint8Array(buffer.length + chunk.length);
		next.set(buffer);
		next.set(chunk, buffer.length);
		buffer = next;
		if (!head) {
			head = parseResponseHead(buffer);
			if (!head && buffer.length > MAX_HEAD_BYTES) throw new Error("Response headers too large.");
			if (!head) continue;
		}
		if (bodyless(head.status)) break;
		const body = buffer.subarray(head.bodyStart);
		if (body.length >= maxBytes + slack || bodyComplete(head.headers, body)) break;
	}
	if (!head) head = parseResponseHead(buffer);
	if (!head) throw new Error("The connection closed before a response arrived.");
	if (bodyless(head.status)) {
		return {
			status: head.status,
			headers: head.headers,
			body: new Uint8Array(0),
			truncated: false,
		};
	}
	const { body, truncated } = finishBody(head.headers, buffer.subarray(head.bodyStart), maxBytes);
	return { status: head.status, headers: head.headers, body, truncated };
}

/** Socket errors reach the caller through the handshake, the write and the read. */
function ignoreSocketError(): void {}

/**
 * One request/response over TCP opened to `address` — never to a name — with TLS verified against
 * `hostname` ({@link pinnedTlsOptions}), under one deadline enforced by destroying the socket: an
 * exchange the deadline cut short throws `"timed out"`, never a partial response.
 */
async function exchange(
	hostname: string,
	address: string,
	port: number,
	head: string,
	deadline: number,
	maxBytes: number,
	bodyless?: (status: number) => boolean,
	connect: TlsConnect = tlsConnect,
): Promise<RawResponse> {
	const remaining = deadline - Date.now();
	if (remaining <= 0) throw new Error("timed out");
	let socket: TLSSocket | null = null;
	let closed = false;
	const close = () => {
		if (closed) return;
		closed = true;
		socket?.destroy();
	};
	const timer = setTimeout(close, remaining);
	try {
		socket = connect(pinnedTlsOptions(hostname, address, port));
		socket.on("error", ignoreSocketError);
		await secureConnected(socket);
		await writeAll(socket, encoder.encode(head));
		const response = await readResponse(socket, maxBytes, bodyless);
		if (closed) throw new Error("timed out");
		return response;
	} catch (error) {
		if (closed) throw new Error("timed out");
		throw error;
	} finally {
		clearTimeout(timer);
		close();
	}
}

/** The part of `node:dns`'s `Resolver` a lookup uses. */
export interface DnsResolver {
	resolve4(hostname: string): Promise<string[]>;
	resolve6(hostname: string): Promise<string[]>;
	cancel(): void;
	getServers(): string[];
}

/** How {@link resolveAddresses} asks DNS. */
export interface LookupOptions {
	/** A lookup still running after this many ms is cancelled and adds nothing. */
	timeoutMs?: number;
	/**
	 * As {@link timeoutMs}, but for each distinct DNS server the resolver asks: the bound the system
	 * resolver puts on a name no server answers. Ignored when `timeoutMs` is set.
	 */
	timeoutPerServerMs?: number;
	/** How many times each server is asked a name it does not answer (`node:dns` `tries`). */
	tries?: number;
	/** Makes the resolver, given its `tries`: `node:dns`'s own, asking the system's servers, by default. */
	resolver?: (options: { tries?: number }) => DnsResolver;
}

function systemResolver(options: { tries?: number }): DnsResolver {
	return new Resolver(options);
}

/**
 * Every A and AAAA answer for `hostname`, asked of DNS by `node:dns`'s resolver (not the system's
 * `getaddrinfo`). A family that fails or has no records adds nothing, and so does one still running
 * when its timeout ({@link LookupOptions}) cancels it.
 */
export async function resolveAddresses(
	hostname: string,
	options: LookupOptions = {},
): Promise<string[]> {
	const resolver = (options.resolver ?? systemResolver)(
		options.tries === undefined ? {} : { tries: options.tries },
	);
	const timeoutMs = options.timeoutMs ??
		(options.timeoutPerServerMs === undefined
			? undefined
			: options.timeoutPerServerMs * Math.max(1, new Set(resolver.getServers()).size));
	const timer = timeoutMs === undefined
		? undefined
		: setTimeout(() => resolver.cancel(), timeoutMs);
	try {
		const [a, aaaa] = await Promise.allSettled([
			resolver.resolve4(hostname),
			resolver.resolve6(hostname),
		]);
		return [
			...(a.status === "fulfilled" ? a.value : []),
			...(aaaa.status === "fulfilled" ? aaaa.value : []),
		];
	} finally {
		clearTimeout(timer);
	}
}

/**
 * The link fetcher asks each DNS server once: a name no server answers fails after one try at each,
 * well inside the deadline, which leaves a scan time for its icon fallback.
 */
const LINK_LOOKUP_TRIES = 1;

/** The default transport: real DNS, real sockets. */
export const networkTransport: LinkTransport = {
	resolve(hostname, deadline) {
		return resolveAddresses(hostname, {
			timeoutMs: Math.max(1, deadline - Date.now()),
			tries: LINK_LOOKUP_TRIES,
		});
	},
	request(url, address, deadline, maxBytes, accept) {
		return exchange(url.hostname, address, 443, requestHead(url, accept), deadline, maxBytes);
	},
};

/**
 * Send one request to an address the CALLER has already resolved and checked, over TLS verified
 * against the URL's own hostname — the rebinding-proof half of {@link guardedFetch}, without its URL
 * rules or redirects (a redirect is returned, never followed). Throws on any network failure,
 * `"timed out"` once `deadline` passes. `connect` opens the socket; leave it out outside a test.
 */
export function pinnedRequest(
	request: PinnedRequest,
	address: string,
	deadline: number,
	maxBytes: number,
	connect: TlsConnect = tlsConnect,
): Promise<RawResponse> {
	if (request.url.protocol !== "https:") {
		return Promise.reject(new Error("A pinned request is https only."));
	}
	const hostname = request.url.hostname.replace(/^\[|\]$/g, "");
	const port = request.url.port ? Number(request.url.port) : 443;
	return exchange(
		hostname,
		address,
		port,
		pinnedRequestHead(request),
		deadline,
		maxBytes,
		(status) => request.method === "HEAD" || status === 204 || status === 304,
		connect,
	);
}

/** The `Accept` a page fetch sends. */
export const PAGE_ACCEPT = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1";
// #endregion

// #region Fetch
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** Options for one guarded fetch. */
export interface GuardedFetchOptions {
	maxBytes?: number;
	/** Absolute deadline (epoch ms); defaults to now + {@link FETCH_TIMEOUT_MS}. */
	deadline?: number;
	/** The `Accept` header (an icon fetch asks for images). */
	accept?: string;
	transport?: LinkTransport;
}

/** GET a URL under every guard above. Never throws: every failure is a {@link FetchFailure}. */
export async function guardedFetch(
	raw: string,
	options: GuardedFetchOptions = {},
): Promise<FetchOutcome> {
	const transport = options.transport ?? networkTransport;
	const deadline = options.deadline ?? Date.now() + FETCH_TIMEOUT_MS;
	const maxBytes = options.maxBytes ?? MAX_RESPONSE_BYTES;
	let current = raw;

	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		if (!isFetchableUrl(current)) {
			return {
				ok: false,
				failure: {
					kind: "refused",
					reason: hop === 0
						? "Only secure (https) links to public sites are checked."
						: "The link redirects somewhere the platform will not follow.",
				},
			};
		}
		const url = new URL(current);
		const host = url.hostname.replace(/^\[|\]$/g, "");

		let addresses: string[];
		try {
			addresses = isIpLiteral(host) ? [host] : await transport.resolve(host, deadline);
		} catch {
			return {
				ok: false,
				failure: { kind: "unreachable", reason: "The site could not be found." },
			};
		}
		if (addresses.length === 0) {
			return {
				ok: false,
				failure: { kind: "unreachable", reason: "The site could not be found." },
			};
		}
		if (addresses.some(isForbiddenAddress)) {
			return {
				ok: false,
				failure: { kind: "refused", reason: "The link resolves into a private network." },
			};
		}

		let response: RawResponse;
		try {
			response = await transport.request(
				url,
				addresses[0],
				deadline,
				maxBytes,
				options.accept ?? PAGE_ACCEPT,
			);
		} catch (error) {
			const reason = error instanceof Error && error.message === "timed out"
				? "The site took too long to answer."
				: "The site could not be reached.";
			return { ok: false, failure: { kind: "unreachable", reason } };
		}

		const location = response.headers.get("location");
		if (REDIRECTS.has(response.status) && location) {
			try {
				current = new URL(location, url).href;
			} catch {
				return {
					ok: false,
					failure: { kind: "unreachable", reason: "The site redirected nowhere." },
				};
			}
			continue;
		}
		return { ok: true, page: { ...response, url: url.href } };
	}
	return { ok: false, failure: { kind: "refused", reason: "The link redirects too many times." } };
}
// #endregion
