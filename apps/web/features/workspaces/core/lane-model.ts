import type { VNode } from "preact";
import {
	canOpenVerification,
	type IncomingInvite,
	kindCopy,
	roleLabel,
	type WorkspaceCapability,
	type WorkspaceDetail,
	workspaceHref,
	type WorkspaceKind,
	type WorkspaceStatus,
	type WorkspaceSummary,
} from "@projective/types/workspace";
import {
	type HubKey,
	hubOf,
	hubsForViewer,
	mayViewModule,
	type ModuleKey,
	type ViewerHub,
	type WorkspaceModule,
} from "./module-registry.tsx";
import {
	filterRoster,
	type LifecycleTag,
	lifecycleTag,
	type RosterTab,
	statusTag,
} from "./roster-model.ts";
import {
	type CatalogueKind,
	type CatalogueListParams,
	type CataloguePage,
	consoleHref,
	DEFAULT_CONSOLE_STATUSES,
	type ListingStatus,
	workspaceHref as listingWorkspaceHref,
} from "@projective/types/catalogue";
import { rosterCreateNote } from "./rig-model.ts";
import { type PublishAction, publishAction } from "./publish-model.ts";

/**
 * lane-model — what the workspace lane holds, as a pure function of what the viewer is looking at.
 *
 * The layout is the shared `MiddleLane`'s (Decisions #782, #789): a pinned header, one scrolling body
 * and a pinned footer, in four width states. This file decides what fills it, for its two views:
 *
 *   - **The roster index** (`/teams`, `/businesses`) — the header is the partition as tabs, then the
 *     find-in-lane search. The body is the viewer's entities, owned first, or the invitations addressed
 *     to them. The footer is New entity, Invitations and settings. A plan that admits no new entity
 *     withholds the create and says why above the buttons, never a dead control. The create stands in
 *     the roster's first run too: a lane keeps the same footer whatever its page holds.
 *   - **A console** (`/teams/:handle…`) — the header is Back, the entity's mark, name, verification
 *     crest, `@handle`, lifecycle `Tag` and kebab, then a search over views, channels, projects and
 *     members. The body is the registry's hubs in labelled sections: Core operations (Decision #332),
 *     a team's Catalogue (#316), then Channels last, as `/projects` closes its lane on its channel
 *     tree. The footer is Invite member (for an `invite_members` holder), the acting switch and the
 *     Settings hub (for a viewer who may open one of its modules).
 *
 * Below `--bp-md` the frame hides the lane, and the footer band takes over its actions
 * (`rig-model.ts`, Decision #245 (k)).
 *
 * The capabilities are always the server-resolved `viewerCapabilities`, and the hubs are the registry's
 * own `hubsForViewer` — this file adds an order and a shape, never a second permission rule.
 *
 * Pure: no signals, no DOM, no storage access. Teams and Businesses share it (Decision #61); the
 * kind-specific facts are the registry's hubs, the copy table and the roster's tabs.
 */

// #region Vocabulary
/** The find-in-lane field's words. */
export interface LaneSearchCopy {
	/** The field's accessible name. */
	label: string;
	placeholder: string;
}

/** The roster index's header: the partition as tabs, then the search. */
export interface RosterHeaderZone {
	tabs: { label: string; options: readonly LaneTab[] };
	search: LaneSearchCopy;
}

/**
 * The lifecycle `Tag` in a console's header strip — the strip's one container (§B.11). The roster's
 * own lifecycle vocabulary (`roster-model.ts`), so a card, a table row and the strip word a status
 * alike.
 */
export type LaneStatusTag = LifecycleTag;

/** What the acting switch says, in every state it can be in. */
export interface ContextSwitchCopy {
	/** `enter` acts as the entity; `exit` returns to acting personally. */
	action: "enter" | "exit";
	/** The visible label — "Act as team" / "Stop acting". */
	label: string;
	/**
	 * The accessible name: the visible label first (WCAG 2.5.3, label in name), then the entity the
	 * label leaves implicit.
	 */
	ariaLabel: string;
	/** What the control says while the switch is in flight — the destination, never the origin. */
	busyLabel: string;
}

