import { assert, assertEquals } from "@std/assert";
import {
	canonicalTags,
	matchSuggestions,
	restingSuggestions,
	type TagEntry,
	tagLabel,
	textScore,
} from "./tag-suggest.ts";
import { purposeContext, PURPOSES, skillBoost, SKILLS } from "./onboarding-data.ts";

const values = (entries: readonly TagEntry[]) => entries.map((e) => e.value);
const LIMIT = { max: 5, limit: 6 };

Deno.test("resting: with no context the taxonomy's own order, capped", () => {
	assertEquals(values(restingSuggestions(PURPOSES, { selected: [] }, 6)), [
		"find-work",
		"hire-talent",
		"build-team",
		"sell-services",
		"manage-projects",
		"explore",
	]);
});

Deno.test("resting: a client's intent leads with the hiring purposes", () => {
	const top = values(
		restingSuggestions(PURPOSES, { selected: [], ...purposeContext("client") }, 6),
	);
	assertEquals(top, [
		"hire-talent",
		"build-team",
		"manage-projects",
		"book-experts",
		"buy-assets",
		"explore",
	]);
});

Deno.test("resting: a freelancer's intent leads with the earning purposes", () => {
	const top = values(
		restingSuggestions(PURPOSES, { selected: [], ...purposeContext("freelancer") }, 6),
	);
	assertEquals(top[0], "find-work");
	assert(top.includes("sell-services") && top.includes("sell-assets"));
	assert(!top.includes("hire-talent"), "a freelancer is not offered hiring first");
	assertEquals(
		values(restingSuggestions(PURPOSES, { selected: [], ...purposeContext("freelancer") }, 20)).at(
			-1,
		),
		"buy-assets",
	);
});

Deno.test("resting: the chosen are never offered and their pairs rank up", () => {
	const top = values(restingSuggestions(SKILLS, { selected: ["ui-design"] }, 6));
	assert(!top.includes("ui-design"));
	assertEquals(top.slice(0, 4).sort(), [
		"design-systems",
		"frontend",
		"prototyping",
		"ux-research",
	]);
});

Deno.test("resting: the purposes chosen on step 1.3 seed the skills step", () => {
	const boost = skillBoost(["sell-assets"]);
	assertEquals(boost, ["illustration", "3d", "motion", "brand"]);
	const top = values(restingSuggestions(SKILLS, { selected: [], boost }, 6));
	assertEquals(top.slice(0, 4).sort(), ["3d", "brand", "illustration", "motion"]);
});

Deno.test("text score: a label prefix beats a word prefix beats a keyword beats a substring", () => {
	const entry: TagEntry = { value: "x", label: "Brand & Identity", keywords: ["logo"] };
	assertEquals(textScore(entry, "bra"), 3);
	assertEquals(textScore(entry, "iden"), 2);
	assertEquals(textScore(entry, "log"), 2);
	assertEquals(textScore(entry, "dent"), 1);
	assertEquals(textScore(entry, "zzz"), 0);
	assertEquals(textScore(entry, "  "), 0);
});

Deno.test("match: the typed text leads when it is new, then the best matches", () => {
	const out = matchSuggestions(SKILLS, "d", { selected: [] }, LIMIT);
	assertEquals(out[0], "d");
	assert(out.length <= 1 + LIMIT.limit);
	assertEquals(out[1], "data", "a label prefix ranks first");
});

Deno.test("match: no free-text row when an entry or a chosen tag already reads that way", () => {
	assertEquals(
		matchSuggestions(PURPOSES, "hire talent", { selected: [] }, LIMIT)[0],
		"hire-talent",
	);
	assert(!matchSuggestions(SKILLS, "logo", { selected: ["Logo"] }, LIMIT).includes("logo"));
});

Deno.test("match: what is chosen pulls its pairs ahead of equal text matches", () => {
	const plain = matchSuggestions(SKILLS, "ux", { selected: [] }, LIMIT);
	const paired = matchSuggestions(SKILLS, "ux", { selected: ["copywriting"] }, LIMIT);
	assertEquals(plain.slice(0, 3), ["ux", "ux-research", "ux-writing"]);
	assertEquals(paired.slice(0, 3), ["ux", "ux-writing", "ux-research"]);
	const designed = matchSuggestions(SKILLS, "design", { selected: [] }, LIMIT);
	assert(
		designed.indexOf("design-systems") < designed.indexOf("ui-design"),
		"a label prefix leads",
	);
});

Deno.test("match: chosen entries are excluded, and nothing is offered at the cap", () => {
	assert(!matchSuggestions(SKILLS, "ui", { selected: ["ui-design"] }, LIMIT).includes("ui-design"));
	const full = ["a", "b", "c", "d", "e"];
	assertEquals(matchSuggestions(SKILLS, "ui", { selected: full }, LIMIT), []);
	assertEquals(matchSuggestions(SKILLS, "   ", { selected: [] }, LIMIT), []);
});

Deno.test("labels and storage: keys read as labels, typed labels store as keys, once", () => {
	assertEquals(tagLabel(SKILLS, "a11y"), "Accessibility");
	assertEquals(tagLabel(SKILLS, "Webflow"), "Webflow");
	assertEquals(canonicalTags(PURPOSES, ["hire-talent", "Hire Talent", "Mentoring"]), [
		"hire-talent",
		"Mentoring",
	]);
	assertEquals(canonicalTags(SKILLS, ["ui design", "UI Design", "ui-design"]), ["ui-design"]);
});
