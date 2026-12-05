import type { LightboxMedia } from "@features/view/types/lightbox-types.ts";
import { largestCandidate } from "@features/view/core/lightbox-model.ts";
import type { ProfileShowcase, ProfileShowcaseItem } from "../types/profile-types.ts";

/**
 * showcase-model — the pure, JSX-free rules of the hero showcase carousel: which slides a profile
 * shows, how they map onto the lightbox, and the one timing rule the auto-advance obeys. Everything
 * the showcase decides that is not a DOM read lives here so it can be pinned by a unit test rather
 * than watched in a browser. The carousel mechanics themselves — index stepping and wrapping, the
 * drag, the snap, the keys and the pager — are the design system's one engine
 * (`useSnapCarousel` + `CarouselPager`, `@projective/ui/display`), shared with the `/view` stage.
 */

// #region Slides
/** How long a still is shown — and how long a finished video holds its last frame — before advancing. */
export const SHOWCASE_DWELL_MS = 5000;

/**
 * The slides the hero draws, in order: the primary still, then the extras. `null` (no showcase) is a
 * real state and returns no slides; a single-slide showcase still returns one, and the carousel
 * then draws no rail, because a rail for one slide is a control that does nothing (§3 gate 11).
 */
export function slidesOf(showcase: ProfileShowcase | null): ProfileShowcaseItem[] {
	if (!showcase) return [];
	return [showcase.primary, ...showcase.extras];
}

/**
 * The owner's in-place edit applied over the server's showcase: a chosen image REPLACES the primary
 * still (the thumbnail every card leads with), keeping the extras. With no showcase at all, the
 * chosen image becomes a one-slide showcase. `null` (no edit) returns the base untouched.
 */
export function withPrimaryImage(
	base: ProfileShowcase | null,
	edited: string | null,
	alt: string,
): ProfileShowcase | null {
	if (!edited) return base;
	const primary: ProfileShowcase["primary"] = {
		kind: "image",
		src: edited,
		alt: base?.primary.alt ?? alt,
	};
	return { primary, extras: base?.extras ?? [] };
}

/**
 * The slides as the shared lightbox's gallery, index for index, so a still opened from slide `i`
 * opens on item `i`. A still draws its widest rendition with the slide's own picture as the tray's
 * thumbnail; a video carries its poster.
 */
export function showcaseGallery(slides: readonly ProfileShowcaseItem[]): LightboxMedia[] {
	return slides.map((item) => ({
		kind: item.kind,
		src: (item.kind === "image" ? largestCandidate(item.srcset) : null) ?? item.src,
		thumb: item.kind === "image" ? item.src : undefined,
		poster: item.poster,
		alt: item.alt,
	}));
}
// #endregion

// #region Playback timing
/** The auto-advance decision for the active slide. */
export type AdvancePlan =
	/** Arm a timer; advance when it fires. */
	| { kind: "dwell"; ms: number }
	/** Nothing to arm — the slide is a video still playing (it advances when it ends). */
	| { kind: "await-video" }
	/** Nothing to arm at all. */
	| { kind: "none" };

/**
 * What the carousel should do about advancing FROM the active slide.
 *
 *  - Under either reduced-motion channel nothing auto-advances: the reader asked for no motion.
 *  - While the viewer hovers or focuses the carousel it holds: a slide being read is not taken away.
 *  - With one slide there is nothing to advance to.
 *  - A still dwells, then advances.
 *  - A video plays through (no timer while it plays), then holds its LAST frame for the same dwell —
 *    long enough to press Replay — and advances only then.
 */
export function advancePlan(input: {
	slide: ProfileShowcaseItem | undefined;
	count: number;
	paused: boolean;
	reduced: boolean;
	videoEnded: boolean;
}): AdvancePlan {
	const { slide, count, paused, reduced, videoEnded } = input;
	if (!slide || count <= 1 || reduced || paused) return { kind: "none" };
	if (slide.kind === "video" && !videoEnded) return { kind: "await-video" };
	return { kind: "dwell", ms: SHOWCASE_DWELL_MS };
}
// #endregion
