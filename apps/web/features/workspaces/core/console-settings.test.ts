import { assertEquals } from "@std/assert";
import {
	presetCapabilities,
	type WorkspaceCapability,
	type WorkspaceDetail,
	type WorkspaceKind,
} from "@projective/types/workspace";
import {
	canOpenConsoleSettings,
	resolveSettingsSection,
	sectionMatches,
	settingsAttention,
	settingsSectionHref,
	settingsSectionsFor,
} from "./console-settings.ts";

/** A team's and a business's Settings sections, their gates and the hub's attention list (#713). */

const keys = (kind: WorkspaceKind, caps: readonly WorkspaceCapability[]) =>
	settingsSectionsFor(kind, caps).map((s) => s.key);

// #region Sections and gates
Deno.test("sections: an owner opens every section, in tree order, on both kinds", () => {
	for (const kind of ["team", "business"] as const) {
		assertEquals(keys(kind, presetCapabilities("owner", kind)), [
			"general",
			"access",
			"verification",
			"billing",
			"lifecycle",
		]);
	}
});

Deno.test("sections: a plain member holds none, so Settings is not theirs to open", () => {
	for (const kind of ["team", "business"] as const) {
		const caps = presetCapabilities("member", kind);
		assertEquals(canOpenConsoleSettings(kind, caps), keys(kind, caps).length > 0);
	}
	assertEquals(canOpenConsoleSettings("team", []), false);
});

Deno.test("sections: a business's Verification and Billing follow its billing right", () => {
	const admin = presetCapabilities("admin", "business");
	assertEquals(keys("business", admin).includes("billing"), false);
	assertEquals(keys("business", admin).includes("verification"), false);
	const granted: WorkspaceCapability[] = [...admin, "manage_billing"];
	assertEquals(keys("business", granted).includes("billing"), true);
	assertEquals(keys("business", granted).includes("verification"), true);
});

Deno.test("sections: a profile editor opens General alone", () => {
	assertEquals(keys("team", ["edit_profile"]), ["general"]);
});

Deno.test("resolve: an unknown or withheld ?view= reads as the hub", () => {
	const owner = presetCapabilities("owner", "team");
	assertEquals(resolveSettingsSection("team", owner, "lifecycle"), "lifecycle");
	assertEquals(resolveSettingsSection("team", owner, "notifications"), null);
	assertEquals(resolveSettingsSection("team", owner, null), null);
	assertEquals(resolveSettingsSection("team", ["edit_profile"], "billing"), null);
});

Deno.test("href: the hub is the bare address, a leaf its ?view=", () => {
	assertEquals(settingsSectionHref("team", "northloop", null), "/teams/northloop/settings");
	assertEquals(settingsSectionHref("team", "northloop", "overview"), "/teams/northloop/settings");
	assertEquals(
		settingsSectionHref("business", "acme", "verification"),
		"/businesses/acme/settings?view=verification",
	);
});

Deno.test("search: every word must be in the title or what the section is for", () => {
	const row = { label: "Billing & plan", description: "The plan, its seats and invoices." };
	assertEquals(sectionMatches(row, ""), true);
	assertEquals(sectionMatches(row, "seats"), true);
	assertEquals(sectionMatches(row, "PLAN invoices"), true);
	assertEquals(sectionMatches(row, "plan roles"), false);
});
// #endregion

// #region Attention
type AttentionInput = Parameters<typeof settingsAttention>[0];

const facts = (over: Partial<AttentionInput> = {}): AttentionInput => ({
	kind: "team",
	handle: "northloop",
	name: "Northloop",
	status: "active",
	verification: "verified",
	verificationPrompt: null,
	joinRequests: [],
	seats: null,
	viewerCapabilities: presetCapabilities("owner", "team"),
	...over,
});

Deno.test("attention: a settled, live entity has nothing to say", () => {
	assertEquals(settingsAttention(facts()), []);
});

Deno.test("attention: unfinished verification warns, in review informs, before anything else", () => {
	const items = settingsAttention(facts({ verification: "unverified", status: "draft" }));
	assertEquals(items.map((i) => [i.key, i.tone]), [["verification", "warning"], [
		"publish",
		"info",
	]]);
	assertEquals(items[0].href, "/teams/northloop/settings?view=verification");
	assertEquals(items[1].href, "/teams/northloop/settings?view=lifecycle");
	assertEquals(settingsAttention(facts({ verification: "pending" }))[0].tone, "info");
});

Deno.test("attention: requests to join and full seats, each for whoever may act on it", () => {
	const items = settingsAttention(facts({
		joinRequests: [{}, {}] as unknown as WorkspaceDetail["joinRequests"],
		seats: { used: 3, limit: 3 },
	}));
	assertEquals(items.map((i) => i.key), ["seats", "requests"]);
	assertEquals(items[1].title, "2 requests to join");
	assertEquals(items[1].href, "/teams/northloop/members?view=requests");
	// A profile editor opens only General: none of these is theirs to settle.
	assertEquals(
		settingsAttention(facts({
			viewerCapabilities: ["edit_profile"],
			verification: "unverified",
			status: "draft",
			seats: { used: 3, limit: 3 },
		})),
		[],
	);
});

Deno.test("attention: a business is never told about seats", () => {
	assertEquals(
		settingsAttention(facts({
			kind: "business",
			viewerCapabilities: presetCapabilities("owner", "business"),
			seats: { used: 9, limit: 3 },
		})),
		[],
	);
});
// #endregion
