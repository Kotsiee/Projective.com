import type { IconName } from "@projective/ui/icons";
import { projectTypeOf, STAGE_SECTION_LABEL } from "../types/projects-types.ts";
import type { ProjectSetup, StageSetup } from "../types/projects-types.ts";
import {
	escrowPreviewOf,
	fundingLine,
	type PreviewStage,
	type PreviewVisibility,
} from "./escrow-preview-model.ts";

/**
 * project-preview-model — what the owner's live preview on `/projects/[slug]/details` shows (Decision
 * #781): who the engagement is, when it runs, and its stages in the shape its type gives them. Nothing
 * else: what publishing still needs is the Publish dialog's, the fees are the pricing section's and the
 * terms are the Contract section's.
 *
 * The figures are `escrow-preview-model.ts`'s, so the preview, the pricing section and the agreement
 * cannot disagree. Each is what the client funds, with the service fee in it (finance-model.md §1.1),
 * and {@link ProjectPreview.feeCents} is that fee, stated once beside them.
 */

// #region Types
/** Which layout the stages take: the type the owner picked, or a session's run of sittings. */
export type PreviewVariant = "task" | "one_off" | "pipeline" | "session";

/** Whether a stage could be put in escrow at its price as it stands. */
export type EscrowReadiness = "ready" | "too_low" | "unpriced";

/** One stage, milestone or sitting, as one scannable row. */
export interface PreviewRow {
	id: string;
	/** 1-based position, as the form numbers it. */
	position: number;
	name: string;
	/** Whether `name` is a placeholder rather than one the owner typed. */
	unnamed: boolean;
	/** What the client funds for it, service fee included; `null` while unpriced. */
	cents: number | null;
	/** A personal stage (Decision #779): it keeps its place and draws no figure. */
	personal: boolean;
	readiness: EscrowReadiness;
	/** How long it takes, when it is due and what it runs beside, or `null` when nothing is set. */
	cue: string | null;
}

/** The one line saying when the engagement runs. */
export interface PreviewCadence {
	icon: IconName;
	text: string;
}

/** The whole preview. */
export interface ProjectPreview {
	variant: PreviewVariant;
	/** The project's title; `""` while it has none. */
	title: string;
	/** "Task" · "One-off" · "Pipeline" · "Sessions". */
	typeLabel: string;
	currency: string;
	/** "Draft · Unlisted", "Draft · Public on Explore once published", or a live project's visibility. */
	state: string;
	cadence: PreviewCadence;
	/** What the stages are called here: "Deliverable" on a Task, else the form's own section name. */
	heading: string;
	rows: PreviewRow[];
	/** The checklist of a Task's one deliverable; empty on every other type. */
	subtasks: { id: string; text: string }[];
	/** What the client funds across every priced row; `null` while none is priced. */
	totalCents: number | null;
	/** The service fees inside {@link totalCents}; `null` while there is none to state. */
	feeCents: number | null;
	/** A pipeline's prices are per ticket. */
	perTicket: boolean;
	/** How the money is held and released, behind the heading's "?". */
	escrowHint: string;
}
// #endregion

// #region Dates
const MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
] as const;

/** A stored `YYYY-MM-DD…` as its parts, or `null` when it is not one. */
function dateParts(value: string): { day: number; month: string; year: number } | null {
	const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
	if (Number.isNaN(date.getTime())) return null;
	return { day: date.getUTCDate(), month: MONTHS[date.getUTCMonth()], year: date.getUTCFullYear() };
}

/** "12 Jan 2027", the same on the server and in every browser. */
export function dateLabel(value: string): string {
	const at = dateParts(value);
	return at ? `${at.day} ${at.month} ${at.year}` : value;
}

/** The first and last due date as one phrase, naming the year once when they share it. */
function dueRange(dates: readonly string[]): string {
	const sorted = [...dates].sort();
	const first = sorted[0];
	const last = sorted[sorted.length - 1];
	if (first.slice(0, 10) === last.slice(0, 10)) return `Due ${dateLabel(first)}`;
	const from = dateParts(first);
	const to = dateParts(last);
	const start = from && to && from.year === to.year
		? `${from.day} ${from.month}`
		: dateLabel(first);
	return `Due ${start} – ${dateLabel(last)}`;
}
// #endregion

// #region Cues
/** "1 day" · "3 days". */
function days(n: number): string {
	return `${n} day${n === 1 ? "" : "s"}`;
}

/**
 * Where a stage starts relative to another, or `null` when it simply follows the one above it, which
 * the numbering already says.
 */