/** A console's header. */
export interface ConsoleHeaderZone {
	/** The way back to the roster index. */
	back: { href: string; label: string };
	status: LaneStatusTag;
	/** The kebab's accessible name ("Team actions"). */
	menuLabel: string;
	/**
	 * A draft's Publish, under the identity block (Decision #719) — for a `manage_settings` holder, the
	 * one filled control of the zone; `null` otherwise.
	 */
	publish: PublishAction | null;
	/** Where the identity block's mark and name lead ({@link consoleIdentityLink}); `null` leaves them text. */
	identity: ConsoleIdentityLink | null;
	search: LaneSearchCopy;
}

/**
 * The console identity's one destination — the entity's mark and its name, wherever the console draws
 * them (the lane head, the Overview hero), as `/home`'s avatar and name open the
 * viewer's own profile.
 */
export interface ConsoleIdentityLink {
	href: string;
	/** Whether the page being rendered is that destination (`aria-current="page"`). */
	current: boolean;
	/** Words for the link's accessible name after the entity's name — "Open its profile". */
	hint: string;
}

/** One hub as a lane row: where it links, whether it is current, and the modules its signal folds. */
export interface LaneHubRow {
	key: HubKey;
	label: string;
	glyph: VNode;
	/** The first module of the hub the viewer may open. */
	href: string;
	/** Whether the module being rendered belongs to it. */
	active: boolean;
	/** The modules the viewer may open in it — what {@link hubSignal} folds. */
	modules: readonly Pick<WorkspaceModule, "key">[];
	/** One line for the closed lane's tooltip. */
	blurb: string;
}

/** A labelled section of hub rows. */
export interface LaneHubSection {
	id: "operations";
	/** The section header, in the lane's section register. */
	label: string;
	rows: LaneHubRow[];
}

/** The Channels section: the entity's channels come from the read; the zone says where they live. */
export interface LaneChannelsZone {
	label: string;
	/** `/teams/:h/channels` — a channel's address is this plus `/<slug>`. */
	base: string;
	/** The channel being rendered, or `null`. */
	active: string | null;
	/** The create control's words — every active member of a live entity may add a channel. */
	createLabel: string;
	/** Whether a channel may be created here: not on an archived entity. */
	canCreate: boolean;
}

/**
 * The Catalogue section (a team's, Decision #316): its title is the Catalogue hub's link, its rows are
 * the team's listings from a catalogue read, and its "+" opens the create modal.
 */
export interface LaneCatalogueZone {
	/** The Catalogue hub as a row — the title's link, the closed lane's icon and a search hit. */
	row: LaneHubRow;
	/** The team's handle — scopes the listings read and every listing's address. */
	team: string;
	/** The listing being rendered (its slug) on `/teams/:h/catalogue/:slug…`, else `null`. */
	listing: string | null;
	/** Whether the console itself is being rendered, so the title is the current page. */
	current: boolean;
	/** The create control's words. */
	createLabel: string;
	/** Whether this page is the console itself, where "+" is a button rather than a link to it. */
	createInPlace: boolean;
	/** Where "+" links from every other page: the console with the create modal open. */
	createHref: string;
	/** Whether a listing may be created here: not on an archived team. */
	canCreate: boolean;
}

/** A console's body. */
export interface ConsoleViewsZone {
	/** Core operations (Members · Wallet · Analytics included, Decision #332) — left out with no row. */
	sections: LaneHubSection[];
	/**
	 * The Catalogue section, drawn after Core operations and before Channels. `null` for a business and for
	 * a member without the catalogue gate (`catalogue-gate.ts`).
	 */
	catalogue: LaneCatalogueZone | null;
	/**
	 * The Channels section, drawn LAST, after Catalogue. `null` when the viewer may not open Channels
	 * (never, today — it is permissionless).
	 */
	channels: LaneChannelsZone | null;
	/** The hub being rendered, or `null` on a channel or a path naming none. */
	activeHub: HubKey | null;
}

/** A footer's create or invite: the pill's words, and the one word a narrower lane keeps of them. */
export interface LaneCreate {
	label: string;
	shortLabel?: string;
}

/** The roster index's footer. */
export interface RosterFooterZone {
	/** New entity; `null` when the plan admits none. */
	create: LaneCreate | null;
	/** The Invitations toggle: its words, and how many are waiting (its corner count). */
	invitations: { label: string; waiting: number };
	/**
	 * Why there is no create — the plan's own reason, the only place the lane says it. `null` whenever a
	 * create renders, and in the first run, where the canvas's empty state says it.
	 */
	note: string | null;
}

