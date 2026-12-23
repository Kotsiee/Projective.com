import { SNIFF_BYTES, sniffBytes } from "@projective/types/files";
import type { SignInPictureParams } from "@projective/types/user";
import { openSharedStore } from "../../core/kv.ts";
import { SlidingWindowLimiter } from "../../core/rate-limit.ts";
import type { StoreKey } from "../../core/shared-store.ts";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { guardedFetch, type LinkTransport } from "../files/link-fetch.ts";
import { isSignedPicture } from "./sign-in-picture-href.ts";

/**
 * sign-in-picture — the server's small copy of a person's Google picture, behind
 * `/api/media/sign-in-picture`.
 *
 * One copy at {@link PICTURE_EDGE}px serves every surface. It is fresh for a day and kept for a week
 * after the last good read: past the day it is still answered at once while one background read renews
 * it, and a renewal Google refuses leaves it in place. So a `429` costs a viewer nothing once the
 * picture has been read. Copies live in the shared tier (`core/kv.ts`) and nowhere else: never in a
 * storage bucket, and each one lapses by itself.
 *
 * The server is one client to Google, so it holds back as one: after a `429` it asks for nothing until
 * the wait Google names has passed, and it never asks more than {@link UPSTREAM_RULE} allows.
 */

// #region Bounds
/** The copy's edge in pixels: a 96px disc at 2x, and twice what Google's own sign-in URL asks for. */
export const PICTURE_EDGE = 192;

/** The most bytes a copy may have. A 192px WebP is 5 to 10 KB; the shared tier holds 64 KiB, encoded. */
export const PICTURE_MAX_BYTES = 40 * 1024;

/** How long a copy is served without asking Google again. */
export const PICTURE_FRESH_MS = 24 * 60 * 60 * 1000;

/** How long a copy outlives its last good read. */
export const PICTURE_HELD_MS = 7 * PICTURE_FRESH_MS;

/** How long "Google has no such picture" is believed. */
const GONE_MS = 60 * 60 * 1000;

/** The wait after a `429` that names none, and the longest one honoured. */
const BACKOFF_MS = 60 * 1000;
const BACKOFF_MAX_MS = 15 * 60 * 1000;

/** The server's own ceiling on reads from Google. */
export const UPSTREAM_RULE = { max: 120, windowMs: 60 * 1000 } as const;

const IMAGE_MIMES: ReadonlySet<string> = new Set(["image/webp", "image/png", "image/jpeg"]);
// #endregion

// #region Shapes
/** A picture as the route answers it. */
export interface SignInPicture {
	bytes: Uint8Array<ArrayBuffer>;
	contentType: string;
}

/** What the shared tier holds: a copy, or the fact that Google has no picture there (`null`). */
interface HeldPicture {
	picture: SignInPicture | null;
	readAt: number;
}

/** What one read from Google came to. `retry` is a fact about the moment, never about the picture. */
type ReadOutcome = { kind: "answered"; picture: SignInPicture | null } | { kind: "retry" };

/** Injected by tests: the network and the clock. */
export interface SignInPictureDeps {
	transport?: LinkTransport;
	now?: () => number;
}
// #endregion

// #region Google
const upstream = new SlidingWindowLimiter(UPSTREAM_RULE);
let quietUntil = 0;

/** The wait a `429` asks for, in milliseconds. */
function backoffOf(retryAfter: string | null): number {
	const seconds = Number(retryAfter);
	return seconds > 0 ? Math.min(seconds * 1000, BACKOFF_MAX_MS) : BACKOFF_MS;
}

/** Read one picture from Google, at the copy's size and as WebP (`-rw`). */
async function readFromGoogle(picture: string, deps: SignInPictureDeps): Promise<ReadOutcome> {
	const now = (deps.now ?? Date.now)();
	if (now < quietUntil || !upstream.take("google", now).allowed) return { kind: "retry" };

	const slash = picture.indexOf("/");
	const url = `https://${picture.slice(0, slash)}.googleusercontent.com${picture.slice(slash)}` +
		`=s${PICTURE_EDGE}-c-rw`;
	const fetched = await guardedFetch(url, {
		maxBytes: PICTURE_MAX_BYTES,
		accept: "image/webp,image/png,image/jpeg",
		transport: deps.transport,
	});
	if (!fetched.ok) return { kind: "retry" };

	const { status, headers, body, truncated, url: finalUrl } = fetched.page;
	if (status === 429) {
		quietUntil = now + backoffOf(headers.get("retry-after"));
		return { kind: "retry" };
	}
	// Google answers 400 for an account picture that does not exist.
	if (status === 400 || status === 404 || status === 410) {
		return { kind: "answered", picture: null };
	}
	if (status !== 200) return { kind: "retry" };
	const mime = sniffBytes(body.subarray(0, SNIFF_BYTES))?.mime;
	const usable = !truncated && !!mime && IMAGE_MIMES.has(mime) &&
		new URL(finalUrl).hostname.endsWith(".googleusercontent.com");
	return {
		kind: "answered",
		picture: usable ? { bytes: new Uint8Array(body), contentType: mime } : null,
	};
}
// #endregion

// #region Copies
const inFlight = new Map<string, Promise<HeldPicture | null>>();

const keyOf = (picture: string): StoreKey => ["cache", "sign-in-picture", PICTURE_EDGE, picture];

/** Read `picture` afresh and keep the answer; `null` when Google gave none. One read per picture. */
function renew(picture: string, deps: SignInPictureDeps): Promise<HeldPicture | null> {
	const running = inFlight.get(picture);
	if (running) return running;
	const flight = (async () => {
		const outcome = await readFromGoogle(picture, deps);
		if (outcome.kind === "retry") return null;
		const held: HeldPicture = { picture: outcome.picture, readAt: (deps.now ?? Date.now)() };
		const store = await openSharedStore();
		void store?.set(keyOf(picture), held, held.picture ? PICTURE_HELD_MS : GONE_MS);
		return held;
	})().finally(() => inFlight.delete(picture));
	inFlight.set(picture, flight);
	return flight;
}

/**
 * The picture `params` names. `404` for an address this server did not sign and for a picture Google
 * no longer has; `503` when there is no copy yet and Google cannot be asked right now.
 */
export async function readSignInPicture(
	params: SignInPictureParams,
	deps: SignInPictureDeps = {},
): Promise<ServiceResult<SignInPicture>> {
	if (!isSignedPicture(params)) return fail(404, { message: "No such picture." });
	const store = await openSharedStore();
	let held = store ? await store.get<HeldPicture>(keyOf(params.p)) : null;
	if (!held) {
		held = await renew(params.p, deps);
	} else if (held.picture && (deps.now ?? Date.now)() - held.readAt >= PICTURE_FRESH_MS) {
		void renew(params.p, deps).catch(() => null);
	}
	if (!held) return fail(503, { message: "The picture can't be read right now." });
	return held.picture ? ok(held.picture) : fail(404, { message: "No such picture." });
}

/** Forget the backoff, the ceiling and any read in progress. Tests only. */
export function resetSignInPicturesForTesting(): void {
	quietUntil = 0;
	upstream.reset();
	inFlight.clear();
}
// #endregion
