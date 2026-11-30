import { assertEquals } from "@std/assert";
import type { UserContext } from "@projective/types/auth";
import { createMenuOptions } from "./actions-model.ts";
import { switcherCreateLink, switcherKinds } from "./switcher-model.ts";

/**
 * switcher-model — the one rule the account popover's switcher and Home's share, pinned against the
 * Create menu so no switcher offers a create flow the menu withholds, or the reverse (Decision #633
 * (a), owner ruling 2026-11-30).
 */

const BASE: UserContext = {
	contextType: "personal",
	contextId: "u-1",
	role: "member",
	isClient: true,
	isFreelancer: false,
	isOperator: false,
	handle: "maris",
	onboarded: true,
	restricted: false,
	userId: "u-1",
	displayCurrency: "GBP",
	locale: "en-GB",
	belongsToTeam: false,
	belongsToBusiness: false,
	businessHeadroom: true,
};

const FREELANCER: UserContext = { ...BASE, isFreelancer: true };

// #region Kinds
Deno.test("a freelancer's switcher lists Teams and Businesses", () => {
	assertEquals(switcherKinds(FREELANCER), ["team", "business"]);
});

Deno.test("a client's switcher lists Businesses only — Teams are freelancer-only (#228 (A))", () => {
	assertEquals(switcherKinds(BASE), ["business"]);
});

Deno.test("a freelancer in operator mode has no Teams, unless acting as a team", () => {
	assertEquals(switcherKinds({ ...FREELANCER, isOperator: true }), ["business"]);
	assertEquals(switcherKinds({ ...BASE, isOperator: true, contextType: "team" }), [
		"team",
		"business",
	]);
});

Deno.test("a 13–17 account's switcher lists no workspace at all (#208)", () => {
	assertEquals(switcherKinds({ ...FREELANCER, restricted: true }), []);
});
// #endregion

// #region Create
Deno.test("a client is offered Create a business — #230 (a) is any adult, not only freelancers", () => {
	assertEquals(switcherCreateLink(BASE, "business"), {
		href: "/businesses/create",
		label: "Create a business",
	});
	assertEquals(switcherCreateLink(BASE, "team"), null);
});

Deno.test("no business is offered past the plan's allowance, or while acting as an enterprise", () => {
	assertEquals(switcherCreateLink({ ...BASE, businessHeadroom: false }, "business"), null);
	assertEquals(
		switcherCreateLink({ ...BASE, contextType: "enterprise", contextId: "e-1" }, "business"),
		null,
	);
});

Deno.test("a 13–17 account is offered neither a team nor a business", () => {
	assertEquals(switcherCreateLink({ ...FREELANCER, restricted: true }, "team"), null);
	assertEquals(switcherCreateLink({ ...FREELANCER, restricted: true }, "business"), null);
});

Deno.test("every switcher create link is the Create menu's own entry, across every context", () => {
	const contexts: UserContext[] = [];
	for (const contextType of ["personal", "team", "business", "enterprise"] as const) {
		for (const isFreelancer of [false, true]) {
			for (const isOperator of [false, true]) {
				for (const restricted of [false, true]) {
					for (const businessHeadroom of [false, true]) {
						contexts.push({
							...BASE,
							contextType,
							isFreelancer,
							isOperator,
							restricted,
							businessHeadroom,
						});
					}
				}
			}
		}
	}
	for (const context of contexts) {
		const menu = new Map(createMenuOptions(context).map((o) => [o.key, o.href]));
		for (const kind of ["team", "business"] as const) {
			assertEquals(
				switcherCreateLink(context, kind)?.href ?? null,
				menu.get(kind) ?? null,
				JSON.stringify({ kind, ...context }),
			);
		}
	}
});

Deno.test("a 13–17 account keeps Create Project — its projects are personal by default (#192, #208)", () => {
	assertEquals(createMenuOptions({ ...BASE, restricted: true }).map((o) => o.key), ["project"]);
});
// #endregion
