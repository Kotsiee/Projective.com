/// <reference lib="dom" />
import { assertEquals } from "@std/assert";
import { type WorkspaceCapability, type WorkspaceDetail } from "@projective/types/workspace";
import { readinessStepHref, readinessStrip } from "./readiness-model.ts";
import { readinessCard } from "./readiness-card.ts";
import { READINESS_STEPS, readinessScore as score } from "./readiness.testing.ts";
import { test } from "@projective/testing";

/**
 * The business Readiness Score's popover and modal (Decisions #716, #719): the Discovery Score's
 * layout read from the split pill's own model — the figure, the phase bar's weights and its in-order
 * fill, the phase list, the active phase the popover lists, the open steps before `Completed`, the
 * profile's accordion of parts, each step's glyph and points, the muted steps' owner line and the help
 * link's `#businesses` anchor.
 */

// #region Fixtures
function viewer(
	caps: readonly WorkspaceCapability[],
	owner = false,
): Pick<WorkspaceDetail, "id" | "handle" | "viewerCapabilities" | "members"> {
	return {
		id: "biz-1",
		handle: "atlaslabs",
		viewerCapabilities: [...caps],
		members: [{
			isSelf: true,
			rolePreset: owner ? "owner" : "member",
		}] as WorkspaceDetail["members"],
	};
}

const card = (done: readonly string[], who = viewer([], true), auto: readonly string[] = []) =>
	readinessCard(readinessStrip(score(done, auto), who));
// #endregion

test("readiness card: the figure, phase and help link match the pill", () => {
	const model = card(["profile", "invite_colleague"]);
	assertEquals(model.score, 40);
	assertEquals(model.max, 100);
	assertEquals(model.phase, "Profile & trust");
	assertEquals(model.valueText, "40 of 100, Profile & trust");
	assertEquals(model.helpHref, "/help/discovery-score#businesses");
	assertEquals(model.complete, false);
});

test("readiness card: the phase bar weighs each phase by its points and fills in order", () => {
	// Spend rules credited by the plan sit in phase 3, yet the bar fills from the left (Decision #719).
	assertEquals(card([], viewer([], true), ["spend_rules"]).segments, [
		{ id: "phase-1", weight: 55, fill: 9 },
		{ id: "phase-2", weight: 15, fill: 0 },
		{ id: "phase-3", weight: 20, fill: 0 },
		{ id: "phase-4", weight: 10, fill: 0 },
	]);
	assertEquals(card(["profile", "kyb", "invite_colleague"]).segments.map((s) => s.fill), [
		100,
		100,
		0,
		0,
	]);
	const all = card(READINESS_STEPS.map(([k]) => k)).segments;
	assertEquals(all.reduce((n, s) => n + s.weight, 0), 100);
	assertEquals(all.every((s) => s.fill === 100), true);
});

test("readiness card: phases are done, current or open — never locked", () => {
	const model = card(["invite_colleague"]);
	assertEquals(model.journey.map((p) => [p.label, p.phase, p.state, p.note]), [
		["Profile & trust", "Phase 1", "current", "0 of 2 done"],
		["Team", "Phase 2", "done", "Complete"],
		["Money", "Phase 3", "open", "0 of 2 done"],
		["Go live", "Phase 4", "open", "0 of 1 done"],
	]);
});

test("readiness card: the popover lists the active phase's open steps, opened on the next part", () => {
	const model = card(["brand_mark"]);
	assertEquals(model.current, { phase: "Phase 1", label: "Profile & trust", note: "0 of 2 done" });
	assertEquals(model.activeRows.map((r) => r.id), ["profile", "kyb"]);
	assertEquals(model.nextHref, "/businesses/atlaslabs/profile#headline");
	const done = card(READINESS_STEPS.map(([k]) => k));
	assertEquals([done.current, done.activeRows], [null, []]);
});

test("readiness card: the profile is an accordion of its parts, like a person's", () => {
	const profile = card(["brand_mark"]).runs[0].rows[0];
	assertEquals(profile.id, "profile");
	assertEquals(profile.icon, "building");
	assertEquals(profile.points, "+15 pts", "the points still to earn");
	assertEquals(profile.partsDone, "1 of 4");
	assertEquals(profile.subtitle, "Still to add: headline, description, location");
	assertEquals(profile.parts.map((p) => [p.id, p.icon, p.done]), [
		["brand_mark", "image", true],
		["headline", "font-type", false],
		["description", "document", false],
		["location", "pin-location", false],
	]);
});

test("readiness card: open steps come first, then Completed; each wears its glyph and points", () => {
	const model = card(["profile"]);
	assertEquals(model.runs.map((r) => [r.id, r.label, r.rows.map((x) => x.id)]), [
		["open", null, ["kyb", "invite_colleague", "fund_wallet", "spend_rules", "publish"]],
		["done", "Completed", ["profile"]],
	]);
	const rows = model.runs.flatMap((r) => r.rows);
	assertEquals(
		Object.fromEntries(rows.map((r) => [r.id, r.icon])),
		{
			kyb: "shield-check",
			invite_colleague: "user-plus",
			fund_wallet: "wallet",
			spend_rules: "shield",
			publish: "globe",
			profile: "building",
		},
	);
	assertEquals(rows.find((r) => r.id === "kyb")?.points, "+30 pts");
	assertEquals(rows.find((r) => r.id === "profile")?.points, "+25 pts", "done: its full points");
	assertEquals(rows.find((r) => r.id === "profile")?.href, null, "a done step is no link");
	assertEquals(
		rows.find((r) => r.id === "kyb")?.href,
		readinessStepHref({ id: "biz-1", handle: "atlaslabs" }, "kyb"),
		"an open step the viewer may take leads where it is done",
	);
});

test("readiness card: a step the viewer may not take stays listed, unlinked, saying whose it is", () => {
	const model = card([], viewer(["edit_profile"]));
	const rows = model.runs.flatMap((r) => r.rows);
	const kyb = rows.find((r) => r.id === "kyb");
	const publish = rows.find((r) => r.id === "publish");
	const profile = rows.find((r) => r.id === "profile");
	assertEquals([kyb?.href, kyb?.subtitle], [null, "The owner verifies the business"]);
	assertEquals([publish?.href, publish?.subtitle], [null, "Ask a member who can take this step"]);
	assertEquals(profile?.subtitle, "Still to add: brand mark, headline, description, location");
	assertEquals(typeof profile?.href, "string", "a step the viewer may take is a link");
});

test("readiness card: an auto-credited step is done and says why; every step done reads Ready", () => {
	const auto = card(["brand_mark"], viewer([], true), ["spend_rules"]);
	const spend = auto.runs.flatMap((r) => r.rows).find((r) => r.id === "spend_rules");
	assertEquals([spend?.done, spend?.subtitle], [true, "Included on your plan"]);
	const all = card(READINESS_STEPS.map(([k]) => k));
	assertEquals([all.complete, all.phase, all.score], [true, "Ready", 100]);
	assertEquals(all.runs.map((r) => r.id), ["done"]);
	assertEquals(all.journey.every((p) => p.state === "done"), true);
});
