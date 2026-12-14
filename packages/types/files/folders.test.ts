import { assertEquals } from "@std/assert";
import {
	AssetFolderSchema,
	driveAddressOf,
	entityMountOf,
	entitySharedLabel,
	FolderColor,
	isMountPath,
} from "./folders.ts";
import { CreateFolderSchema, SetFolderColorSchema } from "./upload.ts";
import { test } from "@projective/testing";

const CONNECTION = "c0a8012e-0000-4000-8000-000000000001";

test("driveAddressOf reads a connection and its opaque folder ids", () => {
	assertEquals(driveAddressOf(["drives", CONNECTION]), { connectionId: CONNECTION, folderIds: [] });
	assertEquals(driveAddressOf(["drives", CONNECTION, "F1", "F2"]), {
		connectionId: CONNECTION,
		folderIds: ["F1", "F2"],
	});
});

test("driveAddressOf leaves a library folder called drives alone", () => {
	assertEquals(driveAddressOf(["drives"]), null);
	assertEquals(driveAddressOf(["drives", "Client work"]), null);
	assertEquals(driveAddressOf([CONNECTION]), null);
	assertEquals(driveAddressOf(undefined), null);
});

test("a folder colour is one lower-case hex value, as the database's check holds it", () => {
	assertEquals(FolderColor.safeParse("#3b82f6").success, true);
	for (const bad of ["#3B82F6", "#fff", "3b82f6", "blue", "#3b82f6; x"]) {
		assertEquals(FolderColor.safeParse(bad).success, false);
	}
});

test("a colour is set or cleared, and a folder with none reads as null", () => {
	assertEquals(SetFolderColorSchema.safeParse({ folderId: "f", color: null }).success, true);
	assertEquals(SetFolderColorSchema.safeParse({ folderId: "f", color: "#123456" }).success, true);
	assertEquals(SetFolderColorSchema.safeParse({ folderId: "f" }).success, false);
	assertEquals(AssetFolderSchema.shape.color.parse(undefined), null);
});

test("a new folder may carry a colour from birth, and only a real one", () => {
	const folder = { name: "Brand", parentId: null, ownerType: "user", ownerId: "u-1" };
	assertEquals(CreateFolderSchema.safeParse(folder).success, true);
	assertEquals(CreateFolderSchema.safeParse({ ...folder, color: "#22a06b" }).success, true);
	assertEquals(CreateFolderSchema.safeParse({ ...folder, color: "green" }).success, false);
});

test("isMountPath recognises a mounted engagement only by its leading segment", () => {
	assertEquals(isMountPath(["mnt-prj-abc", "stage"]), true);
	assertEquals(isMountPath(["folder", "mnt-prj-abc"]), false);
	assertEquals(isMountPath([]), false);
});

test("entityMountOf reads a console drive's two mounts and leaves the library alone", () => {
	assertEquals(entityMountOf(["mnt-projects"]), { kind: "projects" });
	assertEquals(entityMountOf(["mnt-projects", "mnt-prj-abc"]), {
		kind: "project",
		projectSlug: "prj-abc",
		nodePath: [],
	});
	assertEquals(entityMountOf(["mnt-projects", "mnt-prj-abc", "stg-1", "u"]), {
		kind: "project",
		projectSlug: "prj-abc",
		nodePath: ["stg-1", "u"],
	});
	assertEquals(entityMountOf(["mnt-shared"]), { kind: "shared" });
	assertEquals(entityMountOf([]), null);
	assertEquals(entityMountOf(undefined), null);
	assertEquals(entityMountOf(["Brand", "mnt-shared"]), null);
	// A library folder named like an engagement mount keeps its own address on a console drive.
	assertEquals(entityMountOf(["mnt-prj-abc"]), null);
});

test("entityMountOf answers unknown for a mount address that names nothing", () => {
	assertEquals(entityMountOf(["mnt-shared", "x"]), { kind: "unknown" });
	assertEquals(entityMountOf(["mnt-projects", "Brand"]), { kind: "unknown" });
	assertEquals(entityMountOf(["mnt-projects", "mnt-"]), { kind: "unknown" });
	assertEquals(entitySharedLabel("Atelier Nova"), "Shared with Atelier Nova");
});
