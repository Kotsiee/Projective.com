import type { HomeChecklist } from "@projective/types/home";
import { MetaLine } from "@projective/ui/display";
import { ProgressBar } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { ChecklistRow } from "@projective/ui/navigation";
import { setupCtaTone } from "../core/home-regions.ts";

/**
 * HomeSetupChecklist — a buyer's "Get set up" steps (Decision #155), the breakdown behind Home's setup
 * strip (Decision #677): the count and its bar, then each step as the house `ChecklistRow`. The one
 * next step carries the list's one fill, its tier from `setupCtaTone` — tier 1 when it starts a money
 * flow, else brand primary (§B.8.1). It is drawn inside the strip's drawer, its own decision region.
 */
export interface HomeSetupChecklistProps {
	list: HomeChecklist;
	/** The heading's id; the drawer is labelled by it. */
	titleId: string;
}

export function HomeSetupChecklist({ list, titleId }: HomeSetupChecklistProps) {
	const cta = list.primaryCta;
	const percent = list.totalCount > 0
		? Math.round((list.completedCount / list.totalCount) * 100)
		: 0;
	return (
		<section class="home-setup" aria-labelledby={titleId}>
			<h2 id={titleId} class="home-setup__title">Get set up</h2>
			<div class="home-setup__progress">
				<MetaLine
					items={[{ text: `${list.completedCount} of ${list.totalCount} complete`, tabular: true }]}
				/>
				<ProgressBar
					value={percent}
					aria-label={`${list.completedCount} of ${list.totalCount} setup steps complete`}
				/>
			</div>
			<ol class="ui-checklist">
				{list.steps.map((step) => {
					const primary = !step.done && cta?.key === step.key;
					return (
						<ChecklistRow
							key={step.key}
							href={!step.done && step.actionable ? step.href : null}
							title={step.label}
							subtitle={step.done ? null : step.note}
							done={step.done}
							action={primary && cta
								? <Button href={cta.href} size="sm" label={cta.label} {...setupCtaTone(cta)} />
								: null}
						/>
					);
				})}
			</ol>
		</section>
	);
}
