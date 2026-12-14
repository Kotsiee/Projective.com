import { assertEquals } from "@std/assert";
import { AssetFolderSchema, AssetTreeNodeSchema } from "@projective/types/files";
import {
	entityMountNodes,
	mountCrumbs,
	type MountedProject,
	projectMountFolder,
	rollupByProject,
} from "./entity-mounts.ts";
import { test } from "@projective/testing";

const OWNER = {
	ownerType: "team" as const,
	ownerId: "213dc9f8-3ad7-4f35-ac4b-baa674bf48b3",
	name: "Atelier Nova",
};
const BASE = "/teams/atelier-nova/files";

function project(slug: string, fileCount: number, sizeBytes = 0): MountedProject {
	return {
		slug,
		title: `Title ${slug}`,
		fileCount,
		sizeBytes,
		createdAt: "2026-11-01T00:00:00Z",
		updatedAt: "2026-12-01T00:00:00Z",
	};
}

test("the drive mounts Project files then Shared with the entity, each counted for the viewer", () => {
	const [projects, shared] = entityMountNodes(OWNER, [project("prj-a", 3), project("prj-b", 2)], 4);
	assertEquals(projects.segment, "mnt-projects");
	assertEquals(projects.nodeKind, "projects");
	assertEquals(projects.label, "Project files");
	assertEquals(projects.fileCount, 5);
	assertEquals(projects.readOnly, true);
	assertEquals(projects.children.map((n) => [n.segment, n.nodeKind, n.fileCount, n.readOnly]), [
		["mnt-prj-a", "project", 3, true],
		["mnt-prj-b", "project", 2, true],
	]);
	assertEquals(shared.segment, "mnt-shared");
	assertEquals(shared.nodeKind, "shared");
	assertEquals(shared.label, "Shared with Atelier Nova");
	assertEquals(shared.fileCount, 4);
	assertEquals(shared.children, []);
	for (const node of [projects, shared]) {
		assertEquals(AssetTreeNodeSchema.safeParse(node).success, true);
	}
});

test("an entity with no engagements still mounts both roots, empty", () => {
	const nodes = entityMountNodes(OWNER, [], 0);
	assertEquals(nodes.map((n) => [n.segment, n.fileCount, n.children.length]), [
		["mnt-projects", 0, 0],
		["mnt-shared", 0, 0],
	]);
});

test("an engagement is a read-only folder card that opens its mount segment", () => {
	const folder = projectMountFolder(project("prj-a", 3, 2048), OWNER);
	assertEquals(AssetFolderSchema.safeParse(folder).success, true);
	assertEquals(folder.id, "mnt-prj-a");
	assertEquals(folder.externalFolderId, "mnt-prj-a");
	assertEquals(folder.path, ["mnt-projects"]);
	assertEquals(folder.canManage, false);
	assertEquals(folder.shareSlug, null);
	assertEquals([folder.itemCount, folder.sizeBytes, folder.sizeLabel], [3, 2048, "2.0 KB"]);
});

test("the trail to a mount addresses the console route through ?path=", () => {
	assertEquals(mountCrumbs(BASE, OWNER, { kind: "shared" }), [
		{ id: null, label: "Atelier Nova", href: BASE },
		{ id: "mnt-shared", label: "Shared with Atelier Nova", href: `${BASE}?path=mnt-shared` },
	]);
	assertEquals(
		mountCrumbs(BASE, OWNER, { kind: "project", slug: "prj-a", title: "Brand refresh" }),
		[
			{ id: null, label: "Atelier Nova", href: BASE },
			{ id: "mnt-projects", label: "Project files", href: `${BASE}?path=mnt-projects` },
			{ id: "mnt-prj-a", label: "Brand refresh", href: `${BASE}?path=mnt-projects/mnt-prj-a` },
		],
	);
	assertEquals(mountCrumbs(BASE, OWNER, { kind: "projects" }).length, 2);
});

test("files roll up by the project their storage path is anchored on", () => {
	const rolled = rollupByProject([
		{ storage_path: "p1/a.png", size_bytes: 10 },
		{ storage_path: "p1/stage/b.pdf", size_bytes: 5 },
		{ storage_path: "p2/c.txt", size_bytes: -1 },
		{ storage_path: "", size_bytes: 9 },
	]);
	assertEquals(rolled.get("p1"), { fileCount: 2, sizeBytes: 15 });
	assertEquals(rolled.get("p2"), { fileCount: 1, sizeBytes: 0 });
	assertEquals(rolled.size, 2);
});
