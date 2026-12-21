import { assert, assertEquals } from "@std/assert";
import {
	type IncomingInvite,
	type WorkspaceCapability,
	workspaceHref,
	type WorkspaceKind,
	type WorkspaceStatus,
	type WorkspaceSummary,
} from "@projective/types/workspace";
import { importWithoutGlyphs, type RegistryApi } from "./registry-import.testing.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

/**
 * What fills the workspace lane (Decisions #306, #789), pinned at the pure model that every width of the
 * lane renders. The model reaches the registry, whose glyphs import CSS, so it loads through
 * {@link importWithoutGlyphs}; its surface is restated below because the real types cannot be named here.
 */

// #region Surface under test
type Module = { key: string };
type Create = { label: string; shortLabel?: string };

interface HubRow {
	key: string;
	label: string;
	href: string;
	active: boolean;
	modules: Module[];
	blurb: string;
}

interface SwitchCopy {
	action: string;
	label: string;
	ariaLabel: string;
	busyLabel: string;
}

interface CatalogueZone {
	row: HubRow;
	team: string;
	listing: string | null;
	current: boolean;
	createLabel: string;
	createInPlace: boolean;
	createHref: string;
	canCreate: boolean;
}

interface LaneListing {
	id: string;
	title: string;
	kind: "service" | "product";
	status: "draft" | "published" | "paused" | "archived";
	cover: string | null;
	needsAttention: boolean;
}

interface LaneListings {
	items: LaneListing[];
	total: number;
}

interface IdentityLink {
	href: string;
	current: boolean;
	hint: string;
}

interface RosterZones {
	header: {
		tabs: { label: string; options: { value: string; label: string }[] };
		search: { label: string; placeholder: string };
	};
	footer: {
		create: Create | null;
		invitations: { label: string; waiting: number };
		note: string | null;
	};
}

interface ConsoleZones {
	header: {
		back: { href: string; label: string };
		status: { label: string; severity: string };
		menuLabel: string;
		publish: { label: string } | null;
		identity: IdentityLink | null;
		search: { label: string; placeholder: string };
	};
	views: {
		sections: { id: string; label: string; rows: HubRow[] }[];
		catalogue: CatalogueZone | null;
		channels: {
			label: string;
			base: string;
			active: string | null;
			createLabel: string;
			canCreate: boolean;
		} | null;
		activeHub: string | null;
	};
	footer: { invite: Create | null; actAs: SwitchCopy; settings: HubRow | null };
}

interface SearchGroup {
	id: string;
	label: string;
	hits: { key: string; label: string; meta: string | null; href: string }[];
}

type RosterInput = {
	view: "roster";
	kind: WorkspaceKind;
	invitationCount: number;
	canCreate: boolean;
	createBlockedReason?: string | null;
	firstRun?: boolean;
};

type ConsoleInput = {
	view: "console";
	kind: WorkspaceKind;
	name: string;
	handle: string;
	status: WorkspaceStatus;
	acting: boolean;
	capabilities: readonly WorkspaceCapability[];
	module: string | null;
	channel?: string | null;
	listing?: string | null;
};

interface LaneModelApi {
	laneZones(input: RosterInput): RosterZones;
	laneZones(input: ConsoleInput): ConsoleZones;
	consoleIdentityLink(
		input: Pick<ConsoleInput, "kind" | "handle" | "status" | "capabilities" | "module">,
	): IdentityLink | null;
	lanePartition(kind: WorkspaceKind, tab: string): string;
	laneRosterList(
		items: readonly WorkspaceSummary[],
		invitations: readonly IncomingInvite[],
		tab: string,
		search?: string,
	):
		| { mode: "entities"; rows: WorkspaceSummary[] }
		| { mode: "invitations"; rows: IncomingInvite[] };
	laneEntityFacts(entity: WorkspaceSummary, acting?: boolean): string;
	laneInviteFacts(invite: IncomingInvite): string;
	laneSignals(detail: {
		invites: readonly unknown[];
		spend: { approvals: { pending: readonly unknown[] } } | null;
		verification: string;
		kind: WorkspaceKind;
		viewerCapabilities: readonly WorkspaceCapability[];
	}): Record<string, { dot?: boolean; count?: number }>;
	signalLabel(signal: { dot?: boolean; count?: number } | undefined): string | null;
	hubSignal(
		modules: readonly Module[],
		signals: Record<string, { dot?: boolean; count?: number }>,
	): { dot?: boolean; count?: number } | undefined;
	channelUnreadLabel(unread: number): string | null;
	verificationWords(kind: WorkspaceKind, state: string): string;
	contextSwitchCopy(kind: WorkspaceKind, name: string, acting: boolean): SwitchCopy;
	consoleSearch(query: string, sources: {
		rows: readonly { key: string; label: string; href: string; blurb: string }[];
		channels: readonly { slug: string; topic: string | null }[];
		channelBase: string | null;
		projects: readonly { id: string; title: string; href: string; counterparty: string }[];
		people: readonly { id: string; name: string; handle: string }[];
		membersHref: string | null;
	}): SearchGroup[] | null;
	SEARCH_GROUP_LIMIT: number;
	laneListingsOf(page: { items: readonly Record<string, unknown>[]; total: number }): LaneListings;
	laneListingRows(listings: LaneListings, zone: CatalogueZone): {
		rows: (LaneListing & { href: string; active: boolean; state: string | null })[];
		more: { label: string; href: string } | null;
	};
	LANE_LISTING_LIMIT: number;
	LANE_LISTING_PARAMS: { type?: string; status?: string[]; sort?: string; limit?: number };
}

