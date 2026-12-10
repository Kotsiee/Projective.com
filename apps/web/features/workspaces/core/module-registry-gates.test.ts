import { assertEquals } from "@std/assert";
import {
	canActOnSetupStep,
	isCoOwner,
	OWNER_RESERVED,
	presetCapabilities,
	SetupStepId,
	spendAccess,
	type WorkspaceCapability,
	type WorkspaceDetail,
	type WorkspaceKind,
} from "@projective/types/workspace";
import { importWithoutGlyphs, type RegistryApi } from "./registry-import.testing.ts";
import { businessMoney } from "./overview-model.ts";
import { type ConsoleSettingsSection, settingsSectionsFor } from "./console-settings.ts";

/**
 * The money and admin module gates (BUSINESSES_AUDIT BF29, BF30; Decision #230 (d)), per preset and
 * per the custom roles the gates exist for. The registry's glyphs import CSS, so it loads through
 * {@link importWithoutGlyphs}.
 */
const { mayViewModule } = await importWithoutGlyphs<RegistryApi>("./module-registry.tsx");

// #region Fixtures
const OWNER = presetCapabilities("owner", "business");
const ADMIN = presetCapabilities("admin", "business");
const MEMBER = presetCapabilities("member", "business");
/** An admin the owner granted the billing right. */
const BILLING_ADMIN: WorkspaceCapability[] = [...ADMIN, "manage_billing"];
/** A custom role that may only approve spend. */
const APPROVER: WorkspaceCapability[] = ["approve_spend"];
/** A custom role that may only spend. */
const SPENDER: WorkspaceCapability[] = ["spend_funds"];

const MONEY = ["finance", "spend", "billing"] as const;

/** Whether a viewer may open a section of Settings: the module, then the section's own right. */
const opensSection = (
	kind: WorkspaceKind,
	caps: readonly WorkspaceCapability[],
	section: ConsoleSettingsSection,
): boolean =>
	mayViewModule("settings", kind, caps) &&
	settingsSectionsFor(kind, caps).some((s) => s.key === section);

/**
 * Which of the four money/admin places a viewer may open: the three money modules, then Verification —
 * a section of Settings since Decision #713, still opened by the billing right on a business.
 */
const opens = (kind: WorkspaceKind, caps: readonly WorkspaceCapability[]): string[] => [
	...MONEY.filter((m) => mayViewModule(m, kind, caps)),
	...(opensSection(kind, caps, "verification") ? ["verification"] : []),
];
// #endregion

Deno.test("gates: the business owner opens all four", () => {
	assertEquals(opens("business", OWNER), ["finance", "spend", "billing", "verification"]);
});

Deno.test("gates: the admin preset runs the money but holds no billing right", () => {
	assertEquals(opens("business", ADMIN), ["finance", "spend"]);
});

Deno.test("gates: the owner's billing grant opens Billing and Verification for that admin", () => {
	assertEquals(opens("business", BILLING_ADMIN), ["finance", "spend", "billing", "verification"]);
});

Deno.test("gates: a plain member sees the pool they pay into, nothing else", () => {
	assertEquals(opens("business", MEMBER), ["finance"]);
});

Deno.test("gates: an approve-only role opens Spend and sees the queue, not the editor", () => {
	assertEquals(opens("business", APPROVER), ["spend"]);
	assertEquals(spendAccess(APPROVER), {
		envelope: false,
		queue: true,
		decide: true,
		editor: false,
	});
});

Deno.test("gates: a spender gets their envelope and the pool, not the queue", () => {
	assertEquals(opens("business", SPENDER), ["finance", "spend"]);
	assertEquals(spendAccess(SPENDER), {
		envelope: true,
		queue: false,
		decide: false,
		editor: false,
	});
});

Deno.test("gates: the policy editor sees the queue and the editor", () => {
	assertEquals(spendAccess(ADMIN), { envelope: true, queue: true, decide: true, editor: true });
});

Deno.test("gates: a team keeps Verification on settings; its billing right opens no Billing module", () => {
	// The owner holds the team's billing right (#618 (5)) — it buys the plan, and a team has no
	// Billing module to open.
	const owner = presetCapabilities("owner", "team");
	assertEquals(owner.includes("manage_billing"), true);
	assertEquals(presetCapabilities("admin", "team").includes("manage_billing"), false);
	assertEquals(opens("team", owner), ["finance", "verification"]);
	assertEquals(opens("team", presetCapabilities("member", "team")), []);
});

Deno.test("co-owner: an admin seat holding every reserved right, and nothing less", () => {
	assertEquals(isCoOwner("business", "admin", [...ADMIN, ...OWNER_RESERVED]), true);
	assertEquals(isCoOwner("business", "admin", BILLING_ADMIN), false);
	assertEquals(isCoOwner("business", "owner", OWNER), false);
	assertEquals(isCoOwner("team", "admin", [...ADMIN, ...OWNER_RESERVED]), false);
});

Deno.test("co-owner: the admin preset is unchanged — it lacks exactly the reserved rights", () => {
	assertEquals(
		OWNER.filter((c) => !ADMIN.includes(c)),
		[...OWNER_RESERVED].sort((a, b) => OWNER.indexOf(a) - OWNER.indexOf(b)),
	);
});

