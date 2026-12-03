import type { JSX } from "preact";
import {
	DISCOVERY_SCORE_MAX,
	DISCOVERY_TIER_LABEL,
	type DiscoveryScoreSummary,
} from "@projective/types/explore";
import { NavIcon } from "@web/features/shell/core/nav-icons.tsx";

/** Props for {@link DiscoveryScoreMenuRow}. */
export interface DiscoveryScoreMenuRowProps {
	/** The acting seller's score (the real read, or a dev simulation of it). */
	summary: DiscoveryScoreSummary;
	/** Closes the popover before the link navigates. */
	onNavigate: () => void;
}

/**
 * DiscoveryScoreMenuRow — a seller's one setup-and-discovery row in the account popover (Decision
 * #675): `Discovery Score · 170 / 1000`, a menu item like its neighbours, linking to the full view on
 * Home (`/home#discovery-score`). It replaces the profile-setup nudge for sellers; a buyer keeps the
 * nudge (Decision #155). The figure is the same door's answer Home's card draws, so the two agree.
 */
export function DiscoveryScoreMenuRow(
	{ summary, onNavigate }: DiscoveryScoreMenuRowProps,
): JSX.Element {
	const tier = DISCOVERY_TIER_LABEL[summary.tier];
	return (
		<a
			class="ui-menu-item shell-menu__item shell-discovery"
			href={summary.href}
			onClick={onNavigate}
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