const lane = await importWithoutGlyphs<LaneModelApi>("./lane-model.ts");
const { mayViewModule, hubsForViewer, modulesForViewer } = await importWithoutGlyphs<RegistryApi>(
	"./module-registry.tsx",
);
// #endregion

// #region Fixtures
/** Every capability — the owner's effective set. */
const OWNER: readonly WorkspaceCapability[] = [
	"invite_members",
	"remove_members",
	"manage_roles",
	"edit_profile",
	"manage_settings",
	"bind_seat",
	"manage_projects",
	"publish_listings",
	"purchase",
	"hire",
	"contribute_funds",
	"spend_funds",
	"withdraw_funds",
	"manage_finances",
	"approve_spend",
	"manage_billing",
	"view_analytics",
	"view_audit",
	"archive_entity",
];
/** A plain member: no capability at all. */
const MEMBER: readonly WorkspaceCapability[] = [];
/** Everything but the invite right. */
const NO_INVITE = OWNER.filter((c) => c !== "invite_members");

const keys = (modules: readonly { key: string }[]): string[] => modules.map((m) => m.key);

/** Every hub row a console lane draws, in lane order — Catalogue's title included — then Settings. */
function allRows({ views, footer }: ConsoleZones): HubRow[] {
	const rows = views.sections.flatMap((s) => s.rows);
	if (views.catalogue) rows.push(views.catalogue.row);
	return footer.settings ? [...rows, footer.settings] : rows;
}

/** A team console's Catalogue zone, asserted present. */
function catalogueOf(zones: ConsoleZones): CatalogueZone {
	const zone = zones.views.catalogue;
	assert(zone, "the team console has no Catalogue section");
	return zone;
}

function listing(overrides: Partial<LaneListing> = {}): LaneListing {
	return {
		id: "svc-brand-sprint",
		title: "Brand sprint",
		kind: "service",
		status: "published",
		cover: null,
		needsAttention: false,
		...overrides,
	};
}

function roster(overrides: Partial<RosterInput> = {}): RosterInput {
	return {
		view: "roster",
		kind: "team",
		invitationCount: 1,
		canCreate: true,
		...overrides,
	};
}

function inConsole(overrides: Partial<ConsoleInput> = {}): ConsoleInput {
	return {
		view: "console",
		kind: "team",
		name: "North Loop",
		handle: "north-loop",
		status: "active",
		acting: false,
		capabilities: OWNER,
		module: "overview",
		...overrides,
	};
}

function summary(overrides: Partial<WorkspaceSummary>): WorkspaceSummary {
	return {
		id: "w-1",
		kind: "team",
		name: "North Loop",
		handle: "north-loop",
		avatar: "",
		status: "active",
		verification: "verified",
		role: "member",
		isOwner: false,
		memberCount: 4,
		activeProjects: 0,
		faces: [],
		stats: [],
		money30d: [],
		updatedAt: null,
		hasUpdate: false,
		isActing: false,
		tagline: "",
		setupProgress: 1,
		...overrides,
	};
}

function invite(overrides: Partial<IncomingInvite>): IncomingInvite {
	return {
		id: "i-1",
		workspaceId: "w-9",
		workspaceName: "Harbour Studio",
		workspaceHandle: "harbour",
		workspaceAvatar: "",
		kind: "team",
		fromName: "Ada",
		fromHandle: "ada",
		roleLabel: "Member",
		sentAt: "2d ago",
		note: null,
		expiresAt: null,
		...overrides,
	};
}

// #endregion

