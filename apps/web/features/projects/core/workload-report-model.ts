import type { DevWorkloadReport } from "@web/utils/dev-seam.ts";
import {
	type BoardCard,
	type BoardWorkloadReport,
	formatIntensity,
	raisesWorkload,
	resumedTicketStatus,
	WORKLOAD_REPORT_REASON_MAX,
	WORKLOAD_REPORT_WINDOW_HOURS,
	type WorkloadReportStatus,
} from "../types/projects-types.ts";

/**
 * workload-report-model — what the ticket view says about a workload report and what it offers
 * (PM-WP5a; PRODUCT_SPEC §Dispute Mechanism: Workload Intensity Reporting). Pure: the card's
 * `workloadReport` and `canReportWorkload` are the server's answers (live from the database, stub from
 * the doors' own predicates), and the doors ask again either way. This decides only the words, the
 * countdown and whether a dialog's commit may be pressed.
 *
 * @module
 */

/**
 * One fact on the report's `MetaLine` — the shape of `MetaLineEntry`, restated so this pure module (and
 * its test) need not load the display barrel, which imports CSS.
 */
export type WorkloadFact = string | { text: string; tabular?: boolean };

// #region Words
/** How a report reads once it is closed, as the line's first fact. */
export const WORKLOAD_REPORT_STATUS_TEXT: Readonly<Record<WorkloadReportStatus, string>> = {
	open: "Workload report",
	adjusted: "W_i raised in answer to a workload report",
	expired_penalized: "Workload report lapsed unanswered",
	acknowledged: "Workload report closed when the ticket was settled",
	dismissed_bad_faith: "Workload report dismissed",
};

/** "31h 20m left" until the window ends; "ending now" once it has passed. `null` without a window. */
export function workloadCountdown(untilIso: string | null, nowMs: number): string | null {
	if (!untilIso) return null;
	const until = Date.parse(untilIso);
	if (!Number.isFinite(until)) return null;
	const minutes = Math.floor((until - nowMs) / 60_000);
	if (minutes <= 0) return "ending now";
	const hours = Math.floor(minutes / 60);
	const rest = minutes % 60;
	return hours > 0 ? `${hours}h ${rest}m left` : `${rest}m left`;
}

/** The window's end as a short UTC time ("30 Nov, 06:00 UTC"), so the countdown has a fixed point. */
function windowEnd(untilIso: string): string | null {
	const at = new Date(untilIso);
	if (Number.isNaN(at.getTime())) return null;
	const day = at.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
	const time = at.toLocaleTimeString("en-GB", {
		hour: "2-digit",
		minute: "2-digit",
		timeZone: "UTC",
	});
	return `${day}, ${time} UTC`;
}

/**
 * The line's facts: what the report says, then for an open one the countdown and its fixed end. Every
 * figure is tabular.
 */
export function workloadReportFacts(
	report: BoardWorkloadReport,
	workload: number,
	nowMs: number,
): WorkloadFact[] {
	const out: WorkloadFact[] = [WORKLOAD_REPORT_STATUS_TEXT[report.status]];
	if (report.status === "open") {
		out.push({
			text: `W_i ${formatIntensity(report.claimedIntensity ?? workload)}`,
			tabular: true,
		});
		if (report.reportedIntensity !== null) {
			out.push({ text: `suggested ${formatIntensity(report.reportedIntensity)}`, tabular: true });
		}
		const left = workloadCountdown(report.hiddenUntil, nowMs);
		if (left) out.push({ text: left, tabular: true });
		const end = report.hiddenUntil ? windowEnd(report.hiddenUntil) : null;
		if (end) out.push({ text: `until ${end}`, tabular: true });
	} else if (report.status === "adjusted") {
		out.push({ text: `now ${formatIntensity(workload)}`, tabular: true });
	} else if (report.status === "expired_penalized") {
		out.push({ text: `work resumed at ${formatIntensity(workload)}`, tabular: true });
	}
	return out;
}

