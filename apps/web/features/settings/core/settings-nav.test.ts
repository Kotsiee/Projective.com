import { assert, assertEquals, assertFalse } from "@std/assert";
import {
	isSettingsPath,
	SETTINGS_BODY_PARTIAL,
	SETTINGS_HEADER_PARTIAL,
	settingsNavTarget,
	settingsViewLabel,
	settingsViewOf,
} from "./settings-nav.ts";
import { sectionMeta } from "./settings-registry.ts";
import { test } from "@projective/testing";

/**
 * settings-nav_test — the console's in-place navigation (Decision #699). `isSettingsPath` is the
 * swap host's guard: a client-nav click to anything it refuses is handed back to the browser, because
 * only console pages render the two partials.
 */

test("isSettingsPath — the console and everything under it", () => {
	for (const path of ["/settings", "/settings/", "/settings/account", "/settings/verification"]) {
		assert(isSettingsPath(path), path);
	}
});

test("isSettingsPath — never a neighbour that merely starts the same", () => {
	for (const path of ["/", "/settingsx", "/wallet", "/home", "/@someone/settings"]) {
		assertFalse(isSettingsPath(path), path);
	}
});

test("settingsViewOf — the hub, a section, or nothing for an address the console redirects", () => {
	assertEquals(settingsViewOf("/settings"), "index");
	assertEquals(settingsViewOf("/settings/appearance"), "appearance");
	assertEquals(settingsViewOf("/settings/verification"), "verification");
	assertEquals(settingsViewOf("/settings/not-a-section"), null);
	assertEquals(settingsViewOf("/wallet"), null);
});

test("settingsViewLabel — a section's own label, or Settings for the hub", () => {
	assertEquals(settingsViewLabel(null), "Settings");
	assertEquals(settingsViewLabel("account"), sectionMeta("account").label);
});

const at = (path: string) => new URL(path, "https://projective.test");

test("settingsNavTarget — the hub, a section, and an entry of that section", () => {
	assertEquals(settingsNavTarget(at("/settings")), { section: null, anchor: null });
	assertEquals(settingsNavTarget(at("/settings/billing")), { section: "billing", anchor: null });
	assertEquals(settingsNavTarget(at("/settings/workspaces#businesses")), {
		section: "workspaces",
		anchor: "businesses",
	});
});

test("settingsNavTarget — an anchor from another section, or none, highlights the section only", () => {
	assertEquals(settingsNavTarget(at("/settings/billing#businesses")), {
		section: "billing",
		anchor: null,
	});
	assertEquals(settingsNavTarget(at("/settings/appearance#no-such-entry")), {
		section: "appearance",
		anchor: null,
	});
	assertEquals(settingsNavTarget(at("/settings#businesses")), { section: null, anchor: null });
	assertEquals(settingsNavTarget(at("/settings/appearance#%E0%A4%A")), {
		section: "appearance",
		anchor: null,
	});
});

test("settingsNavTarget — nothing for an address the console redirects or does not own", () => {
	assertEquals(settingsNavTarget(at("/settings/not-a-section")), null);
	assertEquals(settingsNavTarget(at("/wallet")), null);
});

test("partial names — two, distinct (the runtime refuses a duplicate in one response)", () => {
	assertEquals(new Set<string>([SETTINGS_HEADER_PARTIAL, SETTINGS_BODY_PARTIAL]).size, 2);
});
