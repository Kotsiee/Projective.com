import type { JSX } from "preact";
import { useSignal, useSignalEffect } from "@preact/signals";
import { useEffect } from "preact/hooks";
import "../styles/discovery-score.css";
import type { DiscoveryScore, DiscoverySubjectType } from "@projective/types/explore";
import { ProgressStrip } from "@projective/ui/navigation";
import { type DevDiscoveryScore, readDevSeam, subscribeDevSeam } from "@web/utils/dev-seam.ts";
import {
	DISCOVERY_SCORE_ANCHOR,
	DISCOVERY_SCORE_TITLE,
	scoreCardModel,
	simulatedScore,
} from "../core/score-model.ts";
import { scoreStrip } from "../core/score-strip.ts";
import {
	discoveryModalOpen,
	liveScore,
	openDiscoveryScore,
	publishScore,
} from "../core/score-live.ts";

/**
 * DiscoveryScoreStrip — the Discovery Score as one line (Decision #677, refining #675's placement):
 * a `ProgressStrip` with the ring, `Discovery Score 38 / 100`, the tier and the single highest-impact
 * next action — the first open ATOMIC step (`Add a profile photo · +2 pts`, Decision #687).
 * Pressing the row opens the score's centred modal (Decision #687, replacing #677's drawer), owned by
 * the account popover's {@link DiscoveryScoreHost} so every surface opens the same one; the next
 * action goes straight to its step.
 *
 * `compact` is the `/[handle]` owner bar's form: the strip sized to its content, with an expand glyph
 * saying the row opens every step. Full width is `/home`'s.
 *
 * On hydration it hands the server's reading to the live store, which records the baseline (or
 * celebrates a rise since this device last saw it) and from then on draws the live reading, so a save
 * elsewhere on the page moves the ring at once. `#discovery-score` (`DISCOVERY_SCORE_HREF`) opens the
 * modal on arrival; closing it drops the hash. Under a Dev Context Switcher position it draws the
 * simulated score and publishes nothing; in production the seam is inert.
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
	/** The `/[handle]` owner bar's content-sized form. */
	compact?: boolean;
	class?: string;
}

export default function DiscoveryScoreStrip(props: DiscoveryScoreStripProps): JSX.Element | null {
	const position = useSignal<DevDiscoveryScore>("auto");

	// The seam is a DOM attribute the switcher writes; the hash is the address the full view lives at.
	useEffect(() => {
		const apply = () => {
			position.value = readDevSeam()?.discoveryScore ?? "auto";
		};
		apply();
		// A person's own score names its subject; a team's is the acting team the host already reads.
		if (props.score) {
			publishScore(
				props.score,
				props.subjectType === "freelancer" ? { type: "freelancer" } : undefined,
			);
		}
		// After this task, so the account island's host has hydrated and registered.
		if (globalThis.location?.hash === `#${DISCOVERY_SCORE_ANCHOR}`) {
			setTimeout(openDiscoveryScore, 0);
		}
		return subscribeDevSeam(apply);
		// The subject is a stable SSR prop.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// Closing the modal leaves the address it was opened at, so a reload does not reopen it.
	useSignalEffect(() => {
		if (discoveryModalOpen.value) return;
		if (globalThis.location?.hash !== `#${DISCOVERY_SCORE_ANCHOR}`) return;
		const { pathname, search } = globalThis.location;
		globalThis.history.replaceState(globalThis.history.state, "", `${pathname}${search}`);
	});

	const live = liveScore.value;
	const bare = props.handle.replace(/^@+/, "");
	const mine = live && live.subjectType === props.subjectType &&
			live.handle.replace(/^@+/, "") === bare
		? live
		: null;
	const shown = simulatedScore(position.value, props.subjectType, props.handle) ?? mine ??
		props.score;
	const className = [
		"discovery-strip",
		props.compact ? "discovery-strip--compact" : null,
		props.class,
	].filter(Boolean).join(" ");
	if (!shown) {
		return props.note
			? (
				<ProgressStrip
					id={DISCOVERY_SCORE_ANCHOR}
					class={className}
					value={0}
					title={DISCOVERY_SCORE_TITLE}
					end={props.note}
				/>
			)
			: null;
	}

	const strip = scoreStrip(scoreCardModel(shown));
	return (
		<ProgressStrip
			id={DISCOVERY_SCORE_ANCHOR}
			class={className}
			density={props.compact ? "compact" : "default"}
			value={strip.percent}
			title={DISCOVERY_SCORE_TITLE}
			figure={strip.figure}
			meta={props.compact ? [] : strip.meta}
			next={strip.next}
			end={strip.next ? null : "Every signal is earning in full"}
			onOpen={openDiscoveryScore}
			openLabel="View all steps"
			openIcon={props.compact ? "expand" : undefined}
			expanded={discoveryModalOpen.value}
		/>
	);
}
