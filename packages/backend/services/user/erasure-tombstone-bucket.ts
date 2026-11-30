import type { ErasureLogRow } from "@projective/types/org";
import {
	amzDateOf,
	encodeKeyPath,
	sha256Hex,
	signRequest,
} from "../integrations/adapters/sigv4.ts";

/**
 * erasure-tombstone-bucket — the off-database copy of the erasure tombstones (IDENTITY ERA4, Decision
 * #610 (B), #631; Decision #336, ruling I1, ⚖️ pending counsel).
 *
 * A PITR restore rolls `security.erasure_log` back with every other table, so the erasure sweep writes
 * each completed erasure's tombstone to an S3-compatible bucket outside the Supabase project as well: one
 * JSON object per tombstone holding the subject's id, the scope and the time, and nothing else. The
 * credential is meant to be put-only (no read, list or delete), so this module only ever PUTs; a repeat
 * PUT of the same tombstone writes the same object with the same bytes. The restore runbook
 * (SYSTEM_ARCHITECTURE.md § Backups, restores and the erasure replay) reads the bucket with the
 * operator's own credential when the live database is lost.
 */

// #region Config
/** The bucket's address and its put-only key pair (`ERASURE_TOMBSTONE_*`). */
export interface TombstoneBucketConfig {
	/** Path-style bucket address, `https://<endpoint>/<bucket>`. */
	bucketUrl: string;
	region: string;
	accessKeyId: string;
	secretAccessKey: string;
}

/**
 * The configuration when all three required keys are set and the address is an absolute http(s) URL;
 * `null` leaves the copy off. The committed placeholder never reads as a value.
 */
export function tombstoneBucketConfig(env: {
	erasureTombstoneBucketUrl?: string;
	erasureTombstoneRegion?: string;
	erasureTombstoneAccessKeyId?: string;
	erasureTombstoneSecretAccessKey?: string;
}): TombstoneBucketConfig | null {
	const set = (v: string | undefined) => {
		const t = v?.trim();
		return t && t !== "XXXX-XXXX" ? t : null;
	};
	const url = set(env.erasureTombstoneBucketUrl);
	const id = set(env.erasureTombstoneAccessKeyId);
	const secret = set(env.erasureTombstoneSecretAccessKey);
	if (!url || !id || !secret || !URL.canParse(url)) return null;
	if (!["https:", "http:"].includes(new URL(url).protocol)) return null;
	return {
		bucketUrl: url.replace(/\/+$/, ""),
		region: env.erasureTombstoneRegion?.trim() || "auto",
		accessKeyId: id,
		secretAccessKey: secret,
	};
}
// #endregion

// #region Object
/** The object key of one tombstone: one object per (subject, scope, time), so a re-send overwrites itself. */
export function tombstoneKey(t: ErasureLogRow): string {
	return `tombstones/${t.subject_id}/${t.scope}/${t.erased_at}.json`;
}

/** The object's body: the tombstone and nothing else. */
export function tombstoneBody(t: ErasureLogRow): string {
	return JSON.stringify({ subject_id: t.subject_id, scope: t.scope, erased_at: t.erased_at });
}
// #endregion

// #region Put
/**
 * A PUT of one tombstone, SigV4-signed. Answers whether the bucket accepted it (any 2xx); a network
 * failure or any other status is `false`, so the sweep keeps the tombstone for the next run.
 */
export function tombstonePut(
	config: TombstoneBucketConfig,
	fetchImpl: typeof fetch = fetch,
	now: () => Date = () => new Date(),
): (t: ErasureLogRow) => Promise<boolean> {
	const base = new URL(config.bucketUrl);
	const prefix = base.pathname.replace(/\/+$/, "");
	return async (t) => {
		const body = tombstoneBody(t);
		const payloadHash = await sha256Hex(body);
		const canonicalPath = `${prefix}/${encodeKeyPath(tombstoneKey(t))}`;
		const signed = await signRequest(
			{
				method: "PUT",
				host: base.host,
				canonicalPath,
				query: [],
				region: config.region,
				service: "s3",
				amzDate: amzDateOf(now()),
			},
			{
				accessKeyId: config.accessKeyId,
				secretAccessKey: config.secretAccessKey,
				sessionToken: null,
			},
			payloadHash,
			{ "content-type": "application/json", "x-amz-content-sha256": payloadHash },
		);
		try {
			const res = await fetchImpl(`${base.origin}${canonicalPath}`, {
				method: "PUT",
				headers: signed.headers,
				body,
			});
			await res.body?.cancel();
			return res.ok;
		} catch (error) {
			console.error(
				"[erasure:tombstone] PUT failed",
				error instanceof Error ? error.message : error,
			);
			return false;
		}
	};
}
// #endregion
