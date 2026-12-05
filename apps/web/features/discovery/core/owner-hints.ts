import type { DiscoveryScore } from "@projective/types/explore";

/**
 * owner-hints — what filling each empty block on the owner's own `/[handle]` would add to their
 * Discovery Score (Decision #687), so the block's empty state can say `+4 pts`. Pure, and exact: a
 * hint is only ever the points a completed part or step earns on its own — the profile step's open
 * parts by the anchor their editor opens at (`#headline` and `#story`, each its own block since
 * Decision #689), and the first service's points for the Services block. A growth signal whose next piece earns less
 * than its whole (the portfolio) is not hinted, rather than overstated.
 */

/**
 * Points per owner block: `headline`, `story`, `skills`, `availability`, `photo` and `services`.
 */
export type OwnerBlockPoints = Readonly<Record<string, number>>;

/** The anchor a part's href opens (`/@ren#skills` → `skills`), or `null`. */
function anchorOf(href: string): string | null {
	const at = href.indexOf("#");
	return at >= 0 && at < href.length - 1 ? href.slice(at + 1) : null;
}

/** What each empty owner block would add; empty for a score with nothing open on the page. */
export function ownerBlockPoints(score: DiscoveryScore | null | undefined): OwnerBlockPoints {
	if (!score) return {};
	const out: Record<string, number> = {};
	for (const item of score.checklist) {
		for (const part of item.parts ?? []) {
			if (part.done) continue;
			const anchor = anchorOf(part.href);
			if (anchor) out[anchor] = (out[anchor] ?? 0) + part.points;
		}
		// The Services block is filled by a first SERVICE (Decision #689) — the step that scores it.
		if (item.id === "setup_first_service" && !item.completed) {
			out.services = item.points - item.earned;
		}
	}
	return out;
}