/** A console's footer. */
export interface ConsoleFooterZone {
	/** Invite member, for an `invite_members` holder only. */
	invite: LaneCreate | null;
	/** The acting switch. */
	actAs: ContextSwitchCopy;
	/** The Settings hub, for a viewer who may open one of its modules. */
	settings: LaneHubRow | null;
}

/** The roster index's lane; its rows come from {@link laneRosterList}. */
export interface RosterLaneZones {
	header: RosterHeaderZone;
	footer: RosterFooterZone;
}

/** A console's lane. */
export interface ConsoleLaneZones {
	header: ConsoleHeaderZone;
	views: ConsoleViewsZone;
	footer: ConsoleFooterZone;
}

/** The roster index's lane inputs. */
export interface RosterLaneInput {
	view: "roster";
	kind: WorkspaceKind;
	/** Invitations awaiting the viewer. */
	invitationCount: number;
	/** Whether the viewer may create another entity of this kind (the roster's `canCreate`). */
	canCreate: boolean;
	/** The roster's `createBlockedReason` — the plan's words for why `canCreate` is false. */
	createBlockedReason?: string | null;
	/**
	 * The roster's first run (`roster-model.ts` `isFirstRun`): no entity of this kind and nothing to
	 * answer. The canvas's empty state then says the plan's reason, so the lane does not repeat it.
	 */
	firstRun?: boolean;
}

/** A console's lane inputs. */
export interface ConsoleLaneInput {
	view: "console";
	kind: WorkspaceKind;
	name: string;
	handle: string;
	status: WorkspaceStatus;
	/** Whether the session is acting as this entity (`WorkspaceDetail.isActing`). */
	acting: boolean;
	/** The server-resolved effective capabilities (`WorkspaceDetail.viewerCapabilities`). */
	capabilities: readonly WorkspaceCapability[];
	/** The module being rendered. */
	module: ModuleKey | null;
	/** The channel being rendered (its slug) on a `channels` route, else `null`/absent. */
	channel?: string | null;
	/** The listing being rendered (its slug) on a `catalogue` route, else `null`/absent. */
	listing?: string | null;
}
// #endregion

// #region Zone composition
/** The partitions the lane can show — the canvas's set minus Archived. */
export type LanePartition = Exclude<RosterTab, "archived">;

/** One of the roster's tabs. */
export interface LaneTab {
	value: LanePartition;
	label: string;
}

/** The invitations addressed to the viewer, as a tab. */
const INVITES_TAB: LaneTab = { value: "invitations", label: "Invites" };

/**
 * The roster's tabs. Teams are one list and the invitations beside it: a person belongs to a few teams,
 * and the role each row states is all the split a short list needs. Businesses keep All · Owned ·
 * Member, in the canvas filter's own words, because owning a company and working for one are different
 * jobs. Archived stays the canvas's.
 */
export const ROSTER_LANE_TABS: Readonly<Record<WorkspaceKind, readonly LaneTab[]>> = {
	team: [{ value: "all", label: "My teams" }, INVITES_TAB],
	business: [
		{ value: "all", label: "All" },
		{ value: "owned", label: "Owned" },
		{ value: "member", label: "Member" },
		INVITES_TAB,
	],
};

/**
 * The lane's reading of the shared roster partition. The partition is one value across the lane and the
 * canvas (`rosterTab`), and the canvas can hold one the lane has no tab for: Archived, and on Teams the
 * Owned and Member filters. Those read as the whole list here, so the lane's rows always match a tab
 * that is lit, whichever root picked the partition or whatever `?view=` the page loaded with.
 */
export function lanePartition(kind: WorkspaceKind, tab: RosterTab): LanePartition {
	return ROSTER_LANE_TABS[kind].find((t) => t.value === tab)?.value ?? "all";
}