/** The one sentence under an open report, for whoever is reading it; `null` when there is nothing to say. */
export function workloadReportSentence(report: BoardWorkloadReport): string | null {
	if (report.status !== "open") return null;
	if (report.viewerIsReporter) {
		return "Work is paused until the client raises the W_i or the window ends. The client keeps every settlement meanwhile.";
	}
	if (report.viewerCanAnswer) {
		return "Work is paused. Raise the W_i to resume it; if the window ends unanswered, the work resumes at the current W_i and both sides are penalised.";
	}
	return null;
}
// #endregion

// #region Dialog rules
/** The suggestion the file dialog opens on: half a unit above the current $W_i$. */
export function suggestedWorkloadDefault(current: number): number {
	return Math.min(99.99, Math.round((current + 0.5) * 100) / 100);
}

/** Whether the file dialog's **Report** may be pressed. */
export function canSendWorkloadReport(input: {
	reason: string;
	suggested: number | null;
	current: number;
	busy: boolean;
}): boolean {
	const reason = input.reason.trim();
	if (input.busy || reason.length === 0 || reason.length > WORKLOAD_REPORT_REASON_MAX) return false;
	return input.suggested === null || raisesWorkload(input.current, input.suggested);
}

/** Whether the answer dialog's **Raise W_i** may be pressed. */
export function canRaiseWorkload(
	input: { next: number | null; current: number; busy: boolean },
): boolean {
	return !input.busy && input.next !== null && raisesWorkload(input.current, input.next);
}
// #endregion

// #region Dev Context Switcher
const DEV_REPORT_ID = "00000000-0000-4000-8000-00000000dead";
const HOUR = 3_600_000;

/**
 * The card the ticket view's workload-report surfaces read under the `workloadReport` dev axis — the
 * report line, the menu's Report workload, the two dialogs and the submit gate; the header keeps the
 * server card's status Tag. `auto` (or absent) is the server's card; `none` strips the report; the
 * others force the suspended ticket's state as its reporter or its client sees it, or how a report
 * ended. Client-side only: the doors ask the database, so answering a forced report the database does
 * not hold is refused there.
 */
export function forceWorkloadReport(
	card: BoardCard,
	forced: DevWorkloadReport | undefined,
	nowMs: number,
): BoardCard {
	if (!forced || forced === "auto") return card;
	if (forced === "none") return { ...card, workloadReport: null };
	const base: BoardWorkloadReport = {
		reportId: card.workloadReport?.reportId ?? DEV_REPORT_ID,
		status: "open",
		hiddenUntil: new Date(nowMs + (WORKLOAD_REPORT_WINDOW_HOURS - 17) * HOUR).toISOString(),
		claimedIntensity: card.workload > 0 ? card.workload : null,
		reportedIntensity: card.workload > 0 ? Math.min(99.99, card.workload + 1) : null,
		reason: card.workloadReport?.reason ??
			"The brief asks for two rounds of research the W_i does not count.",
		resolvedAt: null,
		viewerIsReporter: false,
		viewerCanAnswer: false,
	};
	if (forced === "open_as_reporter" || forced === "open_as_client") {
		return {
			...card,
			status: "reported_hidden",
			frozen: true,
			canReportWorkload: false,
			workloadReport: {
				...base,
				viewerIsReporter: forced === "open_as_reporter",
				viewerCanAnswer: forced === "open_as_client",
			},
		};
	}
	const resumed = resumedTicketStatus({
		escrowHeld: card.escrowHeld,
		personal: card.personal === true,
	});
	return {
		...card,
		status: card.status === "reported_hidden" ? resumed : card.status,
		frozen: false,
		workloadReport: {
			...base,
			status: forced === "adjusted" ? "adjusted" : "expired_penalized",
			hiddenUntil: null,
			resolvedAt: new Date(nowMs - HOUR).toISOString(),
		},
	};
}
// #endregion