// #region What fills the lane, per (kind, view, caps)
test("lane (#789): the team roster is My teams · Invites over the search, then New team · Invitations", () => {
	assertEquals(lane.laneZones(roster()), {
		header: {
			tabs: {
				label: "Show teams",
				options: [{ value: "all", label: "My teams" }, { value: "invitations", label: "Invites" }],
			},
			search: { label: "Search teams", placeholder: "Find a team…" },
		},
		footer: {
			create: { label: "New team", shortLabel: "New" },
			invitations: { label: "Invitations", waiting: 1 },
			note: null,
		},
	});
});

test("lane (#789): the business roster keeps All · Owned · Member, and speaks its own nouns", () => {
	const { header, footer } = lane.laneZones(roster({ kind: "business", invitationCount: 0 }));
	assertEquals(header.tabs.options.map((o) => o.label), ["All", "Owned", "Member", "Invites"]);
	assertEquals(header.search, { label: "Search businesses", placeholder: "Find a business…" });
	assertEquals(footer.create, { label: "New business", shortLabel: "New" });
	assertEquals(footer.invitations.waiting, 0);
});

test("lane (#789): the create stands in the first run too, and goes only when the plan admits none", () => {
	for (const kind of ["team", "business"] as const) {
		for (const firstRun of [true, false]) {
			const { create, note } = lane.laneZones(roster({ kind, firstRun })).footer;
			assert(create, `${kind}: no create, firstRun=${firstRun}`);
			assertEquals(note, null);
			assertEquals(
				lane.laneZones(roster({ kind, firstRun, canCreate: false })).footer.create,
				null,
			);
		}
	}
});

test("lane: a withheld create leaves the plan's reason in its place, and only then", () => {
	const reason = "Your plan includes 1 business — archive one or upgrade to create another.";
	const note = (overrides: Partial<RosterInput>) => lane.laneZones(roster(overrides)).footer.note;
	assertEquals(note({ kind: "business", canCreate: false, createBlockedReason: reason }), reason);
	// A projection with no reason still says why, in the kind's words.
	for (const createBlockedReason of [null, undefined, "  "]) {
		assertEquals(
			note({ canCreate: false, createBlockedReason }),
			"Your plan does not include another team.",
		);
	}
	// A create that renders carries no note, whatever reason the projection holds, and in the first run
	// the canvas's empty state says it.
	assertEquals(note({ canCreate: true, createBlockedReason: reason }), null);
	assertEquals(note({ canCreate: false, createBlockedReason: reason, firstRun: true }), null);
});

test("lane (#306, #307, #316, #332): a team console is Core operations · Catalogue · Channels, Settings in the footer", () => {
	const zones = lane.laneZones(inConsole());
	const views = zones.views;
	assertEquals(views.sections.map((s) => [s.id, s.label]), [
		["operations", "Core operations"],
	]);
	assertEquals(views.sections[0].rows.map((r) => [r.key, r.label]), [
		["overview", "Overview"],
		["profile", "Profile"],
		["projects", "Projects"],
		["calendar", "Calendar"],
		["files", "Files"],
		["roster", "Members"],
		["vault", "Wallet"],
	]);
	const catalogue = catalogueOf(zones);
	assertEquals([catalogue.row.key, catalogue.row.label, catalogue.row.href], [
		"catalogue",
		"Catalogue",
		"/teams/north-loop/catalogue",
	]);
	assertEquals(views.channels, {
		label: "Channels",
		base: "/teams/north-loop/channels",
		active: null,
		createLabel: "New channel",
		canCreate: true,
	});
	assertEquals(zones.footer.settings?.label, "Team settings");
	assertEquals(zones.footer.settings?.href, "/teams/north-loop/settings");
	assertEquals(views.activeHub, "overview");
});

test("lane (#306): a business console speaks its own hubs", () => {
	const views = lane.laneZones(inConsole({ kind: "business", handle: "acme" })).views;
	assertEquals(views.sections[0].rows.map((r) => r.key), [
		"overview",
		"profile",
		"projects",
		"calendar",
		"files",
		"talent",
		"roster",
		"vault",
	]);
	const vault = views.sections[0].rows.find((r) => r.key === "vault");
	assertEquals(vault?.label, "Wallet");
	assertEquals(keys(vault?.modules ?? []), ["finance", "spend", "billing"]);
});

