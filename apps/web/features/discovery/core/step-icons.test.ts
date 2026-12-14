import { assert, assertEquals } from "@std/assert";
import {
	DISCOVERY_FACTORS,
	FREELANCER_PROFILE_PARTS,
	FREELANCER_SETUP_STEPS,
	TEAM_SETUP_STEPS,
} from "@projective/types/explore";
import { BusinessReadinessStepKey } from "@projective/types/workspace";
import { ICON_PATHS } from "@ui/icons/core/paths.tsx";
import { FACTOR_ICON, FALLBACK_STEP_ICON, STEP_ICON, stepIcon } from "./step-icons.ts";
import { test } from "@projective/testing";

/**
 * The step glyphs (Decision #716): every id the three scores can return has its own glyph, and every
 * glyph is a registry name, so no step falls back to the plain ring and no well renders empty.
 */

// #region Every id has a glyph
const IDS: readonly [string, readonly string[]][] = [
	["A freelancer's setup steps", FREELANCER_SETUP_STEPS.map((s) => s.id)],
	["The profile parts", FREELANCER_PROFILE_PARTS.map((p) => p.id)],
	["A team's setup steps", TEAM_SETUP_STEPS.map((s) => s.id)],
	["The growth signals", DISCOVERY_FACTORS.flatMap((f) => f.signals.map((s) => s.id))],
	["A business's readiness steps", BusinessReadinessStepKey.options],
];

for (const [kind, ids] of IDS) {
	test(`step-icons — ${kind} each have their own glyph`, () => {
		for (const id of ids) {
			assert(STEP_ICON[id] !== undefined, `${kind} "${id}" has no glyph`);
			assert(stepIcon(id) !== FALLBACK_STEP_ICON, `${kind} "${id}" falls back to the ring`);
		}
	});
}
// #endregion

// #region Every glyph exists
test("step-icons — every glyph is a registry name", () => {
	for (const [id, name] of Object.entries(STEP_ICON)) {
		assert(name in ICON_PATHS, `${id}: "${name}" is not in the icon registry`);
	}
	for (const [factor, name] of Object.entries(FACTOR_ICON)) {
		assert(name in ICON_PATHS, `${factor}: "${name}" is not in the icon registry`);
	}
	assert(FALLBACK_STEP_ICON in ICON_PATHS);
});

test("step-icons — the brief's mapping: photo, headline, story, skills, hours, checks, money, people, split", () => {
	assertEquals(
		["photo", "headline", "bio", "skills", "hours"].map((id) => stepIcon(id)),
		["image", "font-type", "document", "tag", "clock"],
	);
	assertEquals(
		["setup_identity", "kyb", "setup_payout", "fund_wallet"].map((id) => stepIcon(id)),
		["shield-check", "shield-check", "wallet", "wallet"],
	);
	assertEquals(
		["setup_roster", "invite_colleague", "setup_team_payout"].map((id) => stepIcon(id)),
		["user-plus", "user-plus", "pie-chart"],
	);
});

test("step-icons — the team's and the business's profile steps and their parts (Decision #719)", () => {
	assertEquals(
		["setup_team_profile", "showcase", "setup_team_publish"].map((id) => stepIcon(id)),
		["members", "page-thumbnails", "globe"],
	);
	assertEquals(
		["profile", "brand_mark", "headline", "description", "location", "kyb"].map((id) =>
			stepIcon(id)
		),
		["building", "image", "font-type", "document", "pin-location", "shield-check"],
	);
});

test("step-icons — an unknown signal takes its factor's glyph, an unknown step the ring", () => {
	assertEquals(stepIcon("catalog_new_signal", "catalog"), "catalogue");
	assertEquals(stepIcon("something_new"), FALLBACK_STEP_ICON);
});
// #endregion