/** What the lane holds for what the viewer is looking at. Total: every input yields a composition. */
export function laneZones(input: RosterLaneInput): RosterLaneZones;
export function laneZones(input: ConsoleLaneInput): ConsoleLaneZones;
export function laneZones(
	input: RosterLaneInput | ConsoleLaneInput,
): RosterLaneZones | ConsoleLaneZones {
	const copy = kindCopy(input.kind);

	if (input.view === "roster") {
		const blocked = !input.canCreate && !input.firstRun;
		return {
			header: {
				tabs: { label: `Show ${copy.plural}`, options: ROSTER_LANE_TABS[input.kind] },
				search: { label: `Search ${copy.plural}`, placeholder: `Find a ${copy.noun}…` },
			},
			footer: {
				create: input.canCreate ? { label: `New ${copy.noun}`, shortLabel: "New" } : null,
				invitations: { label: "Invitations", waiting: input.invitationCount },
				note: blocked ? rosterCreateNote(input.kind, input.createBlockedReason) : null,
			},
		};
	}

	const rows = hubRows(input);
	const sections: LaneHubSection[] = [
		{ id: "operations" as const, label: "Core operations", rows: rows.operations },
	].filter((s) => s.rows.length > 0);
	const onChannel = input.module === "channels";
	return {
		header: {
			back: { href: copy.base, label: `Back to all ${copy.plural}` },
			status: statusTag(input.status),
			menuLabel: `${copy.Noun} actions`,
			publish: publishAction(input),
			identity: consoleIdentityLink(input),
			search: { label: `Search ${input.name}`, placeholder: "Find views, channels, people…" },
		},
		views: {
			sections,
			catalogue: rows.catalogue ? catalogueZone(input, rows.catalogue) : null,
			channels: mayViewModule("channels", input.kind, input.capabilities)
				? {
					label: "Channels",
					base: workspaceHref(input.kind, input.handle, "channels"),
					active: onChannel ? (input.channel ?? null) : null,
					createLabel: "New channel",
					canCreate: input.status !== "archived",
				}
				: null,
			activeHub: onChannel ? null : hubOf(input.module)?.key ?? null,
		},
		footer: {
			invite: input.capabilities.includes("invite_members") ? { label: "Invite" } : null,
			actAs: contextSwitchCopy(input.kind, input.name, input.acting),
			settings: rows.settings,
		},
	};
}

/**
 * Where the console's identity — the entity's mark and its name — leads. For a viewer who edits the
 * profile (`edit_profile`), the console's own Profile, which hosts the public page's editors (Decision
 * #715); for anyone else, the public page while it is live (`/@handle`, the visitor's address). A
 * draft or archived entity's page answers only its members, under a notice, so a viewer who cannot
 * edit it gets plain text rather than a link to that notice.
 */
export function consoleIdentityLink(
	input: Pick<ConsoleLaneInput, "kind" | "handle" | "status" | "capabilities" | "module">,
): ConsoleIdentityLink | null {
	if (mayViewModule("profile", input.kind, input.capabilities)) {
		return {
			href: workspaceHref(input.kind, input.handle, "profile"),
			current: input.module === "profile",
			hint: "Open its profile",
		};
	}
	if (input.status !== "active") return null;
	return { href: `/@${input.handle}`, current: false, hint: "Open its public profile" };
}

/** The viewer's hubs as lane rows, split by zone; Catalogue and Settings are one hub each. */
function hubRows(
	input: ConsoleLaneInput,
): {
	operations: LaneHubRow[];
	catalogue: LaneHubRow | null;
	settings: LaneHubRow | null;
} {
	const active = input.module === "channels" ? null : hubOf(input.module)?.key ?? null;
	const toRow = (hub: ViewerHub): LaneHubRow => ({
		key: hub.hub.key,
		label: hub.label,
		glyph: hub.hub.glyph,
		href: workspaceHref(input.kind, input.handle, hub.modules[0].key),
		active: hub.hub.key === active,
		modules: hub.modules.map((m) => ({ key: m.key })),
		blurb: hub.hub.blurb,
	});
	const hubs = hubsForViewer(input.kind, input.capabilities);
	const catalogue = hubs.find((h) => h.hub.zone === "catalogue");
	const settings = hubs.find((h) => h.hub.zone === "footer");
	return {
		operations: hubs.filter((h) => h.hub.zone === "operations").map(toRow),
		catalogue: catalogue ? toRow(catalogue) : null,
		settings: settings ? toRow(settings) : null,
	};
}

/**
 * The Catalogue section for the hub row the viewer may open. "+" opens the create modal over the page
 * from everywhere (Decision #788): a button on the console, and elsewhere a link to the console with it
 * open (`?create=1`), so the row still opens in a new tab.
 */
