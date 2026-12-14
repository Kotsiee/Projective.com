import { assertEquals } from "@std/assert";
import { matchSkillLabels } from "./skill-match.ts";
import { test } from "@projective/testing";

const TAXONOMY = ["Brand identity", "Design systems", "Figma", "Motion design", "UX", "Web design"];

test("matchSkillLabels ranks a prefix over a word start over a substring", () => {
	assertEquals(matchSkillLabels(TAXONOMY, "des"), [
		"Design systems",
		"Motion design",
		"Web design",
	]);
	assertEquals(matchSkillLabels(TAXONOMY, "ign"), [
		"Design systems",
		"Motion design",
		"Web design",
	]);
	assertEquals(matchSkillLabels(TAXONOMY, "ident"), ["Brand identity"]);
});

test("matchSkillLabels ignores case and surrounding space", () => {
	assertEquals(matchSkillLabels(TAXONOMY, "  FIG "), ["Figma"]);
});

test("matchSkillLabels offers nothing for an empty query and caps the answer", () => {
	assertEquals(matchSkillLabels(TAXONOMY, "   "), []);
	assertEquals(matchSkillLabels(TAXONOMY, "e", 2).length, 2);
});
