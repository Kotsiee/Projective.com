import { assert, assertEquals } from "@std/assert";
import type { BoardCard, BoardWorkloadReport } from "../types/projects-types.ts";
import {
	canRaiseWorkload,
	canSendWorkloadReport,
	forceWorkloadReport,
	suggestedWorkloadDefault,
	workloadCountdown,
	workloadReportFacts,
	workloadReportSentence,
} from "./workload-report-model.ts";
import { test } from "@projective/testing";

const NOW = Date.parse("2026-11-28T12:00:00Z");

const OPEN: BoardWorkloadReport = {
	reportId: "00000000-0000-4000-8000-000000000001",
	status: "open",
	hiddenUntil: "2026-11-30T06:00:00Z",
	claimedIntensity: 1,
	reportedIntensity: 2,
	reason: "Two research rounds.",
	resolvedAt: null,
	viewerIsReporter: false,
	viewerCanAnswer: true,
};

/** Only the fields the model reads. */
function card(over: Partial<BoardCard> = {}): BoardCard {
	return {
		status: "in_progress",
		workload: 1,
		escrowHeld: true,
		personal: false,
		frozen: false,
		canReportWorkload: true,
		workloadReport: null,
		...over,
	} as BoardCard;
}

test("the countdown reads hours and minutes left, ending now once passed", () => {
	assertEquals(workloadCountdown("2026-11-30T06:00:00Z", NOW), "42h 0m left");
	assertEquals(workloadCountdown("2026-11-28T12:30:00Z", NOW), "30m left");
	assertEquals(workloadCountdown("2026-11-28T11:00:00Z", NOW), "ending now");
	assertEquals(workloadCountdown(null, NOW), null);
});

test("an open report's facts are tabular figures and a fixed UTC end; a closed one says how it ended", () => {
	const facts = workloadReportFacts(OPEN, 1, NOW);
	assertEquals(facts[0], "Workload report");
	assert(facts.slice(1).every((f) => typeof f === "object" && f.tabular === true));
	assertEquals(facts.map((f) => typeof f === "string" ? f : f.text), [
		"Workload report",
		"W_i 1",
		"suggested 2",
		"42h 0m left",
		"until 30 Nov, 06:00 UTC",
	]);
	const adjusted = workloadReportFacts({ ...OPEN, status: "adjusted", hiddenUntil: null }, 2, NOW);
	assertEquals(adjusted.map((f) => typeof f === "string" ? f : f.text), [
		"W_i raised in answer to a workload report",
		"now 2",
	]);
});

test("the sentence speaks to the reporter or the answering reviewer, and to nobody once closed", () => {
	assert(
		workloadReportSentence({ ...OPEN, viewerIsReporter: true, viewerCanAnswer: false })?.startsWith(
			"Work is paused until",
		),
	);
	assert(workloadReportSentence(OPEN)?.startsWith("Work is paused. Raise the W_i"));
	assertEquals(workloadReportSentence({ ...OPEN, viewerCanAnswer: false }), null);
	assertEquals(workloadReportSentence({ ...OPEN, status: "expired_penalized" }), null);
});

test("the dialogs' commits follow the doors' rules", () => {
	assertEquals(suggestedWorkloadDefault(1), 1.5);
	assertEquals(suggestedWorkloadDefault(99.9), 99.99);
	assertEquals(
		canSendWorkloadReport({ reason: " why ", suggested: null, current: 1, busy: false }),
		true,
	);
	assertEquals(
		canSendWorkloadReport({ reason: "   ", suggested: null, current: 1, busy: false }),
		false,
	);
	assertEquals(
		canSendWorkloadReport({ reason: "why", suggested: 1, current: 1, busy: false }),
		false,
	);
	assertEquals(
		canSendWorkloadReport({ reason: "x".repeat(2001), suggested: 2, current: 1, busy: false }),
		false,
	);
	assertEquals(
		canSendWorkloadReport({ reason: "why", suggested: 2, current: 1, busy: true }),
		false,
	);
	assertEquals(canRaiseWorkload({ next: 1.5, current: 1, busy: false }), true);
	assertEquals(canRaiseWorkload({ next: 1, current: 1, busy: false }), false);
	assertEquals(canRaiseWorkload({ next: null, current: 1, busy: false }), false);
});

test("the dev axis forces the report: none, open as reporter or client, adjusted, lapsed", () => {
	const base = card({ workloadReport: OPEN, status: "reported_hidden" });
	assertEquals(forceWorkloadReport(base, "auto", NOW), base);
	assertEquals(forceWorkloadReport(base, undefined, NOW), base);
	assertEquals(forceWorkloadReport(base, "none", NOW).workloadReport, null);

	const reporter = forceWorkloadReport(card(), "open_as_reporter", NOW);
	assertEquals([reporter.status, reporter.frozen, reporter.canReportWorkload], [
		"reported_hidden",
		true,
		false,
	]);
	assertEquals([
		reporter.workloadReport?.viewerIsReporter,
		reporter.workloadReport?.viewerCanAnswer,
	], [true, false]);
	const client = forceWorkloadReport(card(), "open_as_client", NOW);
	assertEquals([client.workloadReport?.viewerIsReporter, client.workloadReport?.viewerCanAnswer], [
		false,
		true,
	]);
	assert(Date.parse(client.workloadReport?.hiddenUntil ?? "") > NOW);

	const adjusted = forceWorkloadReport(card({ status: "reported_hidden" }), "adjusted", NOW);
	assertEquals([
		adjusted.status,
		adjusted.workloadReport?.status,
		adjusted.workloadReport?.hiddenUntil,
	], [
		"in_progress",
		"adjusted",
		null,
	]);
	const lapsedUnfunded = forceWorkloadReport(
		card({ status: "reported_hidden", escrowHeld: false }),
		"lapsed",
		NOW,
	);
	assertEquals([lapsedUnfunded.status, lapsedUnfunded.workloadReport?.status], [
		"todo",
		"expired_penalized",
	]);
});
