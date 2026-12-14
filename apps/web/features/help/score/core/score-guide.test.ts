/// <reference lib="dom" />
import { assert, assertEquals } from "@std/assert";
import { BusinessReadinessPartKey, BusinessReadinessStepKey } from "@projective/types/workspace";
import {
	BUSINESS_PROFILE_PARTS_GUIDE,
	BUSINESS_READINESS_GUIDE,
	scoreGuide,
} from "./score-guide.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

/**
 * `/help/discovery-score`'s model (Decision #716): every number the page quotes is one the scores
 * award — a person's and a team's from the explore constants, a business's pinned here to the SQL.
 */

// #region The business steps, pinned to the SQL
const SQL = readFileSync(
	new URL(
		"../../../../../../supabase/migrations/00001020_functions_org_entities.sql",
		import.meta.url,
	),
	"utf8",
).replace(/\r\n/g, "\n");

test("BUSINESS_READINESS_GUIDE — each row is org.fn_compute_business_setup_score's own (key, label, points, phase)", () => {
	const start = SQL.indexOf("FUNCTION org.fn_compute_business_setup_score");
	assert(start >= 0, "the function is in 00001020");
	const body = SQL.slice(start, SQL.indexOf("$$;", start));
	const rows = [...body.matchAll(/\(\s*(\d+),\s*(\d+),\s*'([a-z_]+)',\s*'([^']+)',\s*(\d+),/g)].map(
		(m) => ({
			key: m[3],
			label: m[4],
			points: Number(m[5]),
			phase: Number(m[2]),
		}),
	);
	assertEquals(rows, BUSINESS_READINESS_GUIDE.map((s) => ({ ...s })));
	assertEquals(
		BUSINESS_READINESS_GUIDE.map((s) => s.key),
		[...BusinessReadinessStepKey.options],
	);
	const parts = [
		...body.matchAll(
			/jsonb_build_object\('key', '([a-z_]+)', 'label', '([^']+)', 'points', (\d+),/g,
		),
	].map((m) => ({ key: m[1], label: m[2], points: Number(m[3]) }));
	assertEquals(parts, BUSINESS_PROFILE_PARTS_GUIDE.map((p) => ({ ...p })));
	assertEquals(BUSINESS_PROFILE_PARTS_GUIDE.map((p) => p.key), [
		...BusinessReadinessPartKey.options,
	]);
	assertEquals(
		BUSINESS_PROFILE_PARTS_GUIDE.reduce((n, p) => n + p.points, 0),
		BUSINESS_READINESS_GUIDE.find((s) => s.key === "profile")?.points,
	);
});
// #endregion

// #region The page's figures
test("scoreGuide — each score's points add up to its scale", () => {
	const g = scoreGuide();
	const setup = (phases: { points: number }[]) => phases.reduce((sum, p) => sum + p.points, 0);
	assertEquals(setup(g.personal.phases), g.setupMax);
	assertEquals(setup(g.team.phases), g.setupMax);
	assertEquals(g.personal.factors.reduce((sum, f) => sum + f.points, 0), g.growthMax);
	assertEquals(g.team.factors.reduce((sum, f) => sum + f.points, 0), g.growthMax);
	assertEquals(setup(g.business.phases), 100);
	for (const f of g.personal.factors) {
		assertEquals(f.signals.reduce((sum, s) => sum + s.points, 0), f.points, f.id);
	}
});

test("scoreGuide — the four phases in order, the 50-point rails bar, the tiers", () => {
	const g = scoreGuide();
	assertEquals(
		g.journey.map((p) => `${p.phase} ${p.label}`),
		["Phase 1 Account", "Phase 2 Profile & trust", "Phase 3 Go live", "Phase 4 Optimization"],
	);
	assertEquals(g.railMin, 50);
	assertEquals(g.tiers.map((t) => `${t.range} ${t.label}`), [
		"0–49 Foundation",
		"50–74 Emerging",
		"75–89 Established",
		"90–100 Top Tier",
	]);
});

test("scoreGuide — a person starts at Account, a team at Phase 2, a business at Profile & trust", () => {
	const g = scoreGuide();
	assertEquals(g.personal.phases.map((p) => p.phase), ["Phase 1", "Phase 2", "Phase 3"]);
	assertEquals(g.team.phases.map((p) => p.phase), ["Phase 2", "Phase 3"]);
	assertEquals(g.business.phases.map((p) => p.label), [
		"Profile & trust",
		"Team",
		"Money",
		"Go live",
	]);
	const teamProfile = g.team.phases[0].steps.find((s) => s.id === "setup_team_profile")!;
	assertEquals(teamProfile.parts.map((p) => [p.title, p.pointsLabel, p.icon]), [
		["Add the team photo", "+2 pts", "image"],
		["Write a headline", "+2 pts", "font-type"],
		["Write the team's story", "+2 pts", "document"],
		["Show two pieces of work", "+2 pts", "page-thumbnails"],
	]);
	const businessProfile = g.business.phases[0].steps.find((s) => s.id === "profile")!;
	assertEquals(businessProfile.parts.map((p) => [p.title, p.pointsLabel, p.icon]), [
		["Upload the brand mark", "+10 pts", "image"],
		["Write a headline", "+5 pts", "font-type"],
		["Describe the company", "+5 pts", "document"],
		["Add the location", "+5 pts", "pin-location"],
	]);
	const profile = g.personal.phases[1].steps.find((s) => s.id === "setup_profile")!;
	assertEquals(profile.parts.map((p) => [p.title, p.pointsLabel, p.icon]), [
		["Add a profile photo", "+2 pts", "image"],
		["Write a headline", "+2 pts", "font-type"],
		["Write your story", "+2 pts", "document"],
		["Add skills", "+2 pts", "tag"],
		["Set working hours", "+2 pts", "clock"],
	]);
});

test("scoreGuide — the sections carry the anchors the modals' footer links open", () => {
	const g = scoreGuide();
	assertEquals([g.personal.anchor, g.team.anchor, g.business.anchor], [
		"personal",
		"teams",
		"businesses",
	]);
});

test("scoreGuide — the habits name the signals they earn", () => {
	const g = scoreGuide();
	assertEquals(g.habits.map((h) => [h.id, h.pointsLabel]), [
		["showcase", "up to +17 pts"],
		["availability", "up to +2 pts"],
		["response", "up to +3 pts"],
		["delivery", "up to +14 pts"],
	]);
});
// #endregion