function catalogueZone(input: ConsoleLaneInput, row: LaneHubRow): LaneCatalogueZone {
	const listing = input.module === "catalogue" ? input.listing ?? null : null;
	const current = input.module === "catalogue" && listing === null;
	return {
		row,
		team: input.handle,
		listing,
		current,
		createLabel: "New listing",
		createInPlace: current,
		createHref: consoleHref({ team: input.handle, createOpen: true }),
		canCreate: input.status !== "archived",
	};
}

/** The lifecycle status as a `Tag`'s words and tone (`roster-model.ts`). */
export { statusTag };

/**
 * The acting switch's copy. Entering a console is not acting as the entity, so the switch says which
 * of the two the press does, and while it is in flight it names the DESTINATION.
 */
export function contextSwitchCopy(
	kind: WorkspaceKind,
	name: string,
	acting: boolean,
): ContextSwitchCopy {
	const noun = kindCopy(kind).noun;
	return acting
		? {
			action: "exit",
			label: "Stop acting",
			ariaLabel: `Stop acting as ${name}`,
			busyLabel: "Switching back to you…",
		}
		: {
			action: "enter",
			label: `Act as ${noun}`,
			ariaLabel: `Act as ${noun}: ${name}`,
			busyLabel: `Switching to ${name}…`,
		};
}

// #endregion

// #region Roster rows
/** What the roster lane lists for a partition. */
export type RosterList =
	| { mode: "entities"; rows: WorkspaceSummary[] }
	| { mode: "invitations"; rows: IncomingInvite[] };

/**
 * The roster lane's rows for a partition and a search term. Entities are the canvas's own partition
 * (`filterRoster`, so the lane and the cards never disagree), with the viewer's OWNED entities first —
 * each group keeps the server's order. The Invitations partition lists the invitations instead.
 */
export function laneRosterList(
	items: readonly WorkspaceSummary[],
	invitations: readonly IncomingInvite[],
	tab: RosterTab,
	search = "",
): RosterList {
	const needle = search.trim().toLowerCase();
	if (tab === "invitations") {
		return {
			mode: "invitations",
			rows: invitations.filter((invite) =>
				!needle ||
				invite.workspaceName.toLowerCase().includes(needle) ||
				invite.workspaceHandle.toLowerCase().includes(needle)
			),
		};
	}
	const rows = filterRoster(items, tab, search);
	return {
		mode: "entities",
		rows: [...rows.filter((r) => r.isOwner), ...rows.filter((r) => !r.isOwner)],
	};
}

/**
 * One entity row's quiet line: `Owner · 4 members`. It opens with "Acting" on the entity the session is
 * acting as, and closes with the lifecycle word when that is not Active, the state every healthy one is
 * in. Words, never chips (§B.11).
 */
export function laneEntityFacts(entity: WorkspaceSummary, acting = false): string {
	return [
		acting && "Acting",
		roleLabel(entity.role),
		`${entity.memberCount} member${entity.memberCount === 1 ? "" : "s"}`,
		lifecycleTag(entity.status)?.label,
	].filter(Boolean).join(" · ");
}

/** One invitation row's quiet line: the offered role and when it was sent. */
export function laneInviteFacts(invite: IncomingInvite): string {
	return `Invited as ${invite.roleLabel} · ${invite.sentAt}`;
}
// #endregion

// #region Module signals
/**
 * A per-module mark on its row. A **count** is a queue whose size is the useful fact (invitations to
 * answer, spend requests to decide); a **dot** is "something here wants you" where a number would
 * mislead (§B.6 · §D.1).
 */
export interface ModuleSignal {
	dot?: boolean;
	count?: number;
}

/** Signals by module key. An absent key draws no mark. */
export type ModuleSignals = Partial<Record<ModuleKey, ModuleSignal>>;

/**
 * What needs attention, per module — computed once and shared by the open lane's rows and the closed
 * lane's icons, so the two can never disagree. Nothing merely large gets a mark: a module is not "attention"
 * because it holds a lot.
 */
