import type { JSX } from "preact";
import { Icon } from "@projective/ui/icons";
import { intakeNodes, intakeSummary } from "@features/catalogue/core/intake-model.ts";
import type { ProjectSetup } from "../../types/projects-types.ts";
import { Note, Section } from "./setup-primitives.tsx";

/**
 * The questions page, `/projects/{slug}/questions`. Spelled here rather than taken from
 * `core/project-access.ts`, which is a server module (it reads the session) and must never reach an
 * island's bundle.
 */
function questionsHref(slug: string): string {
	return `/projects/${encodeURIComponent(slug)}/questions`;
}

/**
 * SetupQuestionsSection — the project's screening questions (Decision #779): what a freelancer answers
 * when they apply, the project-side twin of a listing's buyer questions. A secondary section, folded
 * until opened, because a project publishes without any.
 */

const SUMMARY_ID = "psu-questions-summary";

// #region Screening questions
/**
 * ScreeningQuestionsSection — the Screening questions section of Project setup.
 *
 * As the listing's Buyer questions section does, it reads the questions back (a count, how many are
 * required, how many are follow-ups, then every question each applicant is asked) and sends the owner to
 * the builder at `/projects/[slug]/questions`, where they are written and saved on their own.
 */
export function ScreeningQuestionsSection({ setup }: { setup: ProjectSetup }): JSX.Element {
	const fields = setup.screeningQuestions ?? [];
	const summary = intakeSummary(fields);
	const roots = intakeNodes(fields).filter((node) => node.parentId === null);
	return (
		<Section sectionKey="questions" title="Screening questions">
			<Note>
				Questions a freelancer answers when they apply. Their answers sit on the application, so you
				can compare people before you hire.
			</Note>
			<div class="psu-questions">
				<p class="psu-questions__summary" id={SUMMARY_ID}>
					{summary.length > 0
						? summary.join(" · ")
						: "No questions. Freelancers apply with a note."}
				</p>
				<a
					class="ui-button ui-button--neutral ui-button--outlined ui-button--size-sm psu-questions__link"
					href={questionsHref(setup.slug)}
					aria-describedby={SUMMARY_ID}
				>
					<span class="ui-button__icon">
						<Icon name="list" size="xs" />
					</span>
					<span class="ui-button__label">
						{fields.length > 0 ? "Edit screening questions" : "Add screening questions"}
					</span>
				</a>
			</div>
			{roots.length > 0 && (
				<ol class="psu-questions__digest" aria-label="Questions every applicant is asked">
					{roots.map((node) => (
						<li key={node.field.id} class="psu-questions__item">
							{node.field.label.trim() || "Untitled question"}
						</li>
					))}
				</ol>
			)}
		</Section>
	);
}
// #endregion
