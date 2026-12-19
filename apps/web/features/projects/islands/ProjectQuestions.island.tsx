import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import "@features/catalogue/styles/workspace.css";
import "@features/catalogue/styles/edit-sections.css";
import "@features/catalogue/styles/subpage.css";
import type { IntakeField } from "@projective/types/services";
import {
	QuestionsBuilder,
	type QuestionsSaveResult,
} from "@features/catalogue/components/questions/QuestionsBuilder.tsx";
import { ProjectSidebarService } from "../core/ProjectSidebarService.ts";
import { STALE_SETUP_MESSAGE, STALE_SETUP_WRITE } from "../types/projects-types.ts";

/**
 * ProjectQuestions — the project's screening questions page (Decision #779), `/projects/[slug]/questions`.
 *
 * The listing's Buyer questions builder, asked of a freelancer instead (audience `freelancer`): no
 * guide-price effect, and "application" where a listing says "request". It saves on its own, through the
 * same setup PATCH the details form uses, carrying only the questions and the version it read, so a save
 * here never writes over a field the form holds and a copy older than the stored one is refused (ST1).
 */

// #region Props
export interface ProjectQuestionsProps {
	slug: string;
	/** The stored screening questions. */
	questions: IntakeField[];
	/** The project's own currency; the builder shows no price to a freelancer, but names it. */
	currency: string;
	/** The setup version these questions were read at (`ProjectSetup.updatedAt`). */
	updatedAt: string;
	/** Applications that already answered the questions, for the builder's quiet note. */
	answered: number;
	/** Where Back lands: the Screening questions section of the project's details. */
	backHref: string;
}
// #endregion

// #region Island
export default function ProjectQuestions(props: ProjectQuestionsProps): JSX.Element {
	const version = useSignal(props.updatedAt);

	async function save(fields: IntakeField[]): Promise<QuestionsSaveResult> {
		const res = await ProjectSidebarService.update(props.slug, {
			screeningQuestions: fields,
			expectedUpdatedAt: version.peek(),
		});
		if (!res.ok || !res.data) {
			return {
				error: res.errors?.form === STALE_SETUP_WRITE
					? `${STALE_SETUP_MESSAGE} Reload the page to see the latest questions.`
					: res.message ?? "Your questions did not save. Please try again.",
			};
		}
		version.value = res.data.setup.updatedAt;
		return { saved: res.data.setup.screeningQuestions ?? fields };
	}

	return (
		<div class="cat-ws">
			<div class="cat-ws__canvas" data-tab="edit">
				<QuestionsBuilder
					saved={props.questions}
					currency={props.currency}
					audience="freelancer"
					answered={props.answered}
					onSave={save}
					title="Screening questions"
					intro="What you need to know before you hire. Freelancers answer these when they apply, and a follow-up is asked only when an earlier answer calls for it. Changes wait for Save."
					backHref={props.backHref}
					backLabel="Back to the project"
				/>
			</div>
		</div>
	);
}
// #endregion
