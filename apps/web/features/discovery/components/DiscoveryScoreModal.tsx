import type { JSX, RefObject } from "preact";
import type { Signal } from "@preact/signals";
import { Dialog } from "@projective/ui/feedback";
import { DISCOVERY_SCORE_TITLE, type ScoreCardModel } from "../core/score-model.ts";
import { stripNext } from "../core/score-strip.ts";
import { DiscoveryScoreCard } from "./DiscoveryScoreCard.tsx";
import { ScoreHelpLink } from "./ScoreHelpLink.tsx";

/**
 * DiscoveryScoreModal — the Discovery Score's full breakdown as one centred modal (Decision #687,
 * replacing #677's right-hand drawer and the popover's jump to `/home`). It opens in place on any
 * page: from the account popover's score row, from `/home`'s strip and from the `/[handle]` owner bar.
 *
 * The house `Dialog` (BodyPortal, the overlay stack, focus trap, Escape and backdrop close, a bottom
 * sheet below `--bp-md`) at 680px (`--discovery-modal-w`, Decision #690 narrowing #689's 720px),
 * with `--space-6` around the body, holding the card with its own heading dropped — the dialog's
 * title names it. It is the FULL view: every phase with its state (Phase 3 named but locked until
 * Phase 2 is done), the unlocked phases' steps — open ones first, the completed ones greyed under a
 * `Completed` divider — each with its glyph in a 28px icon well (Decision #716). The footer holds one
 * link, "How scoring & optimization work", to `/help/discovery-score` (`#teams` for a team's score),
 * where #690's inline `How scoring works` disclosure used to be. The composite step holding the next
 * action starts open, so the one thing to do next is in view. Following any row, part or control closes the modal
 * first, so the editor it opens (`/@handle#skills`) is not hidden behind it, and flashes it there.
 */
export interface DiscoveryScoreModalProps {
	/** Bound visibility — a Signal (the `Dialog` contract). */
	visible: Signal<boolean>;
	/** The score to show, or `null` while it is read or when the read failed. */
	model: ScoreCardModel | null;
	/** A failed read's sentence, or the reading line while busy. */
	note?: string | null;
	/** Where focus returns when the opener is gone (the `Dialog`'s `returnFocusRef`). */
	returnFocusRef?: RefObject<HTMLElement | null>;
}

const TITLE_ID = "discovery-score-modal-title";

export function DiscoveryScoreModal(props: DiscoveryScoreModalProps): JSX.Element {
	const { visible, model } = props;
	const close = () => (visible.value = false);
	const next = model ? stripNext(model) : null;
	const openGroup =
		model?.rows.find((row) => row.parts.some((part) => !part.done && part.href === next?.href))
			?.id ?? null;
	return (
		<Dialog
			visible={visible}
			header={DISCOVERY_SCORE_TITLE}
			width="var(--discovery-modal-w)"
			class="discovery-modal"
			returnFocusRef={props.returnFocusRef}
			footer={model ? <ScoreHelpLink href={model.helpHref} /> : undefined}
		>
			<DiscoveryScoreCard
				model={model}
				note={model ? null : props.note ?? "Reading your Discovery Score…"}
				titleId={TITLE_ID}
				heading={false}
				emphasis="fill"
				openGroup={openGroup}
				journey
				help={false}
				onNavigate={close}
				class="discovery-modal__card"
			/>
		</Dialog>
	);
}
