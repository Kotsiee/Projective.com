import { assert, assertEquals } from "@std/assert";
import type { SubmissionTreeNode } from "@projective/types/projects";
import { findSubmissionPage } from "./submissions-fixtures.ts";
import { ProjectBackendService } from "./ProjectBackendService.ts";
import { resetWriteStore } from "./write-store.ts";
import type { ReadActor } from "../read-actor.ts";
import { test } from "@projective/testing";

/**
 * The stub twin of the Submissions read keeps the live rules (PM-WP9; Decision #338, rulings P5 (d)
 * and P7): a tree addressed by `stg-…` slug, handle and number, a path that resolves whole or is a 404,
 * and no draft in a reviewer's tree.
 */

const PROJECT = "prj-8mzxqqn6w8";
const ALICE: ReadActor = { userId: "u-alice", contextId: "", contextType: "personal" };

function walk(
	nodes: readonly SubmissionTreeNode[],
	prefix: string[] = [],
): [string[], SubmissionTreeNode][] {
	return nodes.flatMap((n) => [
		[[...prefix, n.segment], n] as [string[], SubmissionTreeNode],
		...walk(n.children, [...prefix, n.segment]),
	]);
}

test("stub: the project tree's stages are stg- slugs, its units are numbers, and no segment is a uuid", () => {
	const page = findSubmissionPage({ projectId: PROJECT, asFreelancer: false });
	assert(page);
	assert(page.tree.length > 0);
	for (const stage of page.tree) assert(stage.segment.startsWith("stg-"), stage.segment);
	const units = walk(page.tree).filter(([, n]) => n.kind === "unit");
	assert(units.length > 0);
	for (const [path, unit] of units) assert(/^\d+$/.test(unit.segment), path.join("/"));
	for (const [path] of walk(page.tree)) {
		for (const segment of path) assertEquals(/^[0-9a-f]{8}-/.test(segment), false, path.join("/"));
	}
});

test("stub: numbers are unique on a stage, and a unit keeps its number in the freelancer's view", () => {
	const full = findSubmissionPage({ projectId: PROJECT, asFreelancer: false });
	const own = findSubmissionPage({ projectId: PROJECT, asFreelancer: true });
	assert(full && own);
	for (const stage of full.tree) {
		const numbers = walk(stage.children).filter(([, n]) => n.kind === "unit").map(([, n]) =>
			n.segment
		);
		assertEquals(new Set(numbers).size, numbers.length, stage.segment);
	}
	const ownNumbers = new Map(
		own.tree.map((s) => [
			s.segment,
			walk(s.children).filter(([, n]) => n.kind === "unit")
				.map(([, n]) => n.segment),
		]),
	);
	const fullNumbers = new Map(
		full.tree.map((s) => [
			s.segment,
			walk(s.children).filter(([, n]) => n.kind === "unit")
				.map(([, n]) => n.segment),
		]),
	);
	for (const [stage, numbers] of ownNumbers) {
		for (const number of numbers.filter((n) => fullNumbers.get(stage)?.includes(n) ?? false)) {
			assert(fullNumbers.get(stage)?.includes(number), `${stage}/${number}`);
		}
	}
});

test("stub: a reviewer's tree holds no draft; the freelancer's own view does", () => {
	const full = findSubmissionPage({ projectId: PROJECT, asFreelancer: false });
	const own = findSubmissionPage({ projectId: PROJECT, asFreelancer: true });
	assert(full && own);
	const statuses = (nodes: readonly SubmissionTreeNode[]) => walk(nodes).map(([, n]) => n.status);
	assertEquals(statuses(full.tree).includes("draft"), false);
	assert(
		statuses(own.tree).includes("draft"),
		"the fixture corpus carries the freelancer's own drafts",
	);
});

test("stub: a unit's address resolves, its row id is not its address, and the stage id rides beside it", () => {
	const root = findSubmissionPage({ projectId: PROJECT, asFreelancer: false });
	assert(root);
	const [path] = walk(root.tree).find(([, n]) => n.kind === "unit")!;
	const page = findSubmissionPage({ projectId: PROJECT, asFreelancer: false, path });
	assert(page?.activeUnit);
	assertEquals(page.path, path);
	assertEquals(page.activeUnit.path, path);
	assert(page.activeUnit.id !== path[path.length - 1], "the id is not the number");
	assert(page.stageId, "the stage the path is inside");
});

test("stub: an unknown trailing segment and a uuid segment are 404s, through the service too", async () => {
	resetWriteStore();
	const root = findSubmissionPage({ projectId: PROJECT, asFreelancer: false });
	assert(root);
	const [path] = walk(root.tree).find(([, n]) => n.kind === "unit")!;
	assertEquals(findSubmissionPage({ projectId: PROJECT, path: [...path, "nope-nope"] }), null);
	assertEquals(
		findSubmissionPage({ projectId: PROJECT, path: [root.tree[0].segment, "nobody"] }),
		null,
	);
	assertEquals(
		findSubmissionPage({ projectId: PROJECT, path: ["7a010c3d-0a24-4910-a512-71b47c30fc63"] }),
		null,
	);
	const res = await ProjectBackendService.submissions(
		{ projectId: PROJECT, path: [...path, "nope-nope"] },
		ALICE,
	);
	assertEquals([res.ok, res.status], [false, 404]);
});

test("stub: a page carries the file types its own stage takes, and none where no stage is open (#799)", async () => {
	resetWriteStore();
	const page = async (path: string[]) => {
		const res = await ProjectBackendService.submissions({ projectId: PROJECT, path }, ALICE);
		assert(res.ok && res.data);
		return res.data.page;
	};
	const setup = await ProjectBackendService.setup(PROJECT, ALICE);
	assert(setup.ok && setup.data);
	const root = await page([]);
	assertEquals([root.stageId, root.acceptedKinds], [null, []]);

	const kinds = new Map(setup.data.setup.stages.map((s) => [s.id, s.allowedFileKinds]));
	let restricted = 0;
	for (const node of root.tree) {
		const at = await page([node.segment]);
		assert(at.stageId);
		assertEquals(at.acceptedKinds, kinds.get(at.stageId), node.label);
		if (at.acceptedKinds.length > 0) restricted++;
	}
	assert(restricted > 0, "no fixture stage lists its file types");
});
