import type { JSX } from "preact";
import { Button, Checkbox, FormControl, Select } from "@projective/ui/fields";
import type { Option } from "@projective/ui/fields";
import {
	type LinkSourceFile,
	type LinkSourcePipeline,
	type LinkSourceTicket,
	MAX_CARRIED_FILES,
	toggleCarriedFile,
} from "../types/projects-types.ts";

/**
 * ProjectCreateLinkSection — the create modal's optional "Link to an existing pipeline" disclosure
 * (Decision #678; PRODUCT_SPEC §Project Creation → Linked projects).
 *
 * Progressive disclosure: one quiet toggle under a hairline, rendered only when the creator reviews at
 * least one running pipeline (the modal decides), and open from the start when the modal came from a
 * ticket. Inside, a pipeline select and — once one is chosen — a ticket select that defaults to
 * "Project level". The pre-fill action fills only the fields still empty, so nothing typed is lost.
 *
 * A peer, not a child: the line under the toggle says so, because "link" is easy to read as "nest".
 *
 * A ticket link with files on the ticket adds **Files to share** (Decision #679): one checkbox per
 * file, none ticked, because the new team sees only what the client chooses to hand over. A ticked file
 * is shared by reference, never copied, and at most {@link MAX_CARRIED_FILES} travel.
 */

// #region Vocabulary
/** The ticket select's value for a link to the pipeline alone. Never a `tkt-` slug. */
export const PROJECT_LEVEL = "project-level";

const BODY_ID = "pjc-link-body";
const HINT =
	"The new project stays separate: its own team, escrow and chat. The pipeline's team doesn't see it.";
const FILES_HINT = "Only the files you tick are shared with the new project's team.";
// #endregion

/** Props for {@link ProjectCreateLinkSection}. */
export interface ProjectCreateLinkSectionProps {
	pipelines: readonly LinkSourcePipeline[];
	tickets: readonly LinkSourceTicket[];
	/** Whether the disclosure is open. */
	open: boolean;
	/** The modal opened from a ticket: the section is open and has no toggle to close it. */
	preset: boolean;
	/** The chosen pipeline's slug, or `""`. */
	pipeline: string;
	/** The chosen ticket's slug, or {@link PROJECT_LEVEL}. */
	ticket: string;
	/** The tickets of a newly chosen pipeline are on their way. */
	loadingTickets: boolean;
	/** Whether "Use the ticket's title and brief" would change anything. */
	canPrefill: boolean;
	/** A refusal of the link, in the door's words. */
	error?: string;
	/** The linked ticket's files, offered to share with the new project. Empty hides the group. */
	files: readonly LinkSourceFile[];
	/** The `files.items` ids ticked to share. */
	carried: readonly string[];
	/** A refusal of the files, in the door's words. */
	filesError?: string;
	onCarryChange: (ids: string[]) => void;
	onToggle: () => void;
	onPipelineChange: (slug: string) => void;
	onTicketChange: (slug: string) => void;
	onPrefill: () => void;
}

export function ProjectCreateLinkSection(props: ProjectCreateLinkSectionProps): JSX.Element {
	const pipelineOptions: Option[] = props.pipelines.map((p) => ({
		value: p.slug,
		label: p.title,
		description: [p.workspaceLabel, p.personal ? "Personal" : null].filter(Boolean).join(" · ") ||
			undefined,
	}));
	const ticketOptions: Option[] = [
		{ value: PROJECT_LEVEL, label: "Project level (no specific ticket)" },
		...props.tickets.map((t) => ({ value: t.slug, label: t.title })),
	];

	return (
		<section class="pjc__link" aria-label="Link to an existing pipeline">
			{props.preset ? <p class="pjc__link-label">Linked to an existing pipeline</p> : (
				<button
					type="button"
					class="pjc__link-toggle"
					aria-expanded={props.open}
					aria-controls={BODY_ID}
					onClick={props.onToggle}
				>
					<span>Link to an existing pipeline</span>
					<span class="pjc__link-optional">Optional</span>
				</button>
			)}
			{props.open && (
				<div id={BODY_ID} class="pjc__link-body">
					<p class="pjc__link-hint">{HINT}</p>
					<div class="pjc__field">
						<FormControl
							label="Pipeline"
							status={props.error ? "invalid" : "default"}
							error={props.error}
						>
							{({ id, describedBy }) => (
								<Select
									id={id}
									aria-describedby={describedBy}
									options={pipelineOptions}
									value={props.pipeline}
									onValueChange={(next) => props.onPipelineChange(next ?? "")}
									placeholder="Choose a pipeline"
									filter={pipelineOptions.length > 8}
									showClear={!props.preset}
									status={props.error ? "invalid" : "default"}
									fluid
								/>
							)}
						</FormControl>
					</div>
					{props.pipeline && (
						<div class="pjc__field">
							<FormControl label="Ticket">
								{({ id, describedBy }) => (
									<Select
										id={id}
										aria-describedby={describedBy}
										options={ticketOptions}
										value={props.ticket}
										onValueChange={(next) => props.onTicketChange(next || PROJECT_LEVEL)}
										filter={ticketOptions.length > 8}
										disabled={props.loadingTickets}
										fluid
									/>
								)}
							</FormControl>
							{props.canPrefill && (
								<Button
									variant="link"
									size="sm"
									class="pjc__link-prefill"
									label="Use the ticket's title and brief"
									onClick={props.onPrefill}
								/>
							)}
						</div>
					)}
					{props.pipeline && props.ticket !== PROJECT_LEVEL && props.files.length > 0 && (
						<CarryFiles
							files={props.files}
							carried={props.carried}
							error={props.filesError}
							onChange={props.onCarryChange}
						/>
					)}
				</div>
			)}
		</section>
	);
}

// #region Files to share
/**
 * The ticket's files as one group of checkboxes. At the cap, the unticked rows go inert and the count
 * says why, rather than a tick that silently does nothing.
 */
function CarryFiles(
	props: {
		files: readonly LinkSourceFile[];
		carried: readonly string[];
		error?: string;
		onChange: (ids: string[]) => void;
	},
): JSX.Element {
	const full = props.carried.length >= MAX_CARRIED_FILES;
	return (
		<fieldset class="pjc__carry" aria-describedby={`${BODY_ID}-files-hint`}>
			<legend class="pjc__carry-legend">
				Files to share
				<span class="pjc__link-optional">
					{props.carried.length > 0
						? `${props.carried.length} of ${Math.min(props.files.length, MAX_CARRIED_FILES)}`
						: "Optional"}
				</span>
			</legend>
			<p id={`${BODY_ID}-files-hint`} class="pjc__link-hint">
				{FILES_HINT}
				{props.files.length > MAX_CARRIED_FILES ? ` Up to ${MAX_CARRIED_FILES}.` : ""}
			</p>
			<ul class="pjc__carry-list">
				{props.files.map((file) => {
					const ticked = props.carried.includes(file.id);
					return (
						<li key={file.id} class="pjc__carry-row">
							<Checkbox
								value={ticked}
								label={file.name}
								disabled={!ticked && full}
								status={props.error ? "invalid" : "default"}
								size="sm"
								class="pjc__carry-check"
								onValueChange={(next) =>
									props.onChange(toggleCarriedFile(props.files, props.carried, file.id, !!next))}
							/>
							<span class="pjc__carry-meta">{file.sizeLabel}</span>
						</li>
					);
				})}
			</ul>
			{props.error && <p class="pjc__carry-error" role="alert">{props.error}</p>}
		</fieldset>
	);
}
// #endregion
