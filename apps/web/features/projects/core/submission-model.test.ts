import { assert, assertEquals } from "@std/assert";
import type {
	SubmissionNodeKind,
	SubmissionStatus,
	SubmissionTreeNode,
} from "@projective/types/projects";
import { revisionIsFree } from "@projective/types/projects";
import {
	acceptsText,
	ancestorKeys,
	childNodesAt,
	deliveryRefusal,
	nodeAt,
	nodeKindLabel,
	nodeShowsChildCards,
	pathKey,
	revisionAllowanceLabel,
	statusLabel,
	statusTone,
	submissionHref,
	submissionsBase,
} from "./submission-model.ts";
import { test } from "@projective/testing";

/**
 * The Submissions explorer's pure model, pinned. It owns no transitions — those live in the action
 * state machine (`submission-access.ts`, pinned in its own test) and in `review_submission` — but it
 * owns every word and colour a review state is shown with, and the addresses a deep link resolves.
 * A wrong label here tells a freelancer their work was accepted when it was returned.
 */

// #region Fixtures
const STATUSES: SubmissionStatus[] = ["draft", "pending_review", "revision_requested", "accepted"];

function node(
	segment: string,
	kind: SubmissionNodeKind,
	children: SubmissionTreeNode[] = [],
): SubmissionTreeNode {
	return { segment, kind, label: segment, fileCount: 0, children };
}

const TREE: SubmissionTreeNode[] = [
	node("discovery", "stage", [
		node("juno", "submitter", [
			node("v1", "unit", [node("assets", "dir")]),
		]),
	]),
	node("delivery", "stage"),
];
// #endregion

// #region Review-state vocabulary
test("every review state has its own label", () => {
	assertEquals(STATUSES.map(statusLabel), [
		"Draft",
		"Pending review",
		"Revision requested",
		"Accepted",
	]);
	assertEquals(new Set(STATUSES.map(statusLabel)).size, STATUSES.length);
});

test("every review state has its semantic tone", () => {
	assertEquals(STATUSES.map(statusTone), ["muted", "warning", "danger", "success"]);
});

test("a state outside the vocabulary reads as Draft, never as a verdict", () => {
	const stray = "revisions_requested" as SubmissionStatus;
	assertEquals(statusLabel(stray), "Draft");
	assertEquals(statusTone(stray), "muted");
});

test("node kinds are named for the reader, unknown kinds as folders", () => {
	const kinds: SubmissionNodeKind[] = ["stage", "submitter", "unit", "dir"];
	assertEquals(kinds.map(nodeKindLabel), ["Stage", "Freelancer", "Submission", "Folder"]);
});
// #endregion

// #region Addresses
test("the channel scope nests under its channel; the project scope is the ledger", () => {
	assertEquals(submissionsBase("channel", "prj-1", "stg-2"), "/projects/prj-1/stg-2/submissions");
	assertEquals(submissionsBase("project", "prj-1", "stg-2"), "/projects/prj-1/submissions");
});

test("a channel scope with no channel falls back to the project ledger", () => {
	assertEquals(submissionsBase("channel", "prj-1", null), "/projects/prj-1/submissions");
	assertEquals(submissionsBase("channel", "prj-1"), "/projects/prj-1/submissions");
	assertEquals(submissionsBase("channel", "prj-1", ""), "/projects/prj-1/submissions");
});

test("every segment is percent-encoded, so a path cannot escape its base", () => {
	assertEquals(submissionsBase("channel", "a/b", "c d"), "/projects/a%2Fb/c%20d/submissions");
	const base = "/projects/prj-1/submissions";
	assertEquals(submissionHref(base, []), base);
	assertEquals(submissionHref(base, ["juno", "v1"]), `${base}/juno/v1`);
	assertEquals(submissionHref(base, ["../x", "a b"]), `${base}/..%2Fx/a%20b`);
});

