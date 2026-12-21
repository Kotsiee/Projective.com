import type { EntityView, ProjectStage, ProjectViewExtra } from "@projective/types/explore";
import { toMinorUnits } from "@projective/types/finance";
import type { PriceAmount } from "@features/explore/core/pricing.ts";
import type { LaneLedgerRow } from "../components/lane-parts.tsx";

/**
 * View feature — the pure projections behind the Projects archetype (`/view/[id]?type=projects`).
 *
 * Every figure the project's three regions print — the hero's meta line, the lane's ledger, the
 * body's details ledger, and the transactional block below the frame breakpoint — is derived here
 * and nowhere else, so the desktop lane and the phone apply-bar cannot quote the brief differently
 * (§D.7.4 applied to the data, not only to the layout). No JSX, no side effects (SSR == island).
 */

// #region Currency
/**
 * The currency a project's ticket prices are quoted in.
 *
 * `TicketPrice.min`/`max` are MAJOR units in the project's own currency, which the live read carries as
 * `finance.currency`. This constant is only the fallback for a payload without one — the SAME fallback
 * `StageProgressLedger` applies, so the lane figure and the stage ledger cannot label one number two
 * ways.
 */
export const PROJECT_CURRENCY = "USD";

/** The currency this project's ticket prices are quoted in. */
export function projectCurrency(project: ProjectViewExtra): string {
	return project.finance.currency ?? PROJECT_CURRENCY;
}
// #endregion

// #region Headline price
/**
 * The project's headline figure — the per-ticket price across every stage.
 *
 * A Pipeline spans a RANGE (the cheapest stage's floor to the dearest's ceiling); the lane shows the
 * floor with `isFloor` set, exactly as the service lane does for a pipeline service, and the stage
 * ledger prints each stage's own figure where there is room to explain what moves it. A One-Off
 * collapses to one fixed amount and is announced as such — prefixing it with "From" would invent an
 * open-ended cost the client never offered.
 */
export function projectTicketPrice(
	project: ProjectViewExtra,
): { amount: PriceAmount | null; fallback: string; unit: string; isFloor: boolean } {
	const { ticketPrice } = project.finance;
	const hasFigure = Number.isFinite(ticketPrice.min) && ticketPrice.min > 0;
	return {
		amount: hasFigure
			? {
				minor: toMinorUnits(ticketPrice.min, projectCurrency(project)) ?? 0,
				currency: projectCurrency(project),
			}
			: null,
		fallback: ticketPrice.label || "Price on application",
		unit: "ticket",
		isFloor: ticketPrice.max > ticketPrice.min,
	};
}
// #endregion

// #region Details ledger
/**
 * The body's "Project details" rows — classification-tailored (§8 Decision #44: no generic
 * Client / Current-stage / Engagement cells). A Pipeline adds its live stage and its stage count; both
 * shapes carry the open-seat position.
 *
 * The ticket price is deliberately NOT here: it is the offer's headline figure and the offer has one
 * home (§D.7.3) — the lane on desktop, the apply bar below the frame breakpoint.
 */
export function projectDetailRows(view: EntityView, project: ProjectViewExtra): LaneLedgerRow[] {
	const isPipeline = project.classification === "pipeline";
	const rows: LaneLedgerRow[] = [{ label: "Project type", value: project.classificationLabel }];
	if (isPipeline && project.stage) rows.push({ label: "Current stage", value: project.stage });
	if (isPipeline) rows.push({ label: "Stages", value: `${project.stages.length}` });
	const seats = seatPosition(project);
	rows.push({ label: "Open seats", value: seats.counted ? `${seats.value} open` : seats.value });
	if (view.item.type === "projects" && view.item.org) {
		rows.push({ label: "Posted by", value: view.item.org });
	}
	return rows;
}

/** The lane's summary ledger — the same facts, condensed to what a decision needs at a glance. */
export function projectLaneRows(project: ProjectViewExtra): LaneLedgerRow[] {
	const isPipeline = project.classification === "pipeline";
	const rows: LaneLedgerRow[] = [];
	if (isPipeline && project.stage) {
		const active = project.stages.find((s) => s.status === "active");
		rows.push({
			label: "Stage",
			value: active ? `${active.index} of ${project.stages.length}` : project.stage,
			note: active ? active.name : undefined,
		});
	}
	const seats = seatPosition(project);
	rows.push({
		label: "Open seats",
		value: seats.value,
		note: !isPipeline || seats.stages === 0
			? undefined
			: seats.stages === 1
			? "on 1 stage"
			: `across ${seats.stages} stages`,
	});
	rows.push({ label: "Type", value: project.classificationLabel });
	return rows;
}

/**
 * The project's open seats, the one reading both ledgers print: "Any number" while a stage without a
 * limit is taking people on, "3 of 7" over the limited stages otherwise, and "None" when no stage takes
 * applications. `stages` is how many stages the reading covers, so a finished stage is never counted.
 */
function seatPosition(
	project: ProjectViewExtra,
): { value: string; counted: boolean; stages: number } {
	const { unlimitedSeats, openSeats, totalSeats } = project.finance;
	if (unlimitedSeats) {
		const open = project.stages.filter((s) => s.unlimitedSeats || s.openSeats > 0);
		return { value: "Any number", counted: false, stages: open.length };
	}
	if (totalSeats <= 0) return { value: "None", counted: false, stages: 0 };
	return {
		value: `${openSeats} of ${totalSeats}`,
		counted: true,
		stages: project.stages.filter((s) => s.seatsTotal > 0).length,
	};
}

/** What one stage says about its seats; `null` when it offers none (settled, closed or personal). */
export function stageSeatWords(stage: ProjectStage): string | null {
	if (stage.unlimitedSeats) return "Open to any number of people";
	if (stage.seatsTotal <= 0) return null;
	return `${stage.openSeats} of ${stage.seatsTotal} ${
		stage.seatsTotal === 1 ? "seat" : "seats"
	} open`;
}
// #endregion

// #region Roles
/**
 * The roles the brief is hiring for, as plain strings for a `MetaLine` — metadata, never chips
 * (§B.11.2). Deduped case-insensitively so "Frontend" and "frontend" do not print twice.
 */
export function projectRoles(view: EntityView): string[] {
	if (view.item.type !== "projects") return [];
	const seen = new Set<string>();
	return view.item.roles.filter((role) => {
		const key = role.trim().toLowerCase();
		if (!key || seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}
// #endregion

// #region Headings
/** The section heading above the stage ledger: a run of stages, or a single delivery. */
export function projectStagesHeading(project: ProjectViewExtra): string {
	return project.classification === "pipeline" ? "Stages" : "Delivery";
}
// #endregion
