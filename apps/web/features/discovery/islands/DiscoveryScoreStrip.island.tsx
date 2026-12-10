import type { JSX } from "preact";
import { useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "../styles/discovery-score.css";
import type { DiscoveryScore, DiscoverySubjectType } from "@projective/types/explore";
import { Popover } from "@projective/ui/feedback";
import { ProgressStrip } from "@projective/ui/navigation";
import { type DevDiscoveryScore, readDevSeam, subscribeDevSeam } from "@web/utils/dev-seam.ts";
import {
	DISCOVERY_SCORE_ANCHOR,
	DISCOVERY_SCORE_TITLE,
	scoreCardModel,
	simulatedScore,
} from "../core/score-model.ts";
import { scoreStrip, type StripContext } from "../core/score-strip.ts";
import {
	discoveryModalOpen,
	liveScore,
	openDiscoveryScore,
	publishScore,
} from "../core/score-live.ts";
import { armTargetFlash } from "../core/target-flash.ts";
import { DiscoveryPhasePopover } from "../components/DiscoveryPhasePopover.tsx";

/**
 * DiscoveryScoreStrip — the Discovery Score as one split strip (Decision #690, refining #677/#687).
 * Segment A is the measure — the ring, `Discovery Score · 13 / 100 · Phase 2` — and ONE button that
 * opens a light popover over the page (no scrim, no dimming) listing the active phase's steps, with
 * an icon-only expand control into the full modal. Segment B, behind a hairline, is the single next
 * step for THIS page: on `/[handle]` the next profile part, on `/settings/*` the next identity or
 * payout step, elsewhere the active phase's first open step. Every step goes straight to where it is
 * done and flashes the field there.
 *
 * `compact` sizes the strip to its content for a toolbar (the `/[handle]` owner bar, the settings
 * header); full width is `/home`'s, where the tier and the week join the measure.
 *
 * On hydration it hands the server's reading to the live store, which records the baseline (or
 * celebrates a rise since this device last saw it) and from then on draws the live reading, so a save
 * elsewhere on the page moves the ring at once. `#discovery-score` (`DISCOVERY_SCORE_HREF`) opens the
 * full modal on arrival; closing it drops the hash. Under a Dev Context Switcher position it draws
 * the simulated score and publishes nothing; in production the seam is inert.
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
	/**
	 * A team's id, so the modal this strip opens re-reads THIS team's score (`?team=`) whoever the
	 * viewer is acting as (Decision #716). Omitted for a team, the host reads its acting principal's.
	 */
	teamId?: string;
	/** A toolbar's content-sized form (the `/[handle]` owner bar, the settings header). */
	compact?: boolean;
	/**
	 * The page the strip stands on, so segment B offers the step done HERE: `profile` (`/[handle]`)
	 * or `settings` (`/settings/*`). Omitted: the active phase's first open step.
	 */
	context?: Exclude<StripContext, "default">;
	class?: string;
}

export default function DiscoveryScoreStrip(props: DiscoveryScoreStripProps): JSX.Element | null {
	const position = useSignal<DevDiscoveryScore>("auto");
	const popOpen = useSignal(false);
	const openRef = useRef<HTMLButtonElement>(null);

	// The seam is a DOM attribute the switcher writes; the hash is the address the full view lives at.
	useEffect(() => {
		const apply = () => {
			position.value = readDevSeam()?.discoveryScore ?? "auto";
		};
		apply();
		// A person's own score names its subject, and a team's names the team when the page knows it;
		// otherwise the host reads its acting principal's.
		if (props.score) {
			publishScore(
				props.score,
				props.subjectType === "freelancer"
					? { type: "freelancer" }
					: props.teamId
					? { type: "team", teamId: props.teamId }
					: undefined,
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

	const model = scoreCardModel(shown);
	const strip = scoreStrip(model, props.context ?? "default");
	const expand = () => {
		popOpen.value = false;
		openDiscoveryScore();
	};
	return (
		<>
			<ProgressStrip
				id={DISCOVERY_SCORE_ANCHOR}
				class={className}
				layout="split"
				density={props.compact ? "compact" : "default"}
				value={strip.percent}
				title={DISCOVERY_SCORE_TITLE}
				figure={strip.figure}
				meta={[strip.phase, ...(props.compact ? [] : strip.meta)]}
				next={strip.next}
				onNext={() => {
					if (strip.next) armTargetFlash(strip.next.href);
				}}
				end={strip.next ? null : "Every signal is earning in full"}
				openRef={openRef}
				openLabel={`${model.current.phase} steps`}
				expanded={popOpen.value}
			/>
			<Popover
				targetRef={openRef}
				open={popOpen}
				label={`${DISCOVERY_SCORE_TITLE}: ${model.current.phase}, ${model.current.label}`}
				placement="bottom-start"
				class="discovery-pop"
			>
				<DiscoveryPhasePopover
					model={model}
					onExpand={expand}
					onNavigate={() => (popOpen.value = false)}
				/>
			</Popover>
		</>
	);
}