test("lane (#306): every module the viewer may open is reachable from exactly one row", () => {
	for (const kind of ["team", "business"] as const) {
		for (const capabilities of [OWNER, NO_INVITE, MEMBER]) {
			const zones = lane.laneZones(inConsole({ kind, capabilities }));
			const listed = allRows(zones).flatMap((r) => keys(r.modules));
			const channels = zones.views.channels ? ["channels"] : [];
			assertEquals(
				[...listed, ...channels].toSorted(),
				keys(modulesForViewer(kind, capabilities)).toSorted(),
				`${kind}: a visible module has no row, or a row lists a withheld one`,
			);
			for (const key of listed) assert(mayViewModule(key, kind, capabilities));
			assertEquals(new Set(listed).size, listed.length, `${kind}: a module sits in two hubs`);
			// A row links to its first module the viewer may open.
			for (const row of allRows(zones)) {
				assertEquals(row.href, workspaceHref(kind, "north-loop", row.modules[0].key));
			}
		}
	}
	// A plain member sees the roster (Members) and the Overview's Activity tab — no money, no Roles.
	const plain = lane.laneZones(inConsole({ capabilities: MEMBER }));
	const people = plain.views.sections[0].rows
		.filter((r) => ["overview", "roster", "vault"].includes(r.key));
	assertEquals(people.map((r) => [r.key, keys(r.modules)]), [
		["overview", ["overview", "activity"]],
		["roster", ["members"]],
	]);
	assertEquals(plain.footer.settings, null);
	assertEquals(hubsForViewer("team", MEMBER).some((h) => h.hub.key === "vault"), false);
});

test("lane (#306): the row of the module being rendered is the active one", () => {
	for (
		const [module, hub] of [
			["roles", "roster"],
			["invitations", "roster"],
			["payouts", "vault"],
			["analytics", "overview"],
			["activity", "overview"],
			["profile", "profile"],
		] as const
	) {
		const zones = lane.laneZones(inConsole({ module }));
		assertEquals(zones.views.activeHub, hub);
		assertEquals(allRows(zones).filter((r) => r.active).map((r) => r.key), [hub]);
	}
	const channel = lane.laneZones(inConsole({ module: "channels", channel: "general" }));
	assertEquals(channel.views.activeHub, null);
	assertEquals(channel.views.channels?.active, "general");
	assertEquals(allRows(channel).filter((r) => r.active), []);

	for (const slug of [null, "svc-brand-sprint"]) {
		const zones = lane.laneZones(inConsole({ module: "catalogue", listing: slug }));
		assertEquals(zones.views.activeHub, "catalogue");
		assertEquals(allRows(zones).filter((r) => r.active).map((r) => r.key), ["catalogue"]);
	}
});

test("lane (#306): an archived entity offers no New channel", () => {
	const views = lane.laneZones(inConsole({ status: "archived" })).views;
	assertEquals(views.channels?.canCreate, false);
});

test("lane (#316): only a team member holding the catalogue gate gets the Catalogue section", () => {
	assertEquals(
		lane.laneZones(inConsole({ kind: "business", handle: "acme" })).views.catalogue,
		null,
	);
	assertEquals(lane.laneZones(inConsole({ capabilities: MEMBER })).views.catalogue, null);
	assertEquals(
		lane.laneZones(inConsole({ capabilities: ["publish_listings"] })).views.catalogue?.team,
		"north-loop",
	);
	for (const capabilities of [OWNER, NO_INVITE, MEMBER, ["publish_listings"] as const]) {
		const zones = lane.laneZones(inConsole({ capabilities }));
		assertEquals(
			zones.views.catalogue !== null,
			mayViewModule("catalogue", "team", capabilities),
			"the section and the module gate disagree",
		);
	}
});

test("lane (#316): on the console the title is the current page and + opens the modal in place", () => {
	const zone = catalogueOf(lane.laneZones(inConsole({ module: "catalogue", listing: null })));
	assertEquals(zone.current, true);
	assertEquals(zone.listing, null);
	assertEquals(zone.createInPlace, true);
	assertEquals(zone.createLabel, "New listing");
	assertEquals(zone.canCreate, true);
});

test("lane (#316): off the console + links to the console with the create modal open", () => {
	for (
		const input of [
			inConsole(),
			inConsole({ module: "members" }),
			inConsole({ module: "catalogue", listing: "svc-brand-sprint" }),
		]
	) {
		const zone = catalogueOf(lane.laneZones(input));
		assertEquals(zone.current, false);
		assertEquals(zone.createInPlace, false);
		assertEquals(zone.createHref, "/teams/north-loop/catalogue?create=1");
	}
	const onListing = catalogueOf(
		lane.laneZones(inConsole({ module: "catalogue", listing: "svc-brand-sprint" })),
	);
	assertEquals(onListing.listing, "svc-brand-sprint");
	assertEquals(
		catalogueOf(lane.laneZones(inConsole({ module: "overview", listing: "svc-brand-sprint" })))
			.listing,
		null,
		"a listing slug off the catalogue marks nothing",
	);
});

test("lane (#316): an archived team offers no New listing", () => {
	assertEquals(catalogueOf(lane.laneZones(inConsole({ status: "archived" }))).canCreate, false);
});