test("path keys and the ancestor chain, root-first", () => {
	assertEquals(pathKey([]), "");
	assertEquals(pathKey(["a", "b"]), "a/b");
	assertEquals(ancestorKeys([]), []);
	assertEquals(ancestorKeys(["a", "b", "c"]), ["a", "a/b", "a/b/c"]);
});
// #endregion

// #region Tree navigation
test("the scope root resolves to no node, and its children are the roots", () => {
	assertEquals(nodeAt(TREE, []), null);
	assertEquals(childNodesAt(TREE, []).map((n) => n.segment), ["discovery", "delivery"]);
});

test("a full path resolves to its node", () => {
	assertEquals(nodeAt(TREE, ["discovery", "juno", "v1"])?.kind, "unit");
	assertEquals(nodeAt(TREE, ["discovery", "juno", "v1", "assets"])?.kind, "dir");
});

test("an unknown segment degrades to the deepest matched node", () => {
	assertEquals(nodeAt(TREE, ["discovery", "juno", "nope", "v1"])?.segment, "juno");
	assertEquals(nodeAt(TREE, ["nope"]), null);
	assertEquals(nodeAt([], ["discovery"]), null);
});

test("an empty container has no child nodes", () => {
	assertEquals(childNodesAt(TREE, ["delivery"]), []);
});

test("containers drill into cards; a submission and its folders show files", () => {
	assert(nodeShowsChildCards(null));
	assert(nodeShowsChildCards(node("s", "stage")));
	assert(nodeShowsChildCards(node("f", "submitter")));
	assert(!nodeShowsChildCards(node("u", "unit")));
	assert(!nodeShowsChildCards(node("d", "dir")));
});
// #endregion

// #region Revision allotment (Decision #167)
const terms = (used: number, allowed: number | null, priceMinor: number | null) => ({
	used,
	allowed,
	priceMinor,
});

test("a round is free while the allotment is unlimited, unused, or extra rounds cost nothing", () => {
	assert(revisionIsFree(terms(9, null, null)));
	assert(revisionIsFree(terms(1, 2, 12000)));
	assert(revisionIsFree(terms(2, 2, 0)));
	assert(!revisionIsFree(terms(2, 2, 12000)));
	assert(!revisionIsFree(terms(0, 0, null)), "0 included rounds and none for sale is exhausted");
});

test("the allotment line counts free rounds and is absent when unlimited", () => {
	assertEquals(revisionAllowanceLabel(terms(1, 2, 12000)), "1 of 2 free revisions used");
	assertEquals(revisionAllowanceLabel(terms(1, 1, 12000)), "1 of 1 free revision used");
	assertEquals(revisionAllowanceLabel(terms(3, 2, 0)), "2 of 2 free revisions used");
	assertEquals(revisionAllowanceLabel(terms(4, null, null)), null);
});
// #endregion

// #region Accepted file types (#799)
test("a stage says what it takes, and one that takes anything says nothing", () => {
	assertEquals(acceptsText([]), null);
	assertEquals(acceptsText(["image", "pdf"]), "This stage accepts Images · .pdf");
	assertEquals(
		acceptsText([".a", ".b", ".c", ".d", ".e", ".f", ".g", ".h"]),
		"This stage accepts .a · .b · .c · .d · .e · .f and 2 more",
	);
});

test("a file the stage would refuse is refused as it is chosen, with what it does take", () => {
	const doc = { ext: "docx", category: "Document" as const, source: "supabase" };
	assertEquals(deliveryRefusal(["image", ".pdf"], doc), "This stage accepts Images · .pdf.");
	assertEquals(deliveryRefusal(["doc/text"], doc), null);
	assertEquals(deliveryRefusal([], doc), null);
});

test("an extension the wire cut short is left to the review door", () => {
	const cut = { ext: "excalidrawli", category: "Other" as const, source: "supabase" };
	assertEquals(deliveryRefusal([".excalidrawlib"], cut), null);
	assertEquals(deliveryRefusal([".fig"], cut), "This stage accepts .fig.");
});
// #endregion
