import { assert, assertEquals } from "@std/assert";
import { GUEST_CONTEXT, PERSONAL_MEMBER_CONTEXT, type UserContext } from "@projective/types/auth";
import { isExploreSurface, isForeignProfilePath } from "./explore-surface.ts";
import {
	globalNav,
	menuNav,
	NAV_DESTINATIONS,
	type NavMenuGroup,
	type NavSlot,
	navSlot,
} from "./nav-model.ts";
import { NAV_SECTIONS } from "./nav-sections.ts";
import { isRestrictedHref } from "./restricted-surfaces.ts";
import { staticRouteServes } from "./route-tree.ts";
import { test } from "@projective/testing";

const me = { ...PERSONAL_MEMBER_CONTEXT, handle: "@juno" };

// #region Foreign vs own profile
test("isForeignProfilePath — somebody else's profile is foreign, the viewer's own is not", () => {
	assertEquals(isForeignProfilePath("/@kenji", me), true);
	assertEquals(isForeignProfilePath("/@kenji/reviews", me), true);
	assertEquals(isForeignProfilePath("/@juno", me), false);
	assertEquals(isForeignProfilePath("/@Juno/posts", me), false);
	assertEquals(isForeignProfilePath("/@juno", { ...me, handle: "juno" }), false);
});

test("isForeignProfilePath — a context with no handle reads every profile as foreign", () => {
	assertEquals(isForeignProfilePath("/@juno", { handle: null }), true);
});

test("isForeignProfilePath — a non-profile path is never foreign", () => {
	for (const path of ["/explore", "/view/sv-1", "/projects", "/", "/messages"]) {
		assertEquals(isForeignProfilePath(path, me), false, path);
	}
});
// #endregion

// #region The one predicate both bars read
// The nav model lights Explore on exactly `isExploreSurface`, on the rail and the bottom bar alike.
test("isExploreSurface — the search, the viewer and a stranger's profile", () => {
	assertEquals(isExploreSurface("/explore", me), true);
	assertEquals(isExploreSurface("/explore/anything", me), true);
	assertEquals(isExploreSurface("/view/sv-brand-identity-sprint", me), true);
	assertEquals(isExploreSurface("/@kenji", me), true);
	assertEquals(isExploreSurface("/@kenji/view/pr-1", me), true);
});

test("isExploreSurface — dark on the viewer's own profile and off the tree", () => {
	assertEquals(isExploreSurface("/@juno", me), false);
	assertEquals(isExploreSurface("/@juno/reviews", me), false);
	assertEquals(isExploreSurface("/projects", me), false);
	assertEquals(isExploreSurface("/messages", me), false);
});

test("isExploreSurface — a context with no handle reads every profile as a stranger's", () => {
	// The rail gates a GUEST itself (`isAuthed &&`); the predicate answers for the handle it is given.
	assertEquals(isExploreSurface("/explore", GUEST_CONTEXT), true);
	assertEquals(isExploreSurface("/@kenji", GUEST_CONTEXT), true);
});
// #endregion

// #region Teams persona (Decision #228 (A))
const freelancer = { ...PERSONAL_MEMBER_CONTEXT, isClient: false, isFreelancer: true };
const hasTeams = (ctx: UserContext): boolean =>
	globalNav("/home", ctx).some((i) => i.key === "teams");

test("globalNav — the Teams entry is the freelancer's, not the client's or the operator's", () => {
	assertEquals(hasTeams(freelancer), true);
	assertEquals(hasTeams(PERSONAL_MEMBER_CONTEXT), false);
	assertEquals(hasTeams({ ...freelancer, isClient: true, isOperator: true }), false);
});

test("globalNav — a member acting as a team keeps Teams; a minor never sees it", () => {
	assertEquals(hasTeams({ ...freelancer, contextType: "team", isOperator: true }), true);
	assertEquals(hasTeams({ ...freelancer, restricted: true }), false);
});
// #endregion

// #region Businesses — real account facts (BUSINESSES_AUDIT BF3, Decision #230 (a))
/** A live session's account facts: no memberships yet, room for a business. */
const fresh = { belongsToTeam: false, belongsToBusiness: false, businessHeadroom: true };
const client: UserContext = { ...PERSONAL_MEMBER_CONTEXT, ...fresh };
const keysOf = (ctx: UserContext): string[] => globalNav("/home", ctx).map((i) => i.key);
const hasBusinesses = (ctx: UserContext): boolean => keysOf(ctx).includes("business");