test("lane (#316): the section reads the console's resting statuses, newest first, one lane's worth", () => {
	assertEquals(lane.LANE_LISTING_PARAMS, {
		type: "all",
		status: ["draft", "published", "paused"],
		sort: "recent",
		limit: lane.LANE_LISTING_LIMIT,
	});
});

test("lane (#316): a catalogue page projects to the lane's first page and the console's total", () => {
	const items = Array.from({ length: lane.LANE_LISTING_LIMIT + 5 }, (_, i) => ({
		...listing({ id: `svc-item-${i}`, title: `Item ${i}` }),
		price: { kind: "fixed" },
		updatedLabel: "Edited today",
	}));
	const listings = lane.laneListingsOf({ items, total: 41 });
	assertEquals(listings.total, 41);
	assertEquals(listings.items.length, lane.LANE_LISTING_LIMIT);
	assertEquals(listings.items[0], listing({ id: "svc-item-0", title: "Item 0" }));
});

test("lane (#316): listing rows link into the team's item workspace, the rendered one marked", () => {
	const zone = catalogueOf(
		lane.laneZones(inConsole({ module: "catalogue", listing: "prd-type-kit" })),
	);
	const { rows, more } = lane.laneListingRows({
		items: [
			listing(),
			listing({ id: "prd-type-kit", title: "Type kit", kind: "product", status: "draft" }),
			listing({ id: "svc-retainer", title: "Retainer", status: "paused", needsAttention: true }),
		],
		total: 3,
	}, zone);
	assertEquals(rows.map((r) => [r.href, r.active, r.state]), [
		["/teams/north-loop/catalogue/svc-brand-sprint", false, null],
		["/teams/north-loop/catalogue/prd-type-kit", true, "Draft"],
		["/teams/north-loop/catalogue/svc-retainer", false, "Paused"],
	]);
	assertEquals(rows[2].needsAttention, true);
	assertEquals(more, null);
});

test("lane (#316): a catalogue larger than the lane hands the rest to the console", () => {
	const zone = catalogueOf(lane.laneZones(inConsole()));
	const { rows, more } = lane.laneListingRows({ items: [listing()], total: 34 }, zone);
	assertEquals(rows.length, 1);
	assertEquals(more, { label: "View all 34 listings", href: "/teams/north-loop/catalogue" });
	assertEquals(lane.laneListingRows({ items: [], total: 0 }, zone), { rows: [], more: null });
});

test("lane: the console header carries Back, the lifecycle Tag, the kebab and the search", () => {
	const draft = lane.laneZones(inConsole({ status: "draft" }));
	assertEquals(draft.header.back, { href: "/teams", label: "Back to all teams" });
	assertEquals(draft.header.status, { label: "Draft", severity: "warning" });
	assertEquals(draft.header.menuLabel, "Team actions");
	assertEquals(draft.header.search, {
		label: "Search North Loop",
		placeholder: "Find views, channels, people…",
	});

	const acting = lane.laneZones(inConsole({ acting: true, kind: "business" }));
	assertEquals(acting.header.back, { href: "/businesses", label: "Back to all businesses" });
	assertEquals(acting.header.status, { label: "Active", severity: "success" });
	assertEquals(acting.header.menuLabel, "Business actions");
});

test("lane (#719): a draft's header offers Publish to a manage_settings holder alone", () => {
	const draft = lane.laneZones(inConsole({ status: "draft" }));
	assertEquals(draft.header.publish, { label: "Publish team" });
	const live = lane.laneZones(inConsole());
	assertEquals(live.header.publish, null);
	const member = lane.laneZones(
		inConsole({ status: "draft", capabilities: OWNER.filter((c) => c !== "manage_settings") }),
	);
	assertEquals(member.header.publish, null);
});

test("lane: the console identity opens the Profile for an editor, else the live public page", () => {
	// An `edit_profile` holder: the console's own Profile, current while it is the page rendered.
	const editor = lane.laneZones(inConsole());
	assertEquals(editor.header.identity, {
		href: "/teams/north-loop/profile",
		current: false,
		hint: "Open its profile",
	});
	const onProfile = lane.laneZones(inConsole({ kind: "business", module: "profile" }));
	assertEquals(onProfile.header.identity, {
		href: "/businesses/north-loop/profile",
		current: true,
		hint: "Open its profile",
	});
	// A draft still opens the Profile for its editor: that is where the draft is finished (#720).
	assertEquals(
		lane.consoleIdentityLink(inConsole({ status: "draft" }))?.href,
		"/teams/north-loop/profile",
	);

	// Anyone else: the visitor's page while it is live, and plain text while only members may read it.
	assertEquals(lane.consoleIdentityLink(inConsole({ capabilities: MEMBER })), {
		href: "/@north-loop",
		current: false,
		hint: "Open its public profile",
	});
	for (const status of ["draft", "archived"] as const) {
		assertEquals(lane.consoleIdentityLink(inConsole({ capabilities: MEMBER, status })), null);
	}
	// The lane's head reads the same rule.
	const member = lane.laneZones(inConsole({ capabilities: MEMBER, status: "draft" }));
	assertEquals(member.header.identity, null);
});