export function laneSignals(
	detail: Pick<
		WorkspaceDetail,
		"invites" | "spend" | "verification" | "kind" | "viewerCapabilities"
	>,
): ModuleSignals {
	const out: ModuleSignals = {};
	if (detail.invites.length > 0) out.invitations = { count: detail.invites.length };
	const awaitingDecision = detail.spend?.approvals.pending.length ?? 0;
	if (awaitingDecision > 0) out.spend = { count: awaitingDecision };
	// Verification is a section of Settings (Decision #713): the dot marks Settings, and only for a
	// viewer who may open that section — never a mark that leads to nothing they can do.
	if (
		detail.verification !== "verified" &&
		canOpenVerification(detail.kind, detail.viewerCapabilities)
	) out.settings = { dot: true };
	return out;
}

/**
 * The verification state's WORDS (`KYC needed`), so the meaning survives a colour-blind palette and
 * greyscale — the closed lane's ring colour alone is not a channel.
 */
export function verificationWords(
	kind: WorkspaceKind,
	state: WorkspaceDetail["verification"],
): string {
	const instrument = kindCopy(kind).verification;
	if (state === "verified") return `${instrument} verified`;
	if (state === "pending") return `${instrument} in review`;
	return `${instrument} needed`;
}

/** The words a module's mark stands for — folded into the row's accessible name. */
export function signalLabel(signal: ModuleSignal | undefined): string | null {
	if (!signal) return null;
	if (signal.count && signal.count > 0) return `${signal.count} waiting`;
	return signal.dot ? "needs attention" : null;
}

/**
 * A hub row's mark — its modules' marks folded: the queues' counts summed, else a dot when any module
 * wants attention, else none.
 */
export function hubSignal(
	modules: readonly Pick<WorkspaceModule, "key">[],
	signals: ModuleSignals,
): ModuleSignal | undefined {
	const count = modules.reduce((sum, m) => sum + (signals[m.key]?.count ?? 0), 0);
	if (count > 0) return { count };
	return modules.some((m) => signals[m.key]?.dot) ? { dot: true } : undefined;
}

/** A channel's unread mark — a plain count, folded into the row's accessible name. */
export function channelUnreadLabel(unread: number): string | null {
	if (unread <= 0) return null;
	return `${unread} unread`;
}
// #endregion

// #region Catalogue listings
/** One listing as the Catalogue section lists it — the lane's projection of a `ListingSummary`. */
export interface LaneListing {
	/** The listing's `svc-…` / `prd-…` slug — its address. */
	id: string;
	title: string;
	kind: CatalogueKind;
	status: ListingStatus;
	cover: string | null;
	needsAttention: boolean;
}

/** The team's listings as the lane holds them: the first page, and how many the console lists. */
export interface LaneListings {
	items: LaneListing[];
	total: number;
}

/**
 * The Catalogue section's read. A failure is never drawn as an empty catalogue: "no listings yet" is a
 * claim about the team's work, and a false one when the truth is that it could not be read.
 */
export type LaneListingsRead =
	| { ok: true; listings: LaneListings }
	| { ok: false; message: string };

/** How many listings the section lists before it hands the rest to the console. */
export const LANE_LISTING_LIMIT = 20;

/**
 * The section's read: the console's resting statuses (everything but Archived), newest first, one
 * lane's worth — so its "View all" count is the count the console opens on.
 */
export const LANE_LISTING_PARAMS: CatalogueListParams = {
	type: "all",
	status: [...DEFAULT_CONSOLE_STATUSES],
	sort: "recent",
	limit: LANE_LISTING_LIMIT,
};

/** Project a catalogue page onto the section's listings, keeping the lane's first page. */
export function laneListingsOf(page: Pick<CataloguePage, "items" | "total">): LaneListings {
	return {
		items: page.items.slice(0, LANE_LISTING_LIMIT).map((l) => ({
			id: l.id,
			title: l.title,
			kind: l.kind,
			status: l.status,
			cover: l.cover,
			needsAttention: l.needsAttention,
		})),
		total: page.total,
	};
}

/** One listing row as the section draws it. */
export interface LaneListingRow extends LaneListing {
	href: string;
	/** Whether this listing is the one being rendered. */
	active: boolean;
	/** The lifecycle word for a listing that is not live ("Draft" · "Paused"), else `null`. */
	state: string | null;
}

