import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import "../styles/discovery-score.css";
import type { DiscoveryScore, DiscoverySubjectType } from "@projective/types/explore";
import { Drawer } from "@projective/ui/feedback";
import { ProgressStrip } from "@projective/ui/navigation";
import { type DevDiscoveryScore, readDevSeam, subscribeDevSeam } from "@web/utils/dev-seam.ts";
import {
	DISCOVERY_SCORE_ANCHOR,
	DISCOVERY_SCORE_TITLE,
	scoreCardModel,
	simulatedScore,
} from "../core/score-model.ts";
import { scoreStrip } from "../core/score-strip.ts";
import { DiscoveryScoreCard } from "../components/DiscoveryScoreCard.tsx";

/**
 * DiscoveryScoreStrip — the Discovery Score as Home's one-line strip (Decision #677, refining #675's
 * placement there): a `ProgressStrip` with the ring, `Discovery Score 380 / 1000`, the tier and the
 * single highest-impact next action. Pressing the row opens the full `DiscoveryScoreCard` in a
 * right-hand `Drawer` (its own portal and overlay stack); the next action goes straight to its step.
 *
 * The strip carries the `#discovery-score` anchor, so `DISCOVERY_SCORE_HREF` (`/home#discovery-score`,
 * the account popover's score row) still lands here — and opens the drawer, since that address means
 * "the full view". Closing the drawer drops the hash, so a reload does not reopen it.
 *
 * Like the card's island, it is where the Dev Context Switcher's `discoveryScore` axis substitutes a
 * simulated answer; in production the seam is inert. It renders the server's answer on first paint,
 * and its next-step link works before hydration.
 */
export interface DiscoveryScoreStripProps {
	/** The owner's score as the server read it, or `null` (the read failed; `note` says so). */
	score: DiscoveryScore | null;
	/** The read's own sentence when it failed. */
	note?: string | null;
	/** Whose score a simulation stands in for. */
	subjectType: DiscoverySubjectType;
	/** The person's username or the team's slug, for a simulation's routes. */
	handle: string;
	class?: string;
}

const TITLE_ID = "home-discovery-score-title";

export default function DiscoveryScoreStrip(props: DiscoveryScoreStripProps): JSX.Element | null {
	const position = useSignal<DevDiscoveryScore>("auto");
	const open = useSignal(false);

	// The seam is a DOM attribute the switcher writes; the hash is the address the popover links to.
	useEffect(() => {
		const apply = () => {
			position.value = readDevSeam()?.discoveryScore ?? "auto";
		};
		apply();
		if (globalThis.location?.hash === `#${DISCOVERY_SCORE_ANCHOR}`) open.value = true;
		return subscribeDevSeam(apply);
		// The subject is a stable SSR prop.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const shown = simulatedScore(position.value, props.subjectType, props.handle) ?? props.score;
	if (!shown) {
		return props.note
			? (
				<ProgressStrip
					id={DISCOVERY_SCORE_ANCHOR}
					class={props.class}
					value={0}
					title={DISCOVERY_SCORE_TITLE}
					end={props.note}
				/>
			)
			: null;
	}

	const model = scoreCardModel(shown);
	const strip = scoreStrip(model);
	const closed = (visible: boolean) => {
		if (visible || globalThis.location?.hash !== `#${DISCOVERY_SCORE_ANCHOR}`) return;
		const { pathname, search } = globalThis.location;
		globalThis.history.replaceState(globalThis.history.state, "", `${pathname}${search}`);
	};
	return (
		<>
			<ProgressStrip
				id={DISCOVERY_SCORE_ANCHOR}
				class={props.class}
				value={strip.percent}
				title={DISCOVERY_SCORE_TITLE}
				figure={strip.figure}
				meta={strip.meta}
				next={strip.next}
				end={strip.next ? null : "Every signal is earning in full"}
				onOpen={() => {
					open.value = true;
				}}
				openLabel="Open the full breakdown"
				expanded={open.value}
			/>
			<Drawer
				visible={open}
				position="right"
				size="min(var(--container-sm), 100vw)"
				labelledBy={TITLE_ID}
				onVisibleChange={closed}
				class="discovery-score-drawer"
			>
				<DiscoveryScoreCard model={model} titleId={TITLE_ID} emphasis="fill" />
			</Drawer>
		</>
	);
}