test("lane (#306, #789): the console footer is Invite, the acting switch and Settings", () => {
	const off = lane.laneZones(inConsole({ status: "draft" })).footer;
	assertEquals(off.actAs.label, "Act as team");
	assertEquals(off.settings?.label, "Team settings");
	const acting = lane.laneZones(inConsole({ acting: true, kind: "business" })).footer;
	assertEquals(acting.actAs.action, "exit");
	assertEquals(acting.actAs.label, "Stop acting");
});
// #endregion

// #region The footer's Invite
test("lane: no Invite inside a console without invite_members", () => {
	for (const kind of ["team", "business"] as const) {
		for (const capabilities of [NO_INVITE, MEMBER]) {
			for (const module of ["overview", "members", "invitations", "projects"]) {
				const zones = lane.laneZones(inConsole({ kind, capabilities, module }));
				assertEquals(zones.footer.invite, null, `${kind} ${module} offered an invite`);
			}
		}
	}
});

test("lane: Invite is the same in-place action on every module (Decision #318)", () => {
	for (const kind of ["team", "business"] as const) {
		for (const module of ["members", "invitations", "payouts", "projects", "settings", null]) {
			assertEquals(
				lane.laneZones(inConsole({ kind, handle: "acme", module })).footer.invite,
				{ label: "Invite" },
				`${kind} ${module}`,
			);
		}
	}
});

// #endregion

// #region The shared roster partition
test("lane (#789): a partition the lane has no tab for reads as the whole list", () => {
	const all = ["all", "owned", "member", "invitations", "archived"];
	assertEquals(all.map((tab) => lane.lanePartition("team", tab)), [
		"all",
		"all",
		"all",
		"invitations",
		"all",
	]);
	assertEquals(all.map((tab) => lane.lanePartition("business", tab)), [
		"all",
		"owned",
		"member",
		"invitations",
		"all",
	]);
	// So a tab is always lit: the strip's keyboard entry is its selected tab.
	for (const kind of ["team", "business"] as const) {
		const tabs = lane.laneZones(roster({ kind })).header.tabs.options.map((o) => o.value);
		for (const tab of all) assert(tabs.includes(lane.lanePartition(kind, tab)), `${kind} ${tab}`);
	}
});
// #endregion

// #region Roster rows
test("lane: roster rows list owned entities first, keep server order, and hide archived", () => {
	const items = [
		summary({ id: "a", name: "Alpha", handle: "alpha", isOwner: false }),
		summary({ id: "b", name: "Bravo", handle: "bravo", isOwner: true, role: "owner" }),
		summary({ id: "c", name: "Charlie", handle: "charlie", isOwner: false }),
		summary({ id: "d", name: "Delta", handle: "delta", isOwner: true, role: "owner" }),
		summary({ id: "e", name: "Echo", handle: "echo", isOwner: true, status: "archived" }),
	];
	const all = lane.laneRosterList(items, [], "all");
	assert(all.mode === "entities");
	assertEquals(all.rows.map((r) => r.id), ["b", "d", "a", "c"]);

	const owned = lane.laneRosterList(items, [], "owned");
	assert(owned.mode === "entities");
	assertEquals(owned.rows.map((r) => r.id), ["b", "d"]);

	const searched = lane.laneRosterList(items, [], "all", "char");
	assert(searched.mode === "entities");
	assertEquals(searched.rows.map((r) => r.id), ["c"]);
});

test("lane: the Invitations partition lists invitations, searchable by name or handle", () => {
	const invites = [
		invite({ id: "1" }),
		invite({ id: "2", workspaceName: "Kiln", workspaceHandle: "kiln" }),
	];
	const list = lane.laneRosterList([summary({})], invites, "invitations");
	assertEquals(list.mode, "invitations");
	assertEquals(list.rows.length, 2);
	const found = lane.laneRosterList([], invites, "invitations", "KILN");
	assertEquals(found.rows.map((r) => r.id), ["2"]);
});

test("lane: a row's facts are one plain line, never chips, and Active goes unsaid", () => {
	const owner = summary({ role: "owner", memberCount: 4, status: "active" });
	assertEquals(lane.laneEntityFacts(owner), "Owner · 4 members");
	assertEquals(lane.laneEntityFacts(owner, true), "Acting · Owner · 4 members");
	assertEquals(
		lane.laneEntityFacts(summary({ memberCount: 1, status: "draft" })),
		"Member · 1 member · Draft",
	);
	assertEquals(
		lane.laneInviteFacts(invite({ roleLabel: "Lead", sentAt: "3h ago" })),
		"Invited as Lead · 3h ago",
	);
});
// #endregion

