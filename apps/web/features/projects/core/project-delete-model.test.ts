import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { deleteReplacesArchive } from "@projective/types/projects";
import { blockerSentence, confirmsTitle, fallbackFor } from "./project-delete-model.ts";

test("the typed name confirms only the project's own name, case and edge spaces aside", () => {
	assertEquals(confirmsTitle("  website REFRESH ", "Website refresh"), true);
	assertEquals(confirmsTitle("Website", "Website refresh"), false);
	assertEquals(confirmsTitle("", "  "), false);
});

test("a blocked delete hands over to Cancel only where Cancel settles something and is allowed", () => {
	assertEquals(fallbackFor("money", true), "cancel");
	assertEquals(fallbackFor("hires", true), "cancel");
	assertEquals(fallbackFor("money", false), "archive");
	assertEquals(fallbackFor("applicants", true), "archive");
	assertEquals(fallbackFor("reviews", true), "archive");
});

test("every blocker is explained", () => {
	for (const reason of ["bought_service", "money", "hires", "applicants", "reviews"] as const) {
		assertEquals(blockerSentence(reason).length > 20, true);
	}
});

test("a deletable draft offers Delete alone; anything further along keeps Cancel and Archive", () => {
	assertEquals(deleteReplacesArchive("project", "owner", "draft"), true);
	assertEquals(deleteReplacesArchive("project", "owner", "active"), false);
	assertEquals(deleteReplacesArchive("project", "owner", "completed"), false);
	assertEquals(deleteReplacesArchive("service", "client", "draft"), false);
	assertEquals(deleteReplacesArchive("project", "member", "draft"), false);
});
