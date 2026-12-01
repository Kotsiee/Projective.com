import { getServiceClient } from "./supabase.ts";
import { storagePublicBase } from "./storage-url.ts";
import { serverEnv } from "./env.ts";

/**
 * storage-signed.ts — the service-role door onto Supabase Storage, for the media pipeline.
 *
 * `storage-url.ts` builds the stable, unauthenticated URL of an object in a PUBLIC bucket. This is
 * everything else the pipeline needs, and all of it runs as the service role, server-side only:
 *
 *  - a SIGNED UPLOAD URL — a short-lived, single-object capability the browser PUTs its bytes to, so
 *    a 50 MB file never streams through an application request worker;
 *  - download / upload / remove, for the quarantine → scan → promote step;
 *  - copy, for a pasted file: `files.items` allows one row per stored object, so a copy is new bytes.
 *
 * Authorisation is NOT this module's job — it trusts its caller. Every function here is reached only
 * after the fat service has checked, under the caller's own JWT, that the row it is about to act on
 * is theirs (the `files.items` insert/read under RLS). Keep it that way: never call these with a
 * path a client supplied.
 *
 * It mints no signed READ URL: every private read streams through the app, the media proxy or
 * `/api/downloads/*` (`ASSET_DELIVERY_ARCHITECTURE.md` §5.3; ruling A2, Decision #499, keeps uploads).
 */

// #region URL origin

/**
 * A signed URL minted by the server names the server's own Supabase origin (`SUPABASE_URL`), which
 * is not always the one the BROWSER reaches (`SUPABASE_PUBLIC_URL` — a container network name vs
 * `localhost`, an internal host vs the public one). Rewrite the origin to the public base so the URL
 * the browser receives is one it can use.
 */
function publicise(url: string): string {
	const pub = storagePublicBase();
	const internal = serverEnv().supabaseUrl?.replace(/\/+$/, "");
	if (!pub || !internal || pub === internal) return url;
	return url.startsWith(internal) ? pub + url.slice(internal.length) : url;
}

// #endregion

// #region Signed URLs

/** A single-object upload capability. */
export interface SignedUpload {
	/** The URL the browser PUTs the bytes to (already carries its token). */
	url: string;
	/** The same capability as a bare token, for a resumable upload's `x-signature` header. */
	token: string;
	/** ISO instant the capability stops being accepted (Supabase signs upload URLs for two hours). */
	expiresAt: string;
}

/** Mint a signed upload URL for exactly `path` in `bucket`; `null` when storage refuses. */
export async function signedUploadUrl(bucket: string, path: string): Promise<SignedUpload | null> {
	const { data, error } = await getServiceClient().storage.from(bucket).createSignedUploadUrl(path);
	if (error || !data?.signedUrl) return null;
	return {
		url: publicise(data.signedUrl),
		token: data.token,
		expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
	};
}

/**
 * Storage's signed resumable (TUS) endpoint, as the browser reaches it. A resumable upload created
 * here with `x-signature: <token>` writes exactly the object the token was minted for, with no user
 * JWT (ASSET §8.4, Decision #659): the plain `/upload/resumable` endpoint would need one.
 */
export function resumableUploadEndpoint(): string | null {
	const internal = serverEnv().supabaseUrl?.replace(/\/+$/, "");
	return internal ? publicise(`${internal}/storage/v1/upload/resumable/sign`) : null;
}

// #endregion

// #region Object I/O

/** An object's bytes, or `null` when it does not exist (or storage refuses). */
export async function downloadObject(bucket: string, path: string): Promise<Uint8Array | null> {
	const { data, error } = await getServiceClient().storage.from(bucket).download(path);
	if (error || !data) return null;
	return new Uint8Array(await data.arrayBuffer());
}

/**
 * Write an object. `upsert` defaults to FALSE: every path the pipeline writes contains a fresh asset
 * id, so an existing object at that path means something already went wrong, and overwriting it
 * would hide that. Public renditions are immutable (their path changes whenever their bytes do), so
 * they are served with a year-long cache.
 */
export async function uploadObject(
	bucket: string,
	path: string,
	bytes: Uint8Array,
	contentType: string,
	options: { upsert?: boolean; immutable?: boolean } = {},
): Promise<boolean> {
	const { error } = await getServiceClient().storage.from(bucket).upload(path, bytes, {
		contentType,
		upsert: options.upsert ?? false,
		cacheControl: options.immutable ? "31536000" : "3600",
	});
	return !error;
}

/** Copy an object. Never overwrites: a copy's path carries a fresh asset id, as an upload's does. */
export async function copyObject(
	fromBucket: string,
	fromPath: string,
	toBucket: string,
	toPath: string,
): Promise<boolean> {
	const { error } = await getServiceClient().storage.from(fromBucket)
		.copy(fromPath, toPath, { destinationBucket: toBucket });
	return !error;
}

/**
 * Remove objects, and answer whether Storage accepted the removal. An object that is already gone is
 * not an error. Best-effort callers ignore the answer; the purge (PROJECTS FL1) hands back what failed.
 */
export async function removeObjects(bucket: string, paths: readonly string[]): Promise<boolean> {
	if (paths.length === 0) return true;
	try {
		const { error } = await getServiceClient().storage.from(bucket).remove([...paths]);
		return !error;
	} catch {
		return false;
	}
}

// #endregion