/** The section's rows, and the console link that stands in for the listings it leaves out. */
export interface LaneListingRows {
	rows: LaneListingRow[];
	/** "View all 34 listings" when the console lists more than the lane, else `null`. */
	more: { label: string; href: string } | null;
}

const LISTING_STATE: Record<ListingStatus, string | null> = {
	published: null,
	draft: "Draft",
	paused: "Paused",
	archived: "Archived",
};

/** The section's rows for a read, each linking to its listing in the team's item workspace. */
export function laneListingRows(listings: LaneListings, zone: LaneCatalogueZone): LaneListingRows {
	const rows = listings.items.map((l) => ({
		...l,
		href: listingWorkspaceHref(l.id, { team: zone.team }),
		active: l.id === zone.listing,
		state: LISTING_STATE[l.status],
	}));
	const more = listings.total > rows.length
		? { label: `View all ${listings.total} listings`, href: zone.row.href }
		: null;
	return { rows, more };
}
// #endregion

// #region Console search
/** One search hit. */
export interface LaneSearchHit {
	key: string;
	label: string;
	/** One line of context in the meta register, or `null`. */
	meta: string | null;
	href: string;
}

/** The hits by kind, in lane order; a group with no hit is left out. */
export interface LaneSearchGroup {
	id: "views" | "channels" | "projects" | "people";
	label: string;
	hits: LaneSearchHit[];
}

/** What the console search reads — the lane's own rows and the console read's lists. */
export interface LaneSearchSources {
	rows: readonly Pick<LaneHubRow, "key" | "label" | "href" | "blurb">[];
	channels: readonly { slug: string; topic: string | null }[];
	channelBase: string | null;
	projects: readonly { id: string; title: string; href: string; counterparty: string }[];
	people: readonly { id: string; name: string; handle: string }[];
	/** The Members module, where a person's hit opens their drawer; `null` when not openable. */
	membersHref: string | null;
}

/** How many hits a group shows. */
export const SEARCH_GROUP_LIMIT = 5;

/** How long the typeahead waits after the last keystroke before it filters, in ms. */
export const SEARCH_DEBOUNCE_MS = 150;

/** Whether `needle` occurs in any of `fields`, ignoring case. */
function matches(needle: string, ...fields: (string | null | undefined)[]): boolean {
	return fields.some((f) => !!f && f.toLowerCase().includes(needle));
}

/**
 * The console search — views, channels, projects and people whose name (or handle, topic,
 * counterparty) contains the query, each group capped at {@link SEARCH_GROUP_LIMIT}. `null` while the
 * query is blank: the lane then shows its zones.
 */
export function consoleSearch(query: string, sources: LaneSearchSources): LaneSearchGroup[] | null {
	const needle = query.trim().toLowerCase();
	if (!needle) return null;
	const cap = <T>(list: T[]): T[] => list.slice(0, SEARCH_GROUP_LIMIT);
	const groups: LaneSearchGroup[] = [
		{
			id: "views",
			label: "Views",
			hits: cap(sources.rows.filter((r) => matches(needle, r.label, r.blurb))).map((r) => ({
				key: `view:${r.key}`,
				label: r.label,
				meta: null,
				href: r.href,
			})),
		},
		{
			id: "channels",
			label: "Channels",
			hits: sources.channelBase
				? cap(sources.channels.filter((c) => matches(needle, c.slug, c.topic))).map((c) => ({
					key: `channel:${c.slug}`,
					label: `# ${c.slug}`,
					meta: c.topic,
					href: `${sources.channelBase}/${encodeURIComponent(c.slug)}`,
				}))
				: [],
		},
		{
			id: "projects",
			label: "Projects",
			hits: cap(sources.projects.filter((p) => matches(needle, p.title, p.counterparty))).map((
				p,
			) => ({
				key: `project:${p.id}`,
				label: p.title,
				meta: p.counterparty || null,
				href: p.href,
			})),
		},
		{
			id: "people",
			label: "People",
			hits: sources.membersHref
				? cap(sources.people.filter((m) => matches(needle, m.name, m.handle))).map((m) => ({
					key: `person:${m.id}`,
					label: m.name,
					meta: `@${m.handle}`,
					href: `${sources.membersHref}?member=${encodeURIComponent(m.handle)}`,
				}))
				: [],
		},
	];
	return groups.filter((g) => g.hits.length > 0);
}
// #endregion
