import type { FileHoldReason } from "@projective/types/files";
import { serverEnv } from "../../core/env.ts";
import type { ImageJobResult } from "../media/image-jobs.ts";

/**
 * known-image-match — every uploaded picture, in both zones, is matched against known illegal imagery
 * before it leaves quarantine (T&S H1, Decision #731; Decision #340, ruling T5 ⚖️ pending counsel;
 * PRODUCT_SPEC §Messaging 1.C). It is platform integrity, not content moderation, so the private
 * zone's safe harbour does not exempt it.
 *
 * **Built and switched off.** `HASH_MATCH_LIVE` defaults false and stays false: counsel names the
 * provider (PhotoDNA Cloud Service or an equivalent hash list), the reporting body per jurisdiction,
 * the preservation period and who may open held material, and whether the provider becomes a
 * sub-processor, before anyone turns it on. Off, {@link knownImageMatch} answers `clear` without
 * calling a matcher, so no picture and no hash leaves the platform. The only matcher wired is
 * {@link NONE_MATCHER}, which never sends anything and never matches.
 *
 * The admission sequence (`admission.ts`) is the one call site: after the scan and the decode, before
 * the promote. A `hold` parks the upload `quarantined`, keeps its quarantine object and writes the
 * server-only `files.item_holds` row and an operators' `files.hash_match` error row
 * (`files.hold_known_image`); the uploader sees the generic refusal only. A matcher that fails, once
 * live, fails closed: the upload waits behind a 503, as the malware scan does.
 */

// #region Contract
/** What the match sees: one picture as uploaded, and its decoded still when the pipeline made one. */
export interface KnownImageCandidate {
	/** The `files.items` row; a correlation id only, never sent with a byte of the file. */
	rowId: string;
	/** The admission purpose that admitted it (`library_any`, `library_media`, `contact`, `intake`). */
	purpose: string;
	/** The picture's bytes: the upload, or a video's poster still. */
	bytes: Uint8Array;
	/** The sniffed type of {@link bytes}. */
	mime: string;
	/** The decoded still and its tiers, for a provider that takes a bounded size; `null` when none. */
	decoded: ImageJobResult | null;
}

/** A matcher's own answer about one picture. */
export type KnownImageVerdict = "clear" | "match";

/**
 * One provider behind the match. `name` is what `files.item_holds.matcher` records: lower-case
 * letters, digits and `_`, at most 40 characters.
 */
export interface KnownImageMatcher {
	readonly name: string;
	match(candidate: KnownImageCandidate): Promise<KnownImageVerdict>;
}

/** What the admission does with a picture: promote it, hold it, or wait behind a 503. */
export type KnownImageMatch =
	| { kind: "clear" }
	| { kind: "hold"; reason: FileHoldReason; matcher: string }
	| { kind: "unavailable" };

/** The uploader's sentence when a live match could not answer; finishing the upload retries it. */
export const HASH_MATCH_UNAVAILABLE =
	"We couldn't finish checking this file just now, so it hasn't been added yet. Try again in a moment.";
// #endregion

// #region Matchers
/** The matcher wired until counsel names a provider: it sends nothing and never matches. */
export const NONE_MATCHER: KnownImageMatcher = {
	name: "none",
	match: () => Promise.resolve("clear"),
};

let warnedUnprovided = false;
// #endregion

// #region The match
/** The seams: the gate and the matcher; `HASH_MATCH_LIVE` and {@link NONE_MATCHER} by default. */
export interface KnownImageMatchDeps {
	live?: boolean;
	matcher?: KnownImageMatcher;
}

/**
 * Match one picture. Off (the default), answers `clear` without calling the matcher. Live, a `match`
 * is a `hold` for `known_hash_match` naming the matcher, and a matcher that throws is `unavailable`.
 * Never logs or returns a byte, a hash or the file's name.
 */
export async function knownImageMatch(
	candidate: KnownImageCandidate,
	deps: KnownImageMatchDeps = {},
): Promise<KnownImageMatch> {
	const live = deps.live ?? serverEnv().hashMatchLive;
	if (!live) return { kind: "clear" };
	const matcher = deps.matcher ?? NONE_MATCHER;
	if (matcher === NONE_MATCHER && !warnedUnprovided) {
		warnedUnprovided = true;
		console.warn(
			"[files:hash-match] HASH_MATCH_LIVE is on but no provider is wired; nothing is matched.",
		);
	}
	try {
		const verdict = await matcher.match(candidate);
		return verdict === "match"
			? { kind: "hold", reason: "known_hash_match", matcher: matcher.name }
			: { kind: "clear" };
	} catch {
		console.error("[files:hash-match] the matcher did not answer for", candidate.rowId);
		return { kind: "unavailable" };
	}
}
// #endregion
