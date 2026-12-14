import { assert, assertEquals } from "@std/assert";
import type { BoardCard } from "@projective/types/projects";
import { ProjectBackendService } from "./ProjectBackendService.ts";
import { WORKLOAD_REPORT_REFUSAL } from "./live-workload-report.ts";
import { resetWriteStore } from "./write-store.ts";
import type { ReadActor } from "../read-actor.ts";
import { test } from "@projective/testing";

/**
 * The workload report on the stub path (PM-WP5a): the service applies the filing and answering doors'
 * own preconditions (`canFileWorkloadReport`, `canAnswerWorkloadReport`) and refuses with the live
 * path's refusal shapes (`WORKLOAD_REPORT_REFUSAL`), so the stub never offers or accepts what
 * `projects.file_workload_report` and `projects.answer_workload_report` refuse. The doors themselves are
 * proven by `supabase/probes/workload_report_lifecycle.sql`.
 */

const ALICE: ReadActor = { userId: "u-alice", contextId: "", contextType: "personal" };
const ANON: ReadActor = { userId: "", contextId: "", contextType: "personal" };
/** A fixture engagement ALICE works as its provider: an in-progress ticket she may report. */
const PROVIDER_PROJECT = "prj-ghnkqoopo4";
const WORKED = `${PROVIDER_PROJECT}-t15`;
/** A fixture engagement ALICE is the client of, with the frozen card's open report. */
const CLIENT_PROJECT = "prj-8mzxqqn6w8";
const FROZEN = `${CLIENT_PROJECT}-t5`;

async function cardOf(projectId: string, id: string): Promise<BoardCard> {
	const board = await ProjectBackendService.board({ projectId, view: "stages" }, ALICE);
	const card = board.data?.page.cards.find((c) => c.id === id);
	assert(card, `${id} is on the board`);
	return card;
}

test("workload report (stub): the assignee files, the ticket is suspended, and the board reads it back", async () => {
	resetWriteStore();
	const before = await cardOf(PROVIDER_PROJECT, WORKED);
	assertEquals([before.status, before.canReportWorkload], ["in_progress", true]);

	const res = await ProjectBackendService.fileWorkloadReport({
		action: "file",
		projectId: PROVIDER_PROJECT,
		ticketId: WORKED,
		reason: "Two research rounds the W_i does not count.",
		suggestedIntensity: before.workload + 1,
	}, ALICE);
	assert(res.ok && res.data, res.message);
	const card = res.data.card;
	assertEquals([card.status, card.frozen, card.canReportWorkload], [
		"reported_hidden",
		true,
		false,
	]);
	assertEquals(card.workloadReport?.status, "open");
	assertEquals(card.workloadReport?.viewerIsReporter, true);
	assertEquals(card.workloadReport?.viewerCanAnswer, false);
	assertEquals(card.workloadReport?.reportedIntensity, before.workload + 1);
	assert(
		card.workloadReport?.hiddenUntil && Date.parse(card.workloadReport.hiddenUntil) > Date.now(),
	);

	const reread = await cardOf(PROVIDER_PROJECT, WORKED);
	assertEquals([reread.status, reread.workloadReport?.status], ["reported_hidden", "open"]);
});

test("workload report (stub): a second report on an open one is refused as the door refuses it", async () => {
	resetWriteStore();
	const input = {
		action: "file" as const,
		projectId: PROVIDER_PROJECT,
		ticketId: WORKED,
		reason: "Too low.",
	};
	assert((await ProjectBackendService.fileWorkloadReport(input, ALICE)).ok);
	const again = await ProjectBackendService.fileWorkloadReport(input, ALICE);
	assertEquals([again.ok, again.status, again.message], [
		false,
		WORKLOAD_REPORT_REFUSAL.alreadyOpen.status,
		WORKLOAD_REPORT_REFUSAL.alreadyOpen.message,
	]);
});

test("workload report (stub): a suggestion that does not raise W_i is refused before anything is written", async () => {
	resetWriteStore();
	const before = await cardOf(PROVIDER_PROJECT, WORKED);
	const res = await ProjectBackendService.fileWorkloadReport({
		action: "file",
		projectId: PROVIDER_PROJECT,
		ticketId: WORKED,
		reason: "Too low.",
		suggestedIntensity: before.workload,
	}, ALICE);
	assertEquals([res.ok, res.status, res.errors?.suggestedIntensity], [false, 422, "invalid"]);
	assertEquals((await cardOf(PROVIDER_PROJECT, WORKED)).status, "in_progress");
});

test("workload report (stub): the client cannot file; the client answers by raising W_i, and the work resumes", async () => {
	resetWriteStore();
	const frozen = await cardOf(CLIENT_PROJECT, FROZEN);
	assertEquals([frozen.status, frozen.canReportWorkload], ["reported_hidden", false]);
	const report = frozen.workloadReport;
	assert(report && report.status === "open" && report.viewerCanAnswer && !report.viewerIsReporter);

	const filed = await ProjectBackendService.fileWorkloadReport({
		action: "file",
		projectId: CLIENT_PROJECT,
		ticketId: FROZEN,
		reason: "Not mine to file.",
	}, ALICE);
	assertEquals([filed.ok, filed.status], [false, WORKLOAD_REPORT_REFUSAL.alreadyOpen.status]);

	const low = await ProjectBackendService.answerWorkloadReport({
		action: "answer",
		projectId: CLIENT_PROJECT,
		ticketId: FROZEN,
		reportId: report.reportId,
		newIntensity: frozen.workload,
	}, ALICE);
	assertEquals([low.ok, low.status, low.errors?.newIntensity], [false, 422, "invalid"]);

	const res = await ProjectBackendService.answerWorkloadReport({
		action: "answer",
		projectId: CLIENT_PROJECT,
		ticketId: FROZEN,
		reportId: report.reportId,
		newIntensity: frozen.workload + 1,
	}, ALICE);
	assert(res.ok && res.data, res.message);
	const card = res.data.card;
	assertEquals(card.workloadReport?.status, "adjusted");
	assertEquals([card.workload, card.frozen], [frozen.workload + 1, false]);
	assert(card.status === "in_progress" || card.status === "todo", `resumed to ${card.status}`);

	const again = await ProjectBackendService.answerWorkloadReport({
		action: "answer",
		projectId: CLIENT_PROJECT,
		ticketId: FROZEN,
		reportId: report.reportId,
		newIntensity: frozen.workload + 2,
	}, ALICE);
	assertEquals([again.ok, again.status], [false, WORKLOAD_REPORT_REFUSAL.notOpen.status]);
});

test("workload report: an anonymous caller is refused before any write", async () => {
	resetWriteStore();
	const filed = await ProjectBackendService.fileWorkloadReport({
		action: "file",
		projectId: PROVIDER_PROJECT,
		ticketId: WORKED,
		reason: "Too low.",
	}, ANON);
	const answered = await ProjectBackendService.answerWorkloadReport({
		action: "answer",
		projectId: CLIENT_PROJECT,
		ticketId: FROZEN,
		reportId: "00000000-0000-4000-8000-000000000001",
		newIntensity: 2,
	}, ANON);
	assertEquals([filed.status, answered.status], [401, 401]);
	assertEquals((await cardOf(PROVIDER_PROJECT, WORKED)).status, "in_progress");
});
