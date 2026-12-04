import type { JSX } from "preact";
import {
	DISCOVERY_SCORE_MAX,
	DISCOVERY_TIER_LABEL,
	type DiscoveryScoreSummary,
} from "@projective/types/explore";
import { NavIcon } from "@web/features/shell/core/nav-icons.tsx";
import { openDiscoveryScore } from "@features/discovery/core/score-live.ts";

/** Props for {@link DiscoveryScoreMenuRow}. */
export interface DiscoveryScoreMenuRowProps {
	/** The acting seller's score (the real read, or a dev simulation of it). */
	summary: DiscoveryScoreSummary;
	/** Closes the popover before the modal opens. */
	onNavigate: () => void;
}

/**
 * DiscoveryScoreMenuRow — a seller's one setup-and-discovery row in the account popover (Decision
 * #675): `Discovery Score · 17 / 100`, a menu item like its neighbours. Pressing it opens the score's
 * centred modal IN PLACE on the current page (Decision #687 — it no longer navigates to `/home`); the
 * popover closes first, so the modal is the top overlay. It stays a link to the full view
 * (`/home#discovery-score`) for a new tab or window. It replaces the profile-setup nudge for sellers;
 * a buyer keeps the nudge (Decision #155). The figure is the same door's answer the modal draws.
 */
export function DiscoveryScoreMenuRow(
	{ summary, onNavigate }: DiscoveryScoreMenuRowProps,
): JSX.Element {
	const tier = DISCOVERY_TIER_LABEL[summary.tier];
	return (
		<a
			class="ui-menu-item shell-menu__item shell-discovery"
			href={summary.href}
			aria-haspopup="dialog"
			onClick={(event) => {
				if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
				event.preventDefault();
				onNavigate();
				openDiscoveryScore();
			}}
			aria-label={`Discovery Score, ${summary.score} of ${DISCOVERY_SCORE_MAX}, ${tier}`}
		>
			<span class="ui-menu-item__icon shell-menu__icon">
				<NavIcon name="explore" />
			</span>
			<span class="shell-menu__label">Discovery Score</span>
			<span class="shell-discovery__value" aria-hidden="true">
				· {summary.score} / {DISCOVERY_SCORE_MAX}
			</span>
		</a>
	);
}
