import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import { type Signal, useSignal } from "@preact/signals";
import "../../styles/publish-dialog.css";
import { Dialog } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { PUBLISH_LOCK_NOTICES } from "../../types/projects-types.ts";
import type { ProjectSetup, ProjectVisibility } from "../../types/projects-types.ts";
import { afterOverlay } from "@web/utils/after-overlay.ts";
import { publishChecklist, type PublishItem } from "../../core/publish-checklist.ts";
import { jumpToSetupSection, jumpToStep, stepHref } from "../../core/setup-progress.ts";
import { anchorId } from "../../core/setup-sections.ts";
import { ContractPreviewDialog } from "./ContractPreviewDialog.tsx";
import { SetupProtections } from "./SetupProtections.tsx";

/**
 * PublishDialog — the one place that says whether a project can be published and what publishing it does
 * (Decision #781). Publish always opens it.
 *
 * **While something is missing** it is the checklist: each row a check or an open ring, never colour
 * alone, and each open row a button that closes the dialog and goes to its field. The main action
 * goes to the first of them, so there is never a Publish that looks ready and refuses.
 *
 * **Once nothing is missing** it is the confirmation: who will be able to see the project, the
 * protections it runs under, and the terms that freeze when the first freelancer joins
 * ({@link PUBLISH_LOCK_NOTICES}, the same module whose rules the write path enforces), said while they
 * are still free to change.
 */

// #region Copy
/** What publishing does to who can see the project, by the visibility chosen for it. */
const AUDIENCE: Record<ProjectVisibility, (name: string) => string> = {
	public: (name) => `Publishing puts ${name} on Explore, where any freelancer can find it.`,
	invite_only: (name) => `Publishing opens ${name} to the people you invite, and nobody else.`,
	unlisted: (name) => `Publishing opens ${name} to anyone with its link. It is never listed.`,
};
// #endregion

// #region Checklist
function Checklist(
	{ items, onJump }: { items: readonly PublishItem[]; onJump: (item: PublishItem) => void },
): JSX.Element {
	return (
		<ul class="psu-publish__list">
			{items.map((item) => {
				const content = (
					<>
						<Icon name={item.done ? "check" : "circle"} size="sm" />
						<span class="ui-visually-hidden">{item.done ? "Done: " : "To do: "}</span>
						<span class="psu-publish__item-text">
							<span class="psu-publish__item-label">
								{item.label}
								{!item.required && <span class="psu-publish__item-meta">· Optional</span>}
							</span>
							{/* An optional row says so and nothing more: publishing never waits on it. */}
							{!item.done && item.required && item.hint && (
								<span class="psu-publish__item-meta">{item.hint}</span>
							)}
						</span>
					</>
				);
				return (
					<li key={item.key} class="psu-publish__item" data-done={item.done || undefined}>
						{item.done ? <span class="psu-publish__row">{content}</span> : (
							<button
								type="button"
								class="psu-publish__row psu-publish__row--jump"
								onClick={() => onJump(item)}
							>
								{content}
							</button>
						)}
					</li>
				);
			})}
		</ul>
	);
}
// #endregion

// #region Dialog
/** Props for {@link PublishDialog}. */
export interface PublishDialogProps {
	/** Whether the dialog is open. A Signal, as every `Dialog` needs. */
	open: Signal<boolean>;
	/** The configuration to publish: the live draft. */
	setup: ProjectSetup;
	/** Publish it. Called after the dialog has been told to close. */
	onPublish: () => void;
}

export function PublishDialog({ open, setup, onPublish }: PublishDialogProps): JSX.Element {
	const actionsRef = useRef<HTMLDivElement>(null);
	const termsOpen = useSignal(false);
	const items = publishChecklist(setup);
	const missing = items.filter((item) => item.required && !item.done);
	const ready = missing.length === 0;
	const name = setup.title.trim() ? `"${setup.title.trim()}"` : "this project";

	/** Go to a row's field on this page, or to Details at its section when the field is not here. */
	const goTo = (item: PublishItem) => {
		open.value = false;
		afterOverlay(".psu-publish", () => {
			const arrived = item.step
				? jumpToStep(item.step, setup)
				: item.section !== null && jumpToSetupSection(item.section);
			if (arrived) return;
			const base = `/projects/${setup.slug}/details`;
			globalThis.location.assign(
				item.step
					? stepHref(base, item.step, setup)
					: item.section
					? `${base}#${anchorId(item.section)}`
					: base,
			);
		});
	};

	return (
		<>
			<Dialog
				visible={open}
				header={ready ? "Publish project" : "Before you publish"}
				class="psu-publish"
				width="34rem"
				initialFocusRef={actionsRef}
				footer={
					<div class="psu-publish__actions" ref={actionsRef}>
						<Button
							label="Cancel"
							severity="secondary"
							variant="text"
							onClick={() => (open.value = false)}
						/>
						{ready
							? (
								<Button
									label="Publish project"
									onClick={() => {
										open.value = false;
										onPublish();
									}}
								/>
							)
							: <Button label="Finish setup" onClick={() => goTo(missing[0])} />}
					</div>
				}
			>
				<div class="psu-publish__body">
					<p class="psu-publish__lead">
						{ready
							? `Every required step is done. ${AUDIENCE[setup.rules.visibility](name)}`
							: `${missing.length} ${
								missing.length === 1 ? "step is" : "steps are"
							} left before freelancers can see this project.`}
					</p>
					{!ready && <Checklist items={items} onJump={goTo} />}

					<section class="psu-publish__part" aria-labelledby="psu-publish-protections">
						<h3 class="psu-publish__heading" id="psu-publish-protections">Protections</h3>
						<SetupProtections setup={setup} onViewTerms={() => (termsOpen.value = true)} />
					</section>

					{ready && (
						<section class="psu-publish__part" aria-labelledby="psu-publish-locks">
							<h3 class="psu-publish__heading" id="psu-publish-locks">
								What freezes when the first freelancer joins
							</h3>
							<ul class="psu-publish__notices">
								{PUBLISH_LOCK_NOTICES.map((notice) => <li key={notice}>{notice}</li>)}
							</ul>
						</section>
					)}
				</div>
			</Dialog>
			<ContractPreviewDialog open={termsOpen} setup={setup} />
		</>
	);
}
// #endregion
