import { createHmac, timingSafeEqual } from "node:crypto";
import {
	type AvatarSources,
	resolveAvatarUrl,
	type SignInPictureParams,
	SignInPictureParamsSchema,
} from "@projective/types/user";
import { serviceRoleKeyEnv } from "../../core/env.ts";

/**
 * sign-in-picture-href — the platform's own address for a person's Google picture.
 *
 * Google limits how often one browser may ask `lh3.googleusercontent.com` for faces and answers `429`
 * past it, so a hotlinked picture fails on a page that would otherwise show it. It also tells Google
 * the address of everybody who looks at a profile. So a person's picture is drawn from
 * `/api/media/sign-in-picture`, which reads the server's copy (`sign-in-picture.ts`).
 *
 * The address carries a signature, because the picture's name comes from metadata its owner can write
 * and the route is public: without one, anyone could have the server ask Google for any number of
 * pictures and use up the allowance everyone's pictures depend on. The signature is deterministic, so
 * one picture has one address and a browser keeps it.
 */

// #region Address
/** The route that serves the copies. */
export const SIGN_IN_PICTURE_PATH = "/api/media/sign-in-picture";

/** An account picture on Google's photo hosts, with or without its trailing size (`=s96-c`). */
const ACCOUNT_PICTURE = /^https:\/\/(lh\d{1,2})\.googleusercontent\.com(\/[^=?#]+)(?:=[\w-]*)?$/;

const KEY_LABEL = "projective:sign-in-picture:v1";
const MAC_BYTES = 16;

let derived: { root: string; key: Buffer } | undefined;

/** The signature over a picture's name, or `null` on a server with no root secret. */
function macOf(picture: string): Buffer | null {
	const root = serviceRoleKeyEnv();
	if (!root) return null;
	if (derived?.root !== root) {
		derived = { root, key: createHmac("sha256", root).update(KEY_LABEL).digest() };
	}
	return createHmac("sha256", derived.key).update(picture).digest().subarray(0, MAC_BYTES);
}

/**
 * The address a browser is given for the provider picture at `url`. A Google account picture gets the
 * platform's own. Anything else (the mock corpus, a server with no root secret to sign with) keeps
 * `url`, which the caller has already put through the provider allowlist.
 */
export function signInPictureHref(url: string): string {
	const [, host, path] = ACCOUNT_PICTURE.exec(url) ?? [];
	const mac = host ? macOf(`${host}${path}`) : null;
	if (!mac) return url;
	const query = SignInPictureParamsSchema.safeParse({
		p: `${host}${path}`,
		s: mac.toString("base64url"),
	});
	return query.success ? `${SIGN_IN_PICTURE_PATH}?p=${query.data.p}&s=${query.data.s}` : url;
}

/** Whether this server signed `params`, compared in constant time. */
export function isSignedPicture(params: SignInPictureParams): boolean {
	const expected = macOf(params.p);
	const given = Buffer.from(params.s, "base64url");
	return !!expected && given.length === expected.length && timingSafeEqual(given, expected);
}
// #endregion

// #region The avatar rule, as the backend applies it
/**
 * A person's picture as every backend projection sends it: the one avatar rule
 * ({@link resolveAvatarUrl}), with a Google picture at the platform's own address. Services call this,
 * never `resolveAvatarUrl` itself, which would send the provider's URL to the browser.
 */
export function personAvatarUrl(sources: AvatarSources, maxLength?: number): string | null {
	return resolveAvatarUrl(sources, maxLength, signInPictureHref);
}
// #endregion
