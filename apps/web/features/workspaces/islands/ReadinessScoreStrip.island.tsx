import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import "../styles/readiness-score.css";
import { MetaLine } from "@projective/ui/display";
import { Popover } from "@projective/ui/feedback";
import { ProgressStrip } from "@projective/ui/navigation";
import { PhasePopoverBody } from "@features/discovery/components/DiscoveryPhasePopover.tsx";
import { armTargetFlash } from "@features/discovery/core/target-flash.ts";
import { READINESS_TITLE, type ReadinessStripModel } from "../core/readiness-model.ts";
import { READINESS_EXPAND_LABEL, readinessCard } from "../core/readiness-card.ts";
import { ReadinessScoreModal } from "../components/ReadinessScoreModal.tsx";

/**
 * ReadinessScoreStrip — a business's Readiness Score as `/home`'s split-action pill (Decision #715):
 * the same `ProgressStrip` `split` control the Discovery Score is drawn with, so the two read as one
 * family. "Readiness Score · 30 / 100 · Profile & trust | Next: Write a headline · +5 pts →".
 *
 * - **The left segment** opens what `/home`'s does (Decision #719): a light popover of the active
 *   phase's open steps — the profile as its accordion of parts, opened on the pill's next part — with
 *   an icon-only expand into the full Readiness Score modal (Decision #716): the figure, a phase bar
 *   that fills in order, the phase list, the open steps first and the done ones under `Completed`,
 *   and the footer's link to `/help/discovery-score#businesses`. A step the viewer may take is a
 *   link; one they may not is static and says whose step it is. Once every step is done the segment
 *   opens the modal directly.
 * - **The right segment** is the next step: a link to where it is done — in place where the console can
 *   open it there (the profile's own block editor, the invite dialog) — or, when the viewer lacks the
 *   capability the step names, the step in muted MetaLine text with no arrow.
 *
 * The model is computed on the server (`readinessStrip`), and the popover's and the modal's are read
 * from it (`readinessCard`), so this island only owns their open state.
 */
export interface ReadinessScoreStripProps {
	model: ReadinessStripModel;
	/** The toolbar's content-sized form (the Profile's owner bar). */
	compact?: boolean;
	class?: string;
}

export default function ReadinessScoreStrip(
	{ model, compact = false, class: className }: ReadinessScoreStripProps,
): JSX.Element {
	const popOpen = useSignal(false);
	const modalOpen = useSignal(false);
	const openRef = useRef<HTMLButtonElement>(null);
	const card = readinessCard(model);
	const current = card.current;
	const next = model.next;
	const linked = next && next.href
		? { label: next.label, href: next.href, meta: next.points }
		: null;
	const expand = () => {
		popOpen.value = false;
		modalOpen.value = true;
	};
	return (
		<>
			<ProgressStrip
				class={["wsp-readiness-strip", className].filter(Boolean).join(" ")}
				layout="split"
				density={compact ? "compact" : "default"}
				value={model.percent}
				title={READINESS_TITLE}
				figure={model.figure}
				meta={[model.phase]}
				next={linked}
				onNext={() => {
					if (linked) armTargetFlash(linked.href);
				}}
				end={linked ? null : next
					? (
						<MetaLine
							as="span"
							class="wsp-readiness-strip__muted"
							items={[`Next: ${next.label}`, { text: next.points, tabular: true }]}
						/>
					)
					: "Every step is done"}
				openRef={openRef}
				openLabel={current ? `${current.phase} steps` : "All readiness steps"}
				onOpen={current ? undefined : () => (modalOpen.value = true)}
				expanded={current ? popOpen.value : modalOpen.value}
			/>
			{current
				? (
					<Popover
						targetRef={openRef}
						open={popOpen}
						label={`${READINESS_TITLE}: ${current.phase}, ${current.label}`}
						placement="bottom-start"
						class="discovery-pop"
					>
						<PhasePopoverBody
							eyebrow={current.phase}
							name={current.label}
							note={current.note}
							rows={card.activeRows}
							nextHref={card.nextHref}
							expandLabel={READINESS_EXPAND_LABEL}
							onExpand={expand}
							onNavigate={() => (popOpen.value = false)}
						/>
					</Popover>
				)
				: null}
			<ReadinessScoreModal visible={modalOpen} model={card} returnFocusRef={openRef} />
		</>
	);
}
