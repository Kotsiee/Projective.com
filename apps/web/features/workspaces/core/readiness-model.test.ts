import { assertEquals } from "@std/assert";
import {
	businessReadinessOf,
	mayTakeReadinessStep,
	type WorkspaceCapability,
	type WorkspaceDetail,
} from "@projective/types/workspace";
import { readinessPartHref, readinessStepHref, readinessStrip } from "./readiness-model.ts";
import { READINESS_PARTS, READINESS_STEPS, readinessScore as score } from "./readiness.testing.ts";
import { test } from "@projective/testing";

/**
 * The business Readiness Score's pill (Decisions #715, #719): grouping, the next step (the profile's
 * first open part), the capability mute and where each step and part is done — over the document
 * `org.fn_compute_business_setup_score` answers.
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
// #endregion

test("readiness: six steps weigh 100, the profile's parts its 25, and the parse keeps their order", () => {
	const all = score(READINESS_STEPS.map(([k]) => k));
	assertEquals(all.score, 100);
	assertEquals(all.steps.reduce((n, s) => n + s.points, 0), 100);
	assertEquals(all.steps.map((s) => s.key), READINESS_STEPS.map(([k]) => k));
	assertEquals(all.steps[0].parts.map((p) => p.key), READINESS_PARTS.map(([k]) => k));
	assertEquals(all.steps[0].parts.reduce((n, p) => n + p.points, 0), 25);
	assertEquals(all.steps.slice(1).every((s) => s.parts.length === 0), true);
	assertEquals(businessReadinessOf({ score: 5 }), null, "a drifted document is no score");
});

test("readiness: steps group by phase; the next is the first open one, linked for an owner", () => {
	const model = readinessStrip(score(["profile", "invite_colleague"]), viewer([], true));
	assertEquals(model.groups.map((g) => g.label), ["Profile & trust", "Team", "Money", "Go live"]);
	assertEquals(model.figure, "40 / 100");
	assertEquals(model.phase, "Profile & trust");
	assertEquals(model.next?.key, "kyb");
	assertEquals(model.next?.points, "+30 pts");
	assertEquals(model.next?.value, 30, "the weight the modal's phase bar reads (Decision #716)");
	assertEquals(
		model.groups.flatMap((g) => g.rows.map((r) => r.value)),
		[25, 30, 15, 15, 5, 10],
		"every row carries its weight, in the SQL's order",
	);
	assertEquals(model.next?.href, "/businesses/atlaslabs/settings?view=verification");
});

test("readiness: the profile is scored part by part, and the pill offers its first open part", () => {
	const model = readinessStrip(score(["brand_mark"]), viewer([], true));
	const profile = model.groups[0].rows[0];
	assertEquals(profile.key, "profile");
	assertEquals(profile.completed, false);
	assertEquals(profile.earned, 10, "the brand mark's 10 of 25");
	assertEquals(profile.href, "/businesses/atlaslabs/profile#headline", "the first open part");
	assertEquals(
		profile.parts.map((p) => [p.key, p.points, p.completed, p.href]),
		[
			["brand_mark", "+10 pts", true, "/businesses/atlaslabs/profile#photo"],
			["headline", "+5 pts", false, "/businesses/atlaslabs/profile#headline"],
			["description", "+5 pts", false, "/businesses/atlaslabs/profile#story"],
			["location", "+5 pts", false, "/businesses/atlaslabs/profile#location"],
		],
	);
	assertEquals(model.next?.key, "profile");
	assertEquals(model.next?.label, "Part headline", "the pill names the part, not the step");
	assertEquals(model.next?.points, "+5 pts");
	assertEquals(model.next?.href, "/businesses/atlaslabs/profile#headline");
});

test("readiness: a step the viewer may not take is muted, never linked", () => {
	// KYB is the owner's alone: an admin holding every capability still may not start it.
	const admin = viewer(["edit_profile", "invite_members", "manage_finances", "manage_settings"]);
	const model = readinessStrip(score(["profile", "invite_colleague"]), admin);
	assertEquals(model.next?.key, "kyb");
	assertEquals(model.next?.href, null);
	// A plain member may take none of the profile's parts.
	const plain = readinessStrip(score([]), viewer([]));
	assertEquals(plain.next?.href, null);
	assertEquals(plain.groups[0].rows[0].parts.every((p) => p.href === null), true);
	assertEquals(
		mayTakeReadinessStep({ requiredCapability: "edit_profile" }, {
			capabilities: ["edit_profile"],
			isOwner: false,
		}),
		true,
	);
});

test("readiness: an auto-credited step counts as done and says why", () => {
	const r = score([], ["spend_rules"]);
	assertEquals(r.score, 5);
	const spend = readinessStrip(r, viewer([], true)).groups[2].rows.find((x) =>
		x.key === "spend_rules"
	);
	assertEquals(spend?.completed, true);
	assertEquals(spend?.autoCredited, true);
});

test("readiness: each step and part is done in place where the console can open it", () => {
	const ws = { id: "biz-1", handle: "atlaslabs" };
	assertEquals(readinessStepHref(ws, "profile"), "/businesses/atlaslabs/profile");
	assertEquals(readinessPartHref(ws, "brand_mark"), "/businesses/atlaslabs/profile#photo");
	assertEquals(readinessPartHref(ws, "headline"), "/businesses/atlaslabs/profile#headline");
	assertEquals(readinessPartHref(ws, "description"), "/businesses/atlaslabs/profile#story");
	assertEquals(readinessPartHref(ws, "location"), "/businesses/atlaslabs/profile#location");
	assertEquals(readinessStepHref(ws, "invite_colleague"), "/businesses/atlaslabs/members?invite=1");
	assertEquals(readinessStepHref(ws, "spend_rules"), "/businesses/atlaslabs/spend");
	assertEquals(readinessStepHref(ws, "publish"), "/businesses/atlaslabs/settings?view=general");
});
