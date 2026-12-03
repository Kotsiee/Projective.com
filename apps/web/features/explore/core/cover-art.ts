/**
 * Explore — the deterministic cover art a profile card paints when it has no cover photo, or its photo
 * fails to load (Decision #669).
 *
 * A broken-image glyph on a grey slab says "something is wrong with this seller". A profile without a
 * showcase or banner is not broken, it is new — so the frame gets a quiet, owned-looking field instead:
 * the gateway's khatam lattice over a tonal wash of the card's accent. Each knob below is derived from
 * the profile's handle by a stable hash, so the same seller always gets the same cover (server, client
 * and every visit agree; no RNG, resume-safe) while a rail of new sellers does not repeat in step.
 *
 * Pure: numbers only. Colour stays in the sheet (the card's `--ex-accent` token), so this file never
 * names a colour.
 */

// #region [Types]
/** The knobs of one profile's fallback cover. */
export interface CoverArt {
	/** The tonal wash's direction, in degrees (a multiple of 15). */
	angle: number;
	/** How much of the card's accent the wash carries at its strong end, in percent (14–26). */
	mix: number;
	/** The lattice tile's scale against the hero's 128px tile (0.55–1.0). */
	scale: number;
	/** The lattice's rotation in degrees (0–42, the lattice repeats every 45°). */
	rotate: number;
	/** The lattice's offset in px inside one tile (0–127), so neighbours do not repeat in step. */
	x: number;
	y: number;
}
// #endregion

// #region [Hash]
/** FNV-1a, 32-bit — small, stable and well spread for short strings like handles. */
function fnv1a(seed: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < seed.length; i++) {
		hash ^= seed.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash >>> 0;
}

/** A second, independent stream from the same seed: one hash per knob, so the knobs do not correlate. */
function pick(seed: string, salt: string, buckets: number): number {
	return fnv1a(`${salt}:${seed}`) % buckets;
}
// #endregion

/**
 * The cover art for one profile, from its handle (or id when it has none).
 *
 * The seed is normalised (trimmed, lower-cased, a leading `@` dropped), so `@Maya` and `maya` are the
 * same seller and the same cover.
 */
export function coverArt(seed: string): CoverArt {
	const key = seed.trim().toLowerCase().replace(/^@/, "");
	return {
		angle: pick(key, "angle", 24) * 15,
		mix: 14 + pick(key, "mix", 13),
		scale: 0.55 + pick(key, "scale", 10) * 0.05,
		rotate: pick(key, "rotate", 15) * 3,
		x: pick(key, "x", 128),
		y: pick(key, "y", 128),
	};
}

/** A document-id-safe token from any id: the fallback cover names its SVG `<pattern>` with it. */
export function coverPatternId(id: string): string {
	return `ex-cover-${id.replace(/[^A-Za-z0-9_-]/g, "-")}`;
}
