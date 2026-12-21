import type { JSX } from "preact";
import { MetaLine, StatusDot, type StatusDotStatus } from "@projective/ui/display";
import { MoneyView } from "@projective/ui/display/money";
import { HintPopover } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import type {
	EscrowReadiness,
	PreviewRow,
	ProjectPreview,
} from "../../core/project-preview-model.ts";

/**
 * ProjectPreviewCard — the live preview's body (Decision #781), read top to bottom like a page of a
 * document: the engagement's identity, one line saying when it runs, then its work.
 *
 * The work takes the shape of the type. A **Task** is one block: the deliverable, its price and whether
 * it could go into escrow, with a short connected list only when it has a checklist. A **One-off** is a
 * summary: the one total, with its milestones listed under it once there are two. A **Pipeline** (and a
 * session's run) is a numbered stepper, one line of facts to a stage.
 *
 * Task and One-off stand on the tonal well the listing's live card uses, because each is one thing; the
 * stepper stands on the panel itself, since its rail is the shape. Nothing is bordered as a box
 * (§B.4). Type, currency and state are facts rather than controls, so they are text (§B.11). The
 * escrow rules sit behind the heading's "?", and the service fee inside the prices is stated once.
 */

// #region Shared parts
/** The figure, or the quiet words an unpriced row shows instead of a zero. */
function Figure(
	{ minor, currency, size = "body" }: {
		minor: number | null;
		currency: string;
		size?: "key" | "body";
	},
): JSX.Element {
	return (
		<span class="psu-flow__figure">
			{minor === null
				? <span class="psu-flow__unpriced">Not priced yet</span>
				: <MoneyView minor={minor} currency={currency} exact size={size} />}
		</span>
	);
}

/** A row's name, in the secondary ink while it is only a placeholder. */
function RowName({ row }: { row: PreviewRow }): JSX.Element {
	return <span class="psu-flow__name" data-empty={row.unnamed || undefined}>{row.name}</span>;
}

/** The one line of facts under a row. Clipped to a line; the whole of it is in the form beside it. */
function Cue({ text }: { text: string | null }): JSX.Element | null {
	return text === null ? null : <p class="psu-flow__cue">{text}</p>;
}

/** The service fee inside the figures above it; nothing while there is none to state. */
function FeeLine({ preview }: { preview: ProjectPreview }): JSX.Element | null {
	if (preview.feeCents === null) return null;
	return (
		<p class="psu-flow__fee">
			<span>{preview.perTicket ? "Prices are per ticket and include" : "Includes"}</span>
			<MoneyView
				minor={preview.feeCents}
				currency={preview.currency}
				exact
				size="micro"
				tone="fee"
			/>
			<span>service fee</span>
		</p>
	);
}
// #endregion

// #region Task
/** Each readiness as a dot that differs by shape as well as hue, and the words that say it. */
const READINESS: Record<EscrowReadiness, { dot: StatusDotStatus; label: string }> = {
	ready: { dot: "available", label: "Ready for escrow" },
	too_low: { dot: "tentative", label: "Priced too low to fund" },
	unpriced: { dot: "away", label: "Needs a price before escrow" },
};

function TaskBlock({ preview }: { preview: ProjectPreview }): JSX.Element {
	const row = preview.rows[0];
	const readiness = READINESS[row.readiness];
	return (
		<div class="psu-flow__block">
			<div class="psu-flow__head">
				<RowName row={row} />
				<Figure minor={row.cents} currency={preview.currency} size="key" />
			</div>
			<p class="psu-flow__status">
				<StatusDot status={readiness.dot} />
				{readiness.label}
			</p>
			<Cue text={row.cue} />
			<FeeLine preview={preview} />
			{preview.subtasks.length > 0 && (
				<ul class="psu-flow__subtasks" aria-label="Checklist">
					{preview.subtasks.map((task) => (
						<li class="psu-flow__subtask" key={task.id}>{task.text}</li>
					))}
				</ul>
			)}
		</div>
	);
}
// #endregion

// #region One-off
function OneOffBlock({ preview }: { preview: ProjectPreview }): JSX.Element {
	const { rows } = preview;
	const single = rows.length === 1 ? rows[0] : null;
	return (
		<div class="psu-flow__block">
			<div class="psu-flow__head">
				{single
					? <RowName row={single} />
					: (
						<span class="psu-flow__name" data-empty={rows.length === 0 || undefined}>
							{rows.length === 0 ? "No milestones yet" : `${rows.length} milestones`}
						</span>
					)}
				<Figure minor={preview.totalCents} currency={preview.currency} size="key" />
			</div>
			{single && <Cue text={single.cue} />}
			<FeeLine preview={preview} />
			{rows.length > 1 && (
				<ol class="psu-flow__milestones">
					{rows.map((row) => (
						<li class="psu-flow__milestone" key={row.id}>
							<div class="psu-flow__head">
								<RowName row={row} />
								{!row.personal && <Figure minor={row.cents} currency={preview.currency} />}
							</div>
							<Cue text={row.cue} />
						</li>
					))}
				</ol>
			)}
		</div>
	);
}
// #endregion

// #region Pipeline
function Stepper({ preview }: { preview: ProjectPreview }): JSX.Element {
	if (preview.rows.length === 0) {
		return <p class="psu-flow__empty">No {preview.heading.toLowerCase()} yet</p>;
	}
	return (
		<>
			<ol class="psu-flow__steps">
				{preview.rows.map((row) => (
					<li class="psu-flow__step" key={row.id}>
						<span class="psu-flow__marker" aria-hidden="true">{row.position}</span>
						<div class="psu-flow__body">
							<div class="psu-flow__head">
								<RowName row={row} />
								{!row.personal && <Figure minor={row.cents} currency={preview.currency} />}
							</div>
							<Cue text={row.cue} />
						</div>
					</li>
				))}
			</ol>
			<FeeLine preview={preview} />
		</>
	);
}
// #endregion

// #region Card
/** Props for {@link ProjectPreviewCard}. */
export interface ProjectPreviewCardProps {
	preview: ProjectPreview;
	/** Distinguishes the heading's id between the docked panel and the drawer, which can both be mounted. */
	idBase: string;
}

/** The live preview's three parts. */
export function ProjectPreviewCard({ preview, idBase }: ProjectPreviewCardProps): JSX.Element {
	const headingId = `psu-flow-${idBase}-h`;
	return (
		<>
			<header class="psu-live__identity">
				<p class="psu-live__title" data-empty={preview.title === "" || undefined}>
					{preview.title || "Untitled project"}
				</p>
				<MetaLine items={[preview.typeLabel, preview.currency]} />
				<MetaLine items={[preview.state]} />
			</header>

			<p class="psu-live__cadence">
				<Icon name={preview.cadence.icon} size="sm" aria-hidden />
				<span class="psu-live__cadence-text">{preview.cadence.text}</span>
			</p>

			<section class="psu-flow" aria-labelledby={headingId} data-variant={preview.variant}>
				<div class="psu-flow__titlerow">
					<h2 class="psu-flow__title" id={headingId}>{preview.heading}</h2>
					<HintPopover label="How escrow works" placement="bottom">
						{preview.escrowHint}
					</HintPopover>
				</div>
				{preview.variant === "task"
					? <TaskBlock preview={preview} />
					: preview.variant === "one_off"
					? <OneOffBlock preview={preview} />
					: <Stepper preview={preview} />}
			</section>
		</>
	);
}
// #endregion
