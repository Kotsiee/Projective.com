import { blankStage } from "../types/projects-types.ts";
import type { ProjectFormat, ProjectSetup, StageSetup } from "../types/projects-types.ts";
import { distribute } from "./stage-split.ts";

/**
 * project-templates — the extension point for full-project templates (Decision #779), which replace
 * the old one-press stage presets ("Single delivery", "Kickoff and delivery", "Three stages").
 *
 * A template is a whole project's shape: its stages, each with a scope and a share of the total, and
 * whether a stage is personal. It is applied ONCE, to a project that has no saved stage yet, and
 * from then on every stage is the owner's to edit like any other; nothing links the project back to
 * the template, so editing one instance never touches another.
 *
 * The registry is empty on purpose. A template is content the product team writes and reviews, and a
 * picker that offered nothing would be a control that does nothing (UI gate 11), so the Stages section
 * mounts a picker only once {@link PROJECT_TEMPLATES} holds one for the project's format. Adding a
 * template is a data change here plus that picker; the arithmetic below is already tested.
 */

// #region Model
/** One stage of a template. */
export interface TemplateStage {
	name: string;
	/** The stage's scope as semantic HTML, the same shape `StageSetup.description` holds. */
	scope: string;
	/** Its share of the project's total, in basis points; ignored on a personal stage. */
	bp: number;
	/** A personal stage: client-worked, no money (Decision #779). */
	personal?: boolean;
}

/** A full-project template. */
export interface ProjectTemplate {
	key: string;
	title: string;
	/** One line saying what kind of project it shapes. */
	description: string;
	/** The formats it fits; a picker offers it only on these. */
	formats: readonly ProjectFormat[];
	stages: readonly TemplateStage[];
}

/** The outcome of applying a template: the stage list to patch, or why it was refused. */
export type TemplateOutcome =
	| { ok: true; stages: StageSetup[] }
	| { ok: false; reason: string };

/** The templates on offer. Empty until the product team publishes the first. */
export const PROJECT_TEMPLATES: readonly ProjectTemplate[] = [];
// #endregion

// #region Applying
/** The templates that fit a project's format, in registry order. */
export function templatesFor(format: ProjectFormat): ProjectTemplate[] {
	return PROJECT_TEMPLATES.filter((template) => template.formats.includes(format));
}

/**
 * Lay a template over a project that has no saved stage yet: its stages replace the draft ones, and
 * when a total is given the paid stages share it by their basis points (truncated, the remainder on
 * the last paid stage). Without a total the stages are left unpriced; a personal stage never has a
 * price.
 */
export function applyProjectTemplate(
	setup: ProjectSetup,
	template: ProjectTemplate,
	totalMinor: number | null,
	newId: () => string,
): TemplateOutcome {
	if (!template.formats.includes(setup.format)) {
		return { ok: false, reason: `${template.title} is not offered on this kind of project.` };
	}
	if (setup.stages.some((stage) => stage.slug !== null)) {
		return {
			ok: false,
			reason: "A template shapes a new project. This one already has saved stages.",
		};
	}
	const paid = template.stages.filter((stage) => stage.personal !== true);
	const prices = totalMinor === null ? null : distribute(totalMinor, paid.map((stage) => stage.bp));
	let next = 0;
	const stages = template.stages.map((stage, order): StageSetup => {
		const personal = stage.personal === true;
		return {
			...blankStage(newId(), stage.name, order),
			description: stage.scope,
			personal: personal || undefined,
			unitPriceCents: personal || prices === null ? null : prices[next++],
		};
	});
	return { ok: true, stages };
}
// #endregion
