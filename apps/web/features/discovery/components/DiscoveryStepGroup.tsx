import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { MetaLine } from "@projective/ui/display";
import { Icon } from "@projective/ui/icons";
import { useId } from "@projective/ui/hooks";
import { ChecklistMark } from "@projective/ui/navigation";
import type { StepRowView } from "../core/score-model.ts";
import { armTargetFlash } from "../core/target-flash.ts";

/**
 * DiscoveryStepGroup — a composite setup step as an accordion (Decision #687): the step is one
 * control row (`Add your photo, headline, bio, skills & working hours · 2 of 5 · +6 pts`) that opens
 * to its atomic parts, each a single action that goes straight to its one editor (`Upload a profile
 * photo · +2 pts`). It sits in the same `.ui-checklist` as the single-action `ChecklistRow`s and wears
 * their surface, so the list reads as one set.
 *
 * The header is a `<button>` stretched over the row (`aria-expanded`, `aria-controls`). The parts are
 * plain links INSIDE that one box — never boxed themselves, so no card sits in a card (§B.4.2): the
 * part's glyph in its 28px icon well (Decision #716: `image` for the photo, `font-type` for the
 * headline, `document` for the story, `tag` for skills, `clock` for working hours), the part, its
 * points as MetaLine text, a chevron. A part the viewer may not take (a business's, Decision #719) is
 * listed as text with no link, lift or chevron. The header wears the step's own well (`user`). The panel opens on a `grid-template-rows` spring
 * that both reduced-motion channels remove.
 */
export interface DiscoveryStepGroupProps {
	row: StepRowView;
	/** Open on first paint — the group holding the strip's next step starts open. */
	defaultOpen?: boolean;
	/** Called when a part's link is followed (the modal closes so the editor is in view). */
	onNavigate?: () => void;
}

export function DiscoveryStepGroup(props: DiscoveryStepGroupProps): JSX.Element {
	const { row, onNavigate } = props;
	const open = useSignal(props.defaultOpen ?? false);
	const panelId = useId(undefined, "discovery-parts");
	const expanded = open.value;
	return (
		<li
			class="ui-checklist-row ui-checklist-row--icon discovery-group"
			data-done={String(row.done)}
			data-open={expanded ? "true" : "false"}
		>
			<div class="discovery-group__head">
				<ChecklistMark icon={row.icon} done={row.done} />
				<span class="ui-checklist-row__text">
					<button
						type="button"
						class="discovery-group__toggle"
						aria-expanded={expanded ? "true" : "false"}
						aria-controls={panelId}
						onClick={() => (open.value = !open.peek())}
					>
						{row.title}
						{row.done ? <span class="ui-visually-hidden">(done)</span> : null}
					</button>
					{!row.done && row.subtitle
						? <span class="ui-checklist-row__subtitle">{row.subtitle}</span>
						: null}
				</span>
				<span class="ui-checklist-row__end">
					<MetaLine
						as="span"
						class="discovery-row__meta"
						items={[
							row.partsDone && { text: row.partsDone, tabular: true },
							{ text: row.points, tabular: true },
						]}
					/>
				</span>
				<Icon name="chevron-down" size="xs" class="discovery-group__chevron" aria-hidden="true" />
			</div>
			<div class="discovery-group__panel" id={panelId} inert={!expanded}>
				<ol class="discovery-group__parts" aria-label={`${row.title}: steps`}>
					{row.parts.map((part) => (
						<li key={part.id} class="discovery-part" data-done={String(part.done)}>
							<ChecklistMark icon={part.icon} done={part.done} class="discovery-part__mark" />
							{part.href
								? (
									<a
										class="discovery-part__link"
										href={part.href}
										onClick={() => {
											if (part.href) armTargetFlash(part.href);
											onNavigate?.();
										}}
									>
										{part.title}
										{part.done ? <span class="ui-visually-hidden">(done)</span> : null}
									</a>
								)
								: (
									<span class="discovery-part__label">
										{part.title}
										{part.done ? <span class="ui-visually-hidden">(done)</span> : null}
									</span>
								)}
							<MetaLine
								as="span"
								class="discovery-part__meta"
								items={[{ text: part.points, tabular: true }]}
							/>
							{part.href
								? (
									<Icon
										name="chevron-right"
										size="xs"
										class="discovery-part__chevron"
										aria-hidden="true"
									/>
								)
								: null}
						</li>
					))}
				</ol>
			</div>
		</li>
	);
}
