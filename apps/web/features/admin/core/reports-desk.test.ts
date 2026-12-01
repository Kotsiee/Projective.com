import { assert, assertEquals } from "@std/assert";
import {
	authorLine,
	confirmLine,
	counterNoticeLines,
	effectSentence,
	evidenceLines,
	isListingClaim,
	isPreviewReport,
	noticeLines,
	penaltyStart,
	previewReportQueue,
	recordLine,
	REPORT_DESK_TABS,
	reportOrigin,
	reportTabCount,
	resolveProblem,
	strikesLine,
	takedownLine,
} from "./reports-desk.ts";

/*
 * The reviewer desk's model (T&S R3, Decision #632). The database orders the queue, refuses a
 * non-operator and writes the penalty; these pin what the desk says about a report and that the
 * resolve form refuses exactly what the route's Zod and `ops.resolve_report` refuse.
 */

const NOW = Date.parse("2026-11-30T12:00:00Z");
const queue = previewReportQueue("samples", NOW);
const [childSafety, harassment, finding, claim] = queue.items;

Deno.test("tabs: pending first, counts from the server", () => {
	assertEquals([...REPORT_DESK_TABS], ["pending", "actioned", "dismissed"]);
	assertEquals(reportTabCount("pending", queue.counts), 4);
	assertEquals(queue.counts.childSafety, 1);
});

Deno.test("the preview leads with its child-safety sample, and is recognised as a preview", () => {
	assertEquals(childSafety.reason, "child_safety");
	assert(queue.items.every(isPreviewReport));
	assertEquals(previewReportQueue("empty", NOW).items, []);
});

Deno.test("a row says where it came from, who wrote it and their record", () => {
	assertEquals(reportOrigin(harassment, NOW), "A person's report on a direct message · 5 h ago");
	assertEquals(
		reportOrigin(finding, NOW),
		"Split-contact detector finding on a direct message · 30 h ago",
	);
	assertEquals(authorLine(harassment), "@sample.freelancer · Sample Freelancer");
	assertEquals(
		recordLine(harassment),
		"Standing lowered by 2 points now · 1 active penalty · 3 refused messages in 30 days (phone)",
	);
	assertEquals(
		authorLine({ ...harassment, author: null }),
		"The author's account was erased; no penalty can be written.",
	);
});

Deno.test("evidence: a row's text, or a finding's categories, scores and ids", () => {
	assertEquals(evidenceLines(harassment)[0], {
		label: "Message",
		value: "A sample message the reporter flagged as threatening.",
	});
	const lines = evidenceLines(finding).map((l) => l.label);
	assertEquals(lines, ["Categories", "Scores", "Rows named"]);
});

Deno.test("resolve form: an outcome and notes are required; an actioned size sits inside the ceiling", () => {
	const max = { severity: 50, days: 730 };
	assertEquals(
		resolveProblem({ outcome: null, notes: "x", severity: null, days: null }, max),
		"Choose whether the report is upheld.",
	);
	assertEquals(
		resolveProblem({ outcome: "dismissed", notes: "  ", severity: null, days: null }, max),
		"Say what you found.",
	);
	assertEquals(
		resolveProblem({ outcome: "dismissed", notes: "ok", severity: 999, days: null }, max),
		null,
	);
	assertEquals(
		resolveProblem({ outcome: "actioned", notes: "ok", severity: 51, days: 30 }, max),
		"The size must be above 0 and at most 50 points.",
	);
	assertEquals(
		resolveProblem({ outcome: "actioned", notes: "ok", severity: 10, days: 731 }, max),
		"The lapse must be between 1 and 730 days.",
	);
	assertEquals(
		resolveProblem({ outcome: "actioned", notes: "ok", severity: 10, days: null }, max),
		null,
	);
});

Deno.test("the confirm step says what happens and who is told, never the reporter to the author", () => {
	const start = penaltyStart("harassment", queue.defaults);
	assertEquals(start, { severity: 10, days: 180 });
	assertEquals(
		effectSentence(20, null),
		"Lowers the author's Standing by 20 points, with no lapse.",
	);
	assertEquals(
		confirmLine({ outcome: "actioned", notes: "x", severity: 20, days: 90 }, harassment, start),
		"Action: Lowers the author's Standing by 20 points for 90 days. The author is told what was upheld, never who reported it.",
	);
	assertEquals(
		confirmLine({ outcome: "dismissed", notes: "x", severity: null, days: null }, finding, start),
		"Dismiss: no violation. Nobody is told.",
	);
});

// #region Copyright claims (MARKETPLACE SC8, Decision #496)
Deno.test("a copyright claim about a listing can take it down; nothing else can", () => {
	assert(isListingClaim(claim));
	assert(isListingClaim({ reason: "intellectual_property", subjectType: "service" }));
	assert(!isListingClaim({ reason: "intellectual_property", subjectType: "profile" }));
	assert(!isListingClaim(harassment));
});

Deno.test("a notice reads as who sent it, how to reach them, the work and the claim", () => {
	const lines = Object.fromEntries(noticeLines(claim).map((l) => [l.label, l.value]));
	assertEquals(lines.From, "Sample Rights Ltd");
	assertEquals(lines.Email, "claims@example.com");
	assertEquals(lines["The claim"], "The listing sells my illustrations as its own files.");
	assert(!("Seen at" in lines), "an empty field is left out");
	assertEquals(noticeLines(harassment), []);
});

Deno.test("the counter-notice and the hold read in one line each", () => {
	const lines = counterNoticeLines(claim).map((l) => l.label);
	assertEquals(lines, ["From", "Address", "Why", "Signed", "Sent"]);
	assertEquals(takedownLine(claim, NOW), "Taken down 2 days ago · the listing is paused");
	assertEquals(takedownLine(harassment, NOW), null);
});

Deno.test("the repeat counts name the person and the workspace (#496 (b), both)", () => {
	assertEquals(
		strikesLine(claim),
		"@sample.seller: 1 upheld claim · Sample Studio: 2 upheld claims",
	);
	assertEquals(
		strikesLine({ ...claim, strikes: { person: 0, workspace: null } }),
		"@sample.seller: 0 upheld claims",
	);
	assertEquals(strikesLine(harassment), null);
});
// #endregion