test("globalNav — a client adult and a freelancer see Businesses (they may create one)", () => {
	assertEquals(hasBusinesses(client), true);
	assertEquals(hasBusinesses({ ...client, isClient: false, isFreelancer: true }), true);
});

test("globalNav — a minor never sees Businesses", () => {
	assertEquals(hasBusinesses({ ...client, restricted: true }), false);
	assertEquals(hasBusinesses({ ...client, restricted: true, belongsToBusiness: true }), false);
});

test("globalNav — an enterprise context sees Businesses only through a membership", () => {
	const enterprise: UserContext = { ...client, contextType: "enterprise", role: "admin" };
	assertEquals(hasBusinesses(enterprise), false);
	assertEquals(hasBusinesses({ ...enterprise, belongsToBusiness: true }), true);
});

test("globalNav — a business member with no allowance left keeps Businesses", () => {
	assertEquals(
		hasBusinesses({ ...client, belongsToBusiness: true, businessHeadroom: false }),
		true,
	);
	assertEquals(hasBusinesses({ ...client, businessHeadroom: false }), false);
});

test("globalNav — acting as a business shows Businesses and no seller surface", () => {
	const acting: UserContext = {
		...client,
		contextType: "business",
		handle: "atlaslabs",
		isClient: true,
		isFreelancer: false,
		belongsToBusiness: true,
		businessHeadroom: false,
	};
	const keys = keysOf(acting);
	assertEquals(keys.includes("business"), true);
	assertEquals(keys.includes("catalogue"), false);
	assertEquals(keys.includes("teams"), false);
});
// #endregion

// #region Every entry leads somewhere real (Decision #296 (C), UI gate 11)

test("globalNav — no Analytics entry for any context (Decision #360)", () => {
	for (
		const ctx of [
			freelancer,
			client,
			{ ...client, belongsToTeam: true },
			{ ...freelancer, contextType: "team", handle: "northwind" } as UserContext,
			{ ...client, contextType: "business", handle: "atlaslabs" } as UserContext,
		]
	) {
		const items = globalNav("/home", ctx);
		assertEquals(items.some((i) => i.href.includes("analytics")), false);
	}
});

test("globalNav — the sub-menus are Projects, Catalogue, Teams, Businesses and Wallet", () => {
	const seller = { ...client, isClient: false, isFreelancer: true };
	const sections = globalNav("/home", seller).filter((i) => i.section).map((
		i,
	) => [i.key, i.section]);
	assertEquals(sections, NAV_SECTIONS.map((key) => [key, key]));
	for (const key of ["home", "explore", "messages", "calendar", "files"]) {
		assertEquals(globalNav("/home", seller).find((i) => i.key === key)?.section, undefined, key);
	}
});

test("globalNav — only Wallet carries fixed rows; every other section's are read", () => {
	for (const item of globalNav("/home", freelancer)) {
		assertEquals(
			item.children?.map((c) => c.href),
			item.key === "wallet" ? ["/wallet/transactions", "/wallet/analytics"] : undefined,
			item.key,
		);
	}
});

test("globalNav — an entry names its badge and never claims it is lit", () => {
	const items = globalNav("/home", freelancer);
	assertEquals(items.filter((i) => i.badge).map((i) => [i.key, i.badge]), [[
		"messages",
		"messages",
	]]);
	assertEquals(items.some((i) => "dot" in i), false, "nav-badges.ts answers that");
});
// #endregion

// #region One list, every surface (Decision #802)
const SLOTS: readonly NavSlot[] = [
	"rail",
	"footer",
	"menu:work",
	"menu:entities",
	"menu:commerce",
];
/** Everyone who draws this chrome, one of each kind the access rules tell apart. */
const READERS: Readonly<Record<string, UserContext>> = {
	client,
	freelancer: { ...client, isClient: false, isFreelancer: true },
	operator: { ...client, isFreelancer: true, isOperator: true },
	team: { ...client, contextType: "team", handle: "northwind", belongsToTeam: true },
	business: { ...client, contextType: "business", handle: "atlaslabs", belongsToBusiness: true },
	enterprise: { ...client, contextType: "enterprise", role: "admin" },
	restricted: { ...client, restricted: true },
};
const groupsOf = (groups: readonly NavMenuGroup[]): Record<string, string[]> =>
	Object.fromEntries(groups.map((g) => [g.label, g.items.map((i) => i.key)]));