// #region Setup steps (Teams C1)
/**
 * The module each setup step's action lands on (`mappers.ts` `setupSteps` hrefs) — except a team's
 * verification, which is the owner's own `/settings/verification`: no module, and no right but
 * ownership opens it (pinned below). A business's Add money lands on its pooled wallet, which the
 * Finance module is the console's door to (BU6): whoever may add money may open Finance.
 */
const STEP_MODULE: Record<SetupStepId, (kind: WorkspaceKind) => string> = {
	invite: () => "invitations",
	money: (kind) => kind === "team" ? "payouts" : "spend",
	profile: () => "profile",
	fund: () => "finance",
	verification: () => "settings",
	publish: () => "settings",
};

/** The Settings section a step lands on, when it lands in Settings (Decision #713). */
const STEP_SECTION: Partial<Record<SetupStepId, ConsoleSettingsSection>> = {
	verification: "verification",
	publish: "lifecycle",
};

/** Whether the place a step lands on opens for the viewer: its module, and its section if any. */
const landsOpen = (kind: WorkspaceKind, step: SetupStepId, caps: readonly WorkspaceCapability[]) => {
	const section = STEP_SECTION[step];
	return section
		? opensSection(kind, caps, section)
		: mayViewModule(STEP_MODULE[step](kind), kind, caps);
};

/** Every preset of both kinds plus single-right custom roles. */
const VIEWERS: readonly WorkspaceCapability[][] = [
	...(["owner", "admin", "lead", "member"] as const).flatMap((preset) => [
		presetCapabilities(preset, "team"),
		presetCapabilities(preset, "business"),
	]),
	BILLING_ADMIN,
	APPROVER,
	SPENDER,
	["view_analytics"],
	["invite_members"],
	["manage_finances"],
	["contribute_funds"],
	["withdraw_funds"],
	["edit_profile"],
	["manage_settings"],
	["manage_billing"],
	[],
];

Deno.test("setup steps: a step a viewer may act on always lands on a module they may open", () => {
	for (const kind of ["team", "business"] as const) {
		for (const caps of VIEWERS) {
			for (const step of SetupStepId.options) {
				if (kind === "team" && step === "verification") continue;
				if (!canActOnSetupStep(kind, step, caps)) continue;
				assertEquals(landsOpen(kind, step, caps), true, `${kind} ${step} for [${caps.join(", ")}]`);
			}
		}
	}
});

Deno.test("setup steps: a team's steps are actionable exactly when their module opens", () => {
	for (const caps of VIEWERS) {
		for (const step of ["invite", "money", "profile"] as const) {
			assertEquals(
				canActOnSetupStep("team", step, caps),
				mayViewModule(STEP_MODULE[step]("team"), "team", caps),
				`team ${step} for [${caps.join(", ")}]`,
			);
		}
		// Publish lands on the Lifecycle section, which an archive-only holder also opens (to archive).
		assertEquals(
			canActOnSetupStep("team", "publish", caps),
			caps.includes("manage_settings"),
			`team publish for [${caps.join(", ")}]`,
		);
	}
});

Deno.test("setup steps: a team's owner verification is the owner's alone; a business's KYB its module's", () => {
	for (const caps of VIEWERS) {
		const who = `[${caps.join(", ")}]`;
		// No right an admin can hold finishes the owner's own identity check (Decision #196)...
		assertEquals(canActOnSetupStep("team", "verification", caps), false, `team ${who}`);
		// ...and the owner always may, from their own settings.
		assertEquals(canActOnSetupStep("team", "verification", caps, true), true, `owner ${who}`);
		// A business's KYB follows its module, ownership aside.
		for (const isOwner of [false, true]) {
			assertEquals(
				canActOnSetupStep("business", "verification", caps, isOwner),
				opensSection("business", caps, "verification"),
				`business ${who} owner=${isOwner}`,
			);
		}
	}
});

Deno.test("setup steps: a business's Add money is actionable exactly when Finance opens — never a team's", () => {
	for (const caps of VIEWERS) {
		const who = `[${caps.join(", ")}]`;
		assertEquals(
			canActOnSetupStep("business", "fund", caps),
			caps.includes("contribute_funds"),
			`business ${who}`,
		);
		if (canActOnSetupStep("business", "fund", caps)) {
			assertEquals(mayViewModule("finance", "business", caps), true, `finance ${who}`);
		}
		assertEquals(canActOnSetupStep("team", "fund", caps), false, `team ${who}`);
	}
});
// #endregion

// #region The Overview's money band (BU6)
/** A business detail as far as the band reads it. */
const business = (caps: readonly WorkspaceCapability[]): WorkspaceDetail =>
	({
		kind: "business",
		id: "b-1",
		viewerCapabilities: [...caps],
		moneyTiles: [],
	}) as unknown as WorkspaceDetail;

Deno.test("money band: a business member sees it exactly when Finance opens for them (BD18)", () => {
	for (const caps of VIEWERS) {
		assertEquals(
			businessMoney(business(caps)) !== null,
			mayViewModule("finance", "business", caps),
			`[${caps.join(", ")}]`,
		);
	}
	// The plain member — contribute only — pays into the pool, so sees it.
	assertEquals(businessMoney(business(MEMBER))?.walletHref, "/wallet?w=business:b-1");
	// A withdraw-only role cannot open Finance, so it gets no band either.
	assertEquals(businessMoney(business(["withdraw_funds"])), null);
});
// #endregion