// #region Signals and switch copy
test("lane: module signals are a count for a queue and a dot for attention", () => {
	const signals = lane.laneSignals({
		invites: [{}, {}],
		spend: { approvals: { pending: [{}] } },
		verification: "pending",
		kind: "business",
		viewerCapabilities: ["manage_billing"],
	});
	// Verification is a section of Settings (Decision #713): its dot marks Settings.
	assertEquals(signals, {
		invitations: { count: 2 },
		spend: { count: 1 },
		settings: { dot: true },
	});
	assertEquals(lane.signalLabel(signals.invitations), "2 waiting");
	assertEquals(lane.signalLabel(signals.settings), "needs attention");
	assertEquals(lane.signalLabel(undefined), null);
	assertEquals(
		lane.laneSignals({
			invites: [],
			spend: null,
			verification: "verified",
			kind: "team",
			viewerCapabilities: ["manage_settings"],
		}),
		{},
	);
	// A viewer who may not open the verification section is not marked toward it.
	assertEquals(
		lane.laneSignals({
			invites: [],
			spend: null,
			verification: "unverified",
			kind: "business",
			viewerCapabilities: ["manage_settings"],
		}),
		{},
	);
});

test("lane: verification is spelled out in words per kind", () => {
	assertEquals(lane.verificationWords("team", "unverified"), "KYC needed");
	assertEquals(lane.verificationWords("business", "pending"), "KYB in review");
	assertEquals(lane.verificationWords("team", "verified"), "KYC verified");
});

test("lane: the acting switch keeps its visible label at the start of its accessible name", () => {
	for (const acting of [true, false]) {
		const copy = lane.contextSwitchCopy("team", "North Loop", acting);
		assert(
			copy.ariaLabel.startsWith(copy.label),
			`${copy.ariaLabel} does not start with ${copy.label}`,
		);
		assert(copy.ariaLabel.includes("North Loop"));
	}
	assertEquals(
		lane.contextSwitchCopy("team", "North Loop", false).busyLabel,
		"Switching to North Loop…",
	);
	assertEquals(lane.contextSwitchCopy("business", "Acme", false).label, "Act as business");
});

test("lane (#306): a hub's mark folds its modules' — counts summed, else a dot", () => {
	const signals = { invitations: { count: 2 }, spend: { count: 1 }, settings: { dot: true } };
	assertEquals(lane.hubSignal([{ key: "members" }, { key: "invitations" }], signals), { count: 2 });
	assertEquals(
		lane.hubSignal([{ key: "finance" }, { key: "spend" }, { key: "billing" }], signals),
		{ count: 1 },
	);
	assertEquals(lane.hubSignal([{ key: "settings" }], signals), { dot: true });
	assertEquals(lane.hubSignal([{ key: "calendar" }], signals), undefined);
	assertEquals(lane.channelUnreadLabel(0), null);
	assertEquals(lane.channelUnreadLabel(3), "3 unread");
});

test("lane (#306): the console search groups views, channels, projects and people", () => {
	const sources = {
		rows: [
			{
				key: "roster",
				label: "Members",
				href: "/teams/n/members",
				blurb: "Members, roles",
			},
			{ key: "files", label: "Files", href: "/teams/n/files", blurb: "The shared drive" },
		],
		channels: [
			{ slug: "general", topic: null },
			{ slug: "delivery-sync", topic: "Design to build handoffs" },
		],
		channelBase: "/teams/n/channels",
		projects: [{
			id: "prj-1",
			title: "Brand refresh",
			href: "/projects/prj-1",
			counterparty: "Acme",
		}],
		people: [{ id: "m-1", name: "Ravi Shah", handle: "ravi" }],
		membersHref: "/teams/n/members",
	};
	assertEquals(lane.consoleSearch("   ", sources), null);
	assertEquals(lane.consoleSearch("", sources), null);

	const members = lane.consoleSearch("MEMB", sources);
	assertEquals(members?.map((g) => g.id), ["views"]);
	assertEquals(members?.[0].hits[0].href, "/teams/n/members");

	const handoff = lane.consoleSearch("handoff", sources);
	assertEquals(handoff?.[0].hits, [{
		key: "channel:delivery-sync",
		label: "# delivery-sync",
		meta: "Design to build handoffs",
		href: "/teams/n/channels/delivery-sync",
	}]);

	assertEquals(lane.consoleSearch("acme", sources)?.[0].hits[0].href, "/projects/prj-1");
	assertEquals(
		lane.consoleSearch("ravi", sources)?.[0].hits[0].href,
		"/teams/n/members?member=ravi",
	);
	assertEquals(lane.consoleSearch("zzz", sources), []);

	// Each group stops at the limit.
	const many = {
		...sources,
		people: Array.from(
			{ length: 9 },
			(_, i) => ({ id: `m${i}`, name: `Ana ${i}`, handle: `a${i}` }),
		),
	};
	assertEquals(lane.consoleSearch("ana", many)?.[0].hits.length, lane.SEARCH_GROUP_LIMIT);
});
// #endregion