test("nav list: keys are unique, every address is served, every entry is drawn somewhere", () => {
	assertEquals(new Set(NAV_DESTINATIONS.map((d) => d.key)).size, NAV_DESTINATIONS.length);
	for (const d of NAV_DESTINATIONS) {
		assert(staticRouteServes(d.href), `${d.key} → ${d.href}`);
		assert(Object.keys(d.slots).length > 0, `${d.key} is drawn nowhere`);
	}
});

test("nav list: positions run 1…n in every slot, with no gap and no tie", () => {
	for (const slot of SLOTS) {
		const at = NAV_DESTINATIONS.flatMap((d) => d.slots[slot] ?? []).sort((a, b) => a - b);
		assertEquals(at, at.map((_, i) => i + 1), slot);
	}
});

test("nav list: a phone reaches everything the rail does, from one place each", () => {
	for (const d of NAV_DESTINATIONS) {
		const phone = SLOTS.filter((slot) => slot !== "rail" && d.slots[slot] !== undefined);
		assertEquals(phone.length, 1, `${d.key} is on ${phone.join(", ") || "no phone surface"}`);
	}
});

test("nav list: every reader is shown the same places on a phone as on the rail", () => {
	for (const [name, context] of Object.entries(READERS)) {
		const phone = SLOTS.slice(1).flatMap((slot) => navSlot(slot, "/home", context));
		const keys = new Set(phone.map((i) => i.key));
		for (const item of globalNav("/home", context)) {
			assert(keys.has(item.key), `${name}: ${item.key} is on the rail alone`);
			const twin = phone.find((i) => i.key === item.key)!;
			assertEquals([twin.href, twin.icon, twin.badge], [item.href, item.icon, item.badge]);
		}
		// What only a phone lists is what the desktop header and account panel carry.
		const railKeys = new Set(globalNav("/home", context).map((i) => i.key));
		const extra = phone.map((i) => i.key).filter((key) => !railKeys.has(key));
		assertEquals(extra, context.restricted ? ["saved"] : ["basket", "saved"], name);
	}
});

test("menuNav: Work, Entities and Commerce, each holding what the reader may use", () => {
	assertEquals(groupsOf(menuNav("/home", READERS.freelancer)), {
		Work: ["calendar", "files", "catalogue"],
		Entities: ["teams", "business"],
		Commerce: ["wallet", "basket", "saved"],
	});
	assertEquals(groupsOf(menuNav("/home", READERS.client)), {
		Work: ["calendar", "files"],
		Entities: ["business"],
		Commerce: ["wallet", "basket", "saved"],
	});
});

test("menuNav: a group with nothing in it is left out, heading and all", () => {
	assertEquals(groupsOf(menuNav("/home", READERS.enterprise)), {
		Work: ["calendar", "files"],
		Commerce: ["wallet", "basket", "saved"],
	});
});

test("a restricted account is shown no money, selling or workspace entry on any surface", () => {
	for (const over of [{}, { isFreelancer: true }, { belongsToBusiness: true }]) {
		const minor = { ...READERS.restricted, ...over };
		for (const slot of SLOTS) {
			for (const item of navSlot(slot, "/home", minor)) {
				assertEquals(isRestrictedHref(item.href), false, `${slot}: ${item.key}`);
			}
		}
		assertEquals(groupsOf(menuNav("/home", minor)), {
			Work: ["calendar", "files"],
			Commerce: ["saved"],
		});
	}
});

test("one page lights one place, and the rail and the phone agree which", () => {
	const lit = (path: string): string[] => [
		...new Set(
			SLOTS.flatMap((slot) => navSlot(slot, path, { ...READERS.freelancer, handle: "juno" }))
				.filter((i) => i.active).map((i) => i.key),
		),
	];
	assertEquals(lit("/home"), ["home"]);
	assertEquals(lit("/@kenji"), ["explore"]);
	assertEquals(lit("/@juno"), []);
	assertEquals(lit("/projects/prj-abc/overview"), ["projects"]);
	assertEquals(lit("/wallet/transactions"), ["wallet"]);
	assertEquals(lit("/saved"), ["saved"]);
	for (const path of ["/checkout", "/checkout/details", "/checkout/payment"]) {
		assertEquals(lit(path), ["basket"], path);
	}
});
// #endregion
