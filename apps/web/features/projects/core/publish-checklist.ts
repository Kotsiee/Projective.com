import { contractPublishBlocker } from "../types/projects-types.ts";
import type { ProjectSetup, ProjectSetupStep } from "../types/projects-types.ts";
import { sectionForStep } from "./setup-progress.ts";
import type { SetupSectionKey } from "./setup-sections.ts";

/**
 * publish-checklist — what publishing still needs, as the Publish dialog lists it and the section nav
 * marks it (Decision #781). It is the setup ladder without its own last rung, plus the one publish gate
 * the ladder does not carry: a custom contract that is missing or unconfirmed. `publishSetup` and the
 * service refuse on the same facts, so a list with nothing left open is one the door accepts.
 */

/** One row of the checklist. */
export interface PublishItem {
	key: ProjectSetupStep["key"] | "contract";
	label: string;
	done: boolean;
	/** Publishing waits on it; an optional row is listed and never waited on. */
	required: boolean;
	/** What to do about it; `""` when the label says enough. */
	hint: string;
	/** The form section that answers it. */
	section: SetupSectionKey | null;
	/** The ladder row behind it, whose own field a jump goes to; `null` for the contract. */
	step: ProjectSetupStep | null;
}

/** Every row, in ladder order, with the contract last while the client's own one is chosen. */
export function publishChecklist(setup: ProjectSetup): PublishItem[] {
	const items: PublishItem[] = setup.steps
		.filter((step) => step.key !== "publish")
		.map((step) => ({
			key: step.key,
			label: step.label,
			done: step.done,
			required: step.required,
			hint: step.hint,
			section: sectionForStep(step, setup),
			step,
		}));
	if (setup.rules.contractSource === "custom") {
		const blocker = contractPublishBlocker(setup.rules);
		items.push({
			key: "contract",
			label: "Your contract",
			done: blocker === null,
			required: true,
			hint: blocker ?? "",
			section: "contract",
			step: null,
		});
	}
	return items;
}

/** The rows publishing is waiting on. */
export function openPublishItems(setup: ProjectSetup): PublishItem[] {
	return publishChecklist(setup).filter((item) => item.required && !item.done);
}

/** The sections holding something publishing is waiting on, for the nav's marks. */
export function pendingSections(setup: ProjectSetup): ReadonlySet<SetupSectionKey> {
	return new Set(
		openPublishItems(setup).map((item) => item.section).filter((key) => key !== null),
	);
}
