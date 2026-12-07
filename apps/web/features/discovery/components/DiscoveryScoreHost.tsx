import type { JSX, RefObject } from "preact";
import { useEffect, useMemo } from "preact/hooks";
import { untracked, useSignal, useSignalEffect } from "@preact/signals";
import "../styles/discovery-score.css";
import type { DiscoveryScore } from "@projective/types/explore";
import { motionReduced } from "@projective/ui/display";
import { Toast, useToast } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { scoreCardModel } from "../core/score-model.ts";
import {
	celebration,
	DISCOVERY_REFRESH_EVENT,
	discoveryModalOpen,
	discoveryReturnTarget,
	fetchOwnScore,
	liveRead,
	liveScore,
	type LiveSubject,
	liveSubject,
	registerDiscoveryHost,
} from "../core/score-live.ts";
import { takeTargetFlash } from "../core/target-flash.ts";
import { DiscoveryPhase2Modal } from "./DiscoveryPhase2Modal.tsx";
import { DiscoveryScoreModal } from "./DiscoveryScoreModal.tsx";
import { ScoreSparks, sparkOrigin } from "./ScoreSparks.tsx";

/**
 * DiscoveryScoreHost — the one owner of the Discovery Score's modal, its celebration toast and its
 * spark burst on every signed-in page (Decision #687). The account popover's island mounts it for a
 * seller, so the popover's score row opens the breakdown IN PLACE on `/explore`, `/wallet` or a
 * profile instead of navigating to `/home`; `/home`'s strip and the `/[handle]` owner bar open the
 * same modal through `openDiscoveryScore()`.
 *
 * Opening reads `GET /api/user/discovery` afresh (showing the last reading meanwhile). A save that
 * may move the score dispatches {@link DISCOVERY_REFRESH_EVENT}; the host re-reads it, and the live
 * store compares the reading with this device's last one — a rise becomes one toast
 * (`+2 pts · Profile photo added`, or a milestone's own words) and, unless motion is reduced, a burst
 * of sparks from the score's ring. Under a Dev Context Switcher position the simulated score is
 * shown and nothing is read or celebrated.
 */
export interface DiscoveryScoreHostProps {
	/** Whose score the popover names: the person's own, or the acting team's. */
	subject: LiveSubject;
	/** The dev axis's simulated score, which wins over any reading; `null` in production. */
	simulated: DiscoveryScore | null;
	/**
	 * Where focus returns when the control that opened the modal is gone: the account popover's
	 * trigger, since its Discovery Score row unmounts with the popover.
	 */
	fallbackFocusRef?: RefObject<HTMLElement | null>;
	/** An under-18 account (Decision #208): the Phase 2 modal offers no Public visibility. */
	restricted?: boolean;
}

/** How long the spark burst stays mounted — past its longest spark. */
const SPARKS_MS = 1100;

export function DiscoveryScoreHost(
	{ subject, simulated, fallbackFocusRef, restricted = false }: DiscoveryScoreHostProps,
): JSX.Element {
	const phase2Open = useSignal(false);
	const phase2Handle = useSignal<string | null>(null);
	const toast = useToast();
	const returnFocusRef = useMemo<RefObject<HTMLElement | null>>(
		() => ({
			get current() {
				return discoveryReturnTarget(fallbackFocusRef?.current ?? null);
			},
		}),
		[fallbackFocusRef],
	);
	const toastMounted = useSignal(false);
	const sparks = useSignal<{ x: number; y: number; seq: number } | null>(null);

	useEffect(() => registerDiscoveryHost(), []);

	// A step followed on another page lands here: flash its target (Decision #690).
	useEffect(() => takeTargetFlash(), []);

	// Opening reads the score afresh — the popover's summary carries no steps.
	useSignalEffect(() => {
		if (!discoveryModalOpen.value || simulated) return;
		void fetchOwnScore(liveSubject.peek() ?? subject);
	});

	// A save that may have moved the score asks for a re-read.
	useEffect(() => {
		if (simulated) return;
		const refresh = () => void fetchOwnScore(liveSubject.peek() ?? subject);
		document.addEventListener(DISCOVERY_REFRESH_EVENT, refresh);
		return () => document.removeEventListener(DISCOVERY_REFRESH_EVENT, refresh);
		// The subject is the acting principal's, stable for the page.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [simulated === null]);

	// A rise: one toast, and the burst unless motion is reduced. Only the celebration is tracked:
	// `toast.show` reads the toast stack's own signal, and tracking it would re-show the same rise
	// (and re-fire the burst) every time the stack changed, so the toast could never expire.
	useSignalEffect(() => {
		const rise = celebration.value;
		if (!rise) return;
		untracked(() => {
			// Finishing Profile & trust is the Phase 2 modal's moment (Decision #690): the modal is the
			// celebration, so neither a toast nor the burst repeats it — unless a bigger milestone was
			// crossed in the same reading, which keeps its own toast too.
			const handle = liveScore.peek()?.handle.replace(/^@+/, "") ?? null;
			if (rise.value.trustComplete && handle) {
				phase2Handle.value = handle;
				phase2Open.value = true;
				if (rise.value.milestone === "trust_complete") return;
			}
			if (!toastMounted.peek() && !document.querySelector(".ui-toast")) toastMounted.value = true;
			toast.show({
				id: "discovery-score-rise",
				severity: "success",
				summary: rise.value.summary,
				detail: rise.value.detail,
				icon: <Icon name="sparkle" />,
				life: rise.value.milestone ? 7000 : 4500,
			});
			if (motionReduced()) return;
			// The unmount is timed from the frame that mounts the burst, so a late frame (a throttled
			// tab) never cuts its flight short.
			requestAnimationFrame(() => {
				sparks.value = { ...sparkOrigin(), seq: rise.seq };
				setTimeout(() => {
					if (sparks.peek()?.seq === rise.seq) sparks.value = null;
				}, SPARKS_MS);
			});
		});
	});

	const shown = simulated ?? liveScore.value;
	const read = liveRead.value;
	return (
		<>
			<DiscoveryScoreModal
				visible={discoveryModalOpen}
				model={shown ? scoreCardModel(shown) : null}
				note={read.busy ? null : read.note}
				returnFocusRef={returnFocusRef}
			/>
			{phase2Handle.value
				? (
					<DiscoveryPhase2Modal
						visible={phase2Open}
						handle={phase2Handle.value}
						restricted={restricted}
					/>
				)
				: null}
			{sparks.value ? <ScoreSparks {...sparks.value} /> : null}
			{toastMounted.value ? <Toast position="bottom-center" /> : null}
		</>
	);
}
