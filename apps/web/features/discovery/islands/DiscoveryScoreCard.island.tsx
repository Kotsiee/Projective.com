import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import "../styles/discovery-score.css";
import type { DiscoveryScore, DiscoverySubjectType } from "@projective/types/explore";
import { type DevDiscoveryScore, readDevSeam, subscribeDevSeam } from "@web/utils/dev-seam.ts";
import { scoreCardModel, simulatedScore } from "../core/score-model.ts";
import { DiscoveryScoreCard } from "../components/DiscoveryScoreCard.tsx";

/**
 * The Discovery Score card as an island (Decision #675): its stylesheet's carrier (the house
 * ChecklistRow's arrives app-wide with the navigation sheet), and the one place the Dev Context
 * Switcher's `discoveryScore` axis substitutes a simulated answer for the server's. It renders the
 * server's answer byte-for-byte on first paint; in production the seam is inert and nothing changes
 * after hydration.
 */
export interface DiscoveryScoreCardIslandProps {
	/** The owner's score as the server read it, or `null` (not a seller, or the read failed). */
	score: DiscoveryScore | null;
	/** The read's sentence when it failed; the card then shows it in place of the body. */
	note?: string | null;
	/** Whose score a simulation stands in for. */
	subjectType: DiscoverySubjectType;
	/** The person's username or the team's slug, for a simulation's routes. */
	handle: string;
	/** The section's id — the deep-link target. */
	id?: string;
	titleId: string;
	emphasis: "fill" | "quiet";
	class?: string;
}

export default function DiscoveryScoreCardIsland(
	props: DiscoveryScoreCardIslandProps,
): JSX.Element | null {
	const position = useSignal<DevDiscoveryScore>("auto");
	// The seam is a DOM attribute set the switcher writes; subscribing to it is an external source.
	useEffect(() => {
		const apply = () => {
			position.value = readDevSeam()?.discoveryScore ?? "auto";
		};
		apply();
		return subscribeDevSeam(apply);
		// The subject is a stable SSR prop.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const shown = simulatedScore(position.value, props.subjectType, props.handle) ?? props.score;
	return (
		<DiscoveryScoreCard
			model={shown ? scoreCardModel(shown) : null}
			note={shown ? null : props.note ?? null}
			id={props.id}
			titleId={props.titleId}
			emphasis={props.emphasis}
			class={props.class}
		/>
	);
}