// #region Rendered lane — source scans
/*
 * The lane is not rendered in a unit test (every `@projective/ui` component imports CSS), so these read
 * its source. They pin what the model cannot: which controls the lane draws, and where.
 */
const ROSTER = "../components/lane/RosterLane.tsx";
const CONSOLE = "../components/lane/ConsoleLane.tsx";
const SWITCH = "../components/ContextSwitchControl.tsx";
const LANES = [ROSTER, CONSOLE] as const;

/**
 * A file's code: CRLF folded, so the scans read the same text on every checkout, and comments removed,
 * so a tag named in prose (`<Button severity="neutral">` in a JSDoc) is never read as one drawn.
 */
function source(file: string): string {
	return readFileSync(new URL(file, import.meta.url), "utf8")
		.replaceAll("\r\n", "\n")
		.replace(/\/\*[\s\S]*?\*\//g, "")
		.replace(/(^|\s)\/\/.*$/gm, "$1");
}

/** How many times a JSX tag opens in a piece of source. */
function opens(text: string, tag: string): number {
	return text.match(new RegExp(`<${tag}\\b`, "g"))?.length ?? 0;
}

test("lane (#789): both views are one MiddleLane with the lane's own footer, and one menu for its ground", () => {
	for (const file of LANES) {
		const text = source(file);
		assertEquals(opens(text, "MiddleLane"), 1, file);
		for (const slot of ["search", "rail", "primary", "secondary", "settings"]) {
			assert(new RegExp(`\\n\t\t\t\t${slot}=`).test(text), `${file} leaves ${slot} out`);
		}
		assert(text.includes("collapse={laneCollapse()}"), `${file} has no close toggle`);
		// The lane's search, rendered so Ctrl/Cmd+Shift+/ reaches it (Decision #418).
		assertEquals(opens(text, "LaneSearchField"), 1, file);
		assertEquals(opens(text, "LaneSearch"), 0, file);
	}
	// A menu for the lane's empty ground belongs to the roster, whose rows it lists tools for.
	assertEquals(opens(source(ROSTER), "CanvasContextMenu"), 1);
});

test("lane (#789): the footer holds the lane's only filled control", () => {
	for (const file of [...LANES, SWITCH]) {
		const text = source(file);
		assert(!/<button\b/.test(text), `${file} renders a raw <button>`);
		// `Button` defaults to `variant="filled"`: every one here must say outlined (tier 4) or text.
		for (const [element] of text.matchAll(/<Button\b[\s\S]*?\/>/g)) {
			assert(/\bvariant="(outlined|text)"/.test(element), `${file} draws a fill: ${element}`);
			assert(!/\bstructural\b|severity="accent"/.test(element), `${file}: ${element}`);
		}
		assertEquals(opens(text, "LaneCreateButton"), 0, file);
	}
});

test("lane (#316, #332): a console's sections are Core operations · Catalogue · Channels, in that order", () => {
	const text = source(CONSOLE);
	const at = ["views.sections.map(", "<CatalogueList", "<ChannelList"].map((s) => text.indexOf(s));
	assert(at.every((i) => i >= 0), String(at));
	assertEquals(at, at.toSorted((a, b) => a - b));
});

test("lane: nothing reorders the lane: no positive tabindex, no CSS order or reversed flow", () => {
	for (const file of [...LANES, SWITCH]) {
		assert(!/tab[iI]ndex=\{?"?[1-9]/.test(source(file)), `${file} sets a positive tabindex`);
	}
	const css = source("../styles/workspace-chrome.css");
	assert(!/(?<![-\w])order\s*:|-reverse\b/.test(css), "workspace-chrome.css reorders a flow");
});

test("lane: no raw storage access, and no control assigns location", () => {
	for (const file of LANES) {
		const text = source(file);
		assert(!/globalThis\.(localStorage|sessionStorage)/.test(text), `${file}: raw storage access`);
		assert(!/location\.(assign|replace|href\s*=)/.test(text), `${file} navigates by script`);
	}
});
// #endregion