function orderCue(
	stage: StageSetup,
	row: PreviewStage,
	stages: readonly StageSetup[],
): string | null {
	if (row.alongside !== null) return `Alongside stage ${row.alongside}`;
	if (stage.dependency !== "sequential" || row.position === 1) return null;
	const named = stage.startsWithId === null
		? -1
		: stages.findIndex((s) => s.id === stage.startsWithId);
	const after = named === -1 ? row.position - 1 : named + 1;
	if (stage.delayDays > 0) return `Starts ${days(stage.delayDays)} after stage ${after}`;
	if (stage.delayDays < 0) return `Starts ${days(-stage.delayDays)} before stage ${after} ends`;
	return after === row.position - 1 ? null : `After stage ${after}`;
}

function readinessOf(row: PreviewStage): EscrowReadiness {
	if (row.priceCents === null) return "unpriced";
	return row.belowMinimum === null ? "ready" : "too_low";
}

/** What an unnamed row is called: the noun the form uses, numbered. */
const ROW_NOUN: Record<PreviewVariant, string> = {
	task: "Stage",
	one_off: "Milestone",
	pipeline: "Stage",
	session: "Session",
};
// #endregion

// #region Projection
/** Where the engagement sits, as one short clause. */
export function previewState(v: PreviewVisibility): string {
	const target = v.target === "public"
		? "Public on Explore"
		: v.target === "invite_only"
		? "Invite only"
		: "Unlisted";
	if (!v.draft) return target;
	return v.target === "unlisted" ? "Draft · Unlisted" : `Draft · ${target} once published`;
}

const TIMELINE_WORD: Record<ProjectSetup["rules"]["timelinePreset"], string> = {
	sequential: "Sequential",
	simultaneous: "Simultaneous",
	staggered: "Staggered",
	custom: "Custom timing",
};

/**
 * When the engagement runs. A pipeline has no end date, so it is ongoing, with the Timeline term from
 * Terms & visibility once there are two stages for it to order; fixed work reads its due dates; a
 * session counts its sittings.
 */
function cadenceOf(setup: ProjectSetup, variant: PreviewVariant): PreviewCadence {
	if (variant === "pipeline") {
		const order = setup.stages.length > 1 ? TIMELINE_WORD[setup.rules.timelinePreset] : undefined;
		return { icon: "repeat", text: order ? `Ongoing · ${order}` : "Ongoing" };
	}
	if (variant === "session") {
		const n = setup.stages.length;
		return {
			icon: "calendar",
			text: n === 0 ? "No sessions yet" : `${n} session${n === 1 ? "" : "s"}`,
		};
	}
	const source = variant === "task" ? setup.stages.slice(0, 1) : setup.stages;
	const dates = source.map((s) => s.deliveryDate).filter((d): d is string => Boolean(d));
	return { icon: "calendar", text: dates.length === 0 ? "No fixed date" : dueRange(dates) };
}

const ESCROW_HINT =
	"Nobody starts a stage until its money is held in escrow, and you release it by approving the work. Every price has the service fee in it.";
const SESSION_HINT =
	"Each sitting is held when its slot is confirmed and released after a 24-hour review window. Every price has the service fee in it.";

/** Project a configuration into its preview. */
export function projectPreviewOf(setup: ProjectSetup): ProjectPreview {
	const money = escrowPreviewOf(setup);
	const variant: PreviewVariant = projectTypeOf(setup.format, setup.structure) ?? "session";
	const noun = ROW_NOUN[variant];

	const rows = money.stages.map((row): PreviewRow => {
		const stage = setup.stages.find((s) => s.id === row.id);
		const personal = row.funding === "personal";
		const readiness = readinessOf(row);
		const due = variant === "one_off" && money.stages.length > 1 && row.deliveryDate
			? `Due ${dateLabel(row.deliveryDate)}`
			: null;
		const cue = [
			personal ? fundingLine(row) : null,
			stage?.milestone.trim() || null,
			due,
			stage && variant === "pipeline" ? orderCue(stage, row, setup.stages) : null,
			// A Task says this beside its dot instead.
			readiness === "too_low" && variant !== "task" ? "Priced too low to fund" : null,
		].filter(Boolean).join(" · ");
		return {
			id: row.id,
			position: row.position,
			name: row.name || `${noun} ${row.position}`,
			unnamed: row.name === "",
			cents: row.buyerCents,
			personal,
			readiness,
			cue: cue || null,
		};
	});

	const tasks = variant === "task" ? setup.stages[0]?.tasks ?? [] : [];

	return {
		variant,
		title: money.title,
		typeLabel: money.typeLabel ?? "Sessions",
		currency: money.currency,
		state: previewState(money.visibility),
		cadence: cadenceOf(setup, variant),
		heading: variant === "task" ? "Deliverable" : STAGE_SECTION_LABEL[setup.format],
		rows,
		subtasks: tasks.map((t) => ({ id: t.id, text: t.text })),
		totalCents: money.totalCents,
		feeCents: money.clientFeeTotalCents || null,
		perTicket: money.perTicket,
		escrowHint: money.session ? SESSION_HINT : ESCROW_HINT,
	};
}
// #endregion
