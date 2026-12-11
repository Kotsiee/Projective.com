import {
	type BusinessMoneyTile,
	canOpenFinance,
	type WorkspaceDetail,
	workspaceHref,
} from "@projective/types/workspace";
import type { MoneyView as MoneyFigure } from "@projective/types/finance";
import { formatPercentBp } from "@projective/types/finance/format";
import type { HomeDiscovery } from "@projective/types/home";
import { businessMoney } from "./overview-model.ts";
import { readinessStrip, type ReadinessStripModel } from "./readiness-model.ts";

/**
 * console-overview-model — the pure rules behind the console's Overview (Decision #713): the hero's
 * facts, which readiness strip shows, and the entity's own rail panels beside `/home`'s shared grid
 * (Roster & split for a team; Wallet and Recent escrow & spend for a business).
 *
 * Everything here reads the console's `WorkspaceDetail` or the shared home view model, so a panel is
 * exactly what the read carried: no money a viewer was not answered, no figure without a source.
 */

// #region Readiness
/** The split pill under the hero: a team's Discovery Score, a business's Readiness Score, or nothing. */
export type ConsoleReadiness =
	| { kind: "discovery"; discovery: HomeDiscovery }
	| { kind: "readiness"; model: ReadinessStripModel }
	| { kind: "none" };

/**
 * Which split pill the Overview shows (Decision #715, replacing #713's "Get set up 3 of 5" checklist).
 * A team — draft or live — is judged on its canonical Discovery Score (owner ruling A), read only by a
 * member who edits its profile, so anyone else sees none. A business shows its Readiness Score to every
 * member until every step is done; a step a member may not take is muted, never hidden.
 */
export function consoleReadiness(input: {
	detail: Pick<
		WorkspaceDetail,
		"kind" | "id" | "handle" | "readiness" | "viewerCapabilities" | "members"
	>;
	discovery: HomeDiscovery | null;
}): ConsoleReadiness {
	const { detail, discovery } = input;
	if (detail.kind === "team") {
		return discovery && (discovery.score || discovery.note)
			? { kind: "discovery", discovery }
			: { kind: "none" };
	}
	const readiness = detail.readiness;
	if (!readiness || readiness.score >= readiness.maxScore) return { kind: "none" };
	return { kind: "readiness", model: readinessStrip(readiness, detail) };
}
// #endregion

// #region Hero
/** The hero's line of facts, in reading order. */
export interface HeroFacts {
	handle: string;
	/** "Draft" or "Archived"; a live entity says nothing about its lifecycle. */
	lifecycle: string | null;
	/** "Gold standing" — every member sees the rung (Decision #713, R2). */
	standing: string | null;
	/** Whether the session is acting as this entity right now. */
	acting: boolean;
}

const LIFECYCLE_WORD: Readonly<Record<WorkspaceDetail["status"], string | null>> = {
	draft: "Draft",
	active: null,
	archived: "Archived",
};

/** The hero's facts for one entity. The standing rung is the profile read's, else the detail's. */
export function heroFacts(
	detail: Pick<WorkspaceDetail, "handle" | "status" | "standing" | "isActing">,
	standingRung: string | null,
): HeroFacts {
	const rung = standingRung ?? detail.standing;
	return {
		handle: `@${detail.handle}`,
		lifecycle: LIFECYCLE_WORD[detail.status],
		standing: rung ? `${rung} standing` : null,
		acting: detail.isActing,
	};
}
// #endregion

// #region Hero kebab
/** The console hero's `···` rows, as plain links (Decision #718). */
export interface HeroMenuRow {
	key: "public" | "profile" | "settings";
	label: string;
	icon: "globe" | "user" | "settings";
	href: string;
}

/**
 * The console hero's kebab, in order: the entity's public page (once it is listed), its Profile in the
 * console, then its settings — each only where the viewer may open it. Empty only for a draft's plain
 * member, who then gets no kebab at all.
 */
export function heroMenuRows(input: {
	handle: string;
	publicPage: boolean;
	profileHref: string | null;
	settingsHref: string | null;
	kind: "team" | "business";
}): HeroMenuRow[] {
	const noun = input.kind === "team" ? "Team" : "Business";
	return [
		...(input.publicPage
			? [{
				key: "public" as const,
				label: "View public page",
				icon: "globe" as const,
				href: `/@${input.handle}`,
			}]
			: []),
		...(input.profileHref
			? [{
				key: "profile" as const,
				label: "Edit profile",
				icon: "user" as const,
				href: input.profileHref,
			}]
			: []),
		...(input.settingsHref
			? [{
				key: "settings" as const,
				label: `${noun} settings`,
				icon: "settings" as const,
				href: input.settingsHref,
			}]
			: []),
	];
}
// #endregion

// #region Roster & split (team)
/** How many members the rail lists before "and N more". */
export const ROSTER_LIMIT = 6;

/** One member on the team's rail. */
export interface RosterRow {
	key: string;
	name: string;
	handle: string;
	avatar: string;
	/** Their role's title, or the member's own. */
	role: string | null;
	/** Their stake of the team's payouts ("40%"), when the viewer was answered the split. */
	share: string | null;
}

/** A team's Roster & split panel. */
export interface RosterPanel {
	rows: RosterRow[];
	/** Active members beyond {@link ROSTER_LIMIT}. */
	more: number;
	/** The members page. */
	href: string;
	/** The payout split's page, when the viewer may open it. */
	splitHref: string | null;
}

/** A share in basis points as a percentage: 4000 → "40%", 3333 → "33.33%" ({@link formatPercentBp}). */
export function shareLabel(bp: number): string {
	return formatPercentBp(bp);
}

/**
 * A team's active members, the largest stake first, with each one's share of the split when the read
 * carried the payout policy (`manage_finances`, Decision #233). A business has none.
 */
export function rosterPanel(detail: WorkspaceDetail): RosterPanel | null {
	if (detail.kind !== "team") return null;
	const stakes = new Map((detail.payout?.stakes ?? []).map((s) => [s.memberId, s.shareBp]));
	const roleName = new Map(detail.roles.map((r) => [r.id, r.name]));
	const active = detail.members.filter((m) => m.state === "active");
	const ordered = [...active].sort((a, b) =>
		(stakes.get(b.id) ?? -1) - (stakes.get(a.id) ?? -1) || a.name.localeCompare(b.name)
	);
	return {
		rows: ordered.slice(0, ROSTER_LIMIT).map((m) => {
			const bp = stakes.get(m.id);
			return {
				key: m.id,
				name: m.name,
				handle: m.handle,
				avatar: m.avatar,
				role: m.title ?? roleName.get(m.roleId) ?? null,
				share: bp === undefined ? null : shareLabel(bp),
			};
		}),
		more: Math.max(0, ordered.length - ROSTER_LIMIT),
		href: workspaceHref("team", detail.handle, "members"),
		splitHref: detail.payout ? workspaceHref("team", detail.handle, "payouts") : null,
	};
}
// #endregion

// #region Wallet (business)
/** One figure on the business's Wallet panel. */
export interface WalletFigure {
	key: "available" | "committed" | "awaitingApproval" | "spent30d";
	label: string;
	money: MoneyFigure;
}

/** A business's Wallet panel: its default currency's four figures and the hand-off. */
export interface WalletPanel {
	currency: string | null;
	figures: WalletFigure[];
	/** Other wallet currencies the business also holds. */
	otherCurrencies: string[];
	/** The pooled wallet, viewed. */
	href: string;
}

const WALLET_FIGURES: ReadonlyArray<[WalletFigure["key"], string]> = [
	["available", "Available"],
	["committed", "In escrow"],
	["awaitingApproval", "Awaiting approval"],
	["spent30d", "Spent, last 30 days"],
];

/**
 * A business's Wallet panel, exactly when its money band renders (`businessMoney`: the viewer may
 * open Finance). The figures are BB9's tiles, the business's default currency first.
 */
export function walletPanel(detail: WorkspaceDetail): WalletPanel | null {
	const band = businessMoney(detail);
	if (!band) return null;
	const [first, ...rest] = band.tiles as BusinessMoneyTile[];
	return {
		currency: first?.currency ?? null,
		figures: first ? WALLET_FIGURES.map(([key, label]) => ({ key, label, money: first[key] })) : [],
		otherCurrencies: rest.map((t) => t.currency),
		href: band.walletHref,
	};
}
// #endregion

// #region Recent escrow & spend (business)
/** How many money movements the panel lists. */
export const SPEND_LIMIT = 5;

/** One money movement in the business's stream. */
export interface SpendRow {
	key: string;
	text: string;
	actor: string | null;
	at: string;
	href: string | null;
}

/** A business's Recent escrow & spend panel. */
export interface SpendPanel {
	rows: SpendRow[];
	/** Spend requests awaiting a decision. */
	pending: number;
	/** The Spend page, when the viewer may open it; else Finance. */
	href: string;
}

/**
 * A business's latest money movements (escrow funded and released, spend approved), newest first,
 * and its open spend requests — for a viewer who may open Finance; the stream's money entries were
 * already withheld from anyone else by the read.
 */
export function spendPanel(detail: WorkspaceDetail): SpendPanel | null {
	if (detail.kind !== "business") return null;
	if (!canOpenFinance("business", detail.viewerCapabilities)) return null;
	const rows = detail.activity
		.filter((e) => e.kind === "money")
		.sort((a, b) => Date.parse(b.occurredAt ?? b.at) - Date.parse(a.occurredAt ?? a.at))
		.slice(0, SPEND_LIMIT)
		.map((e) => ({
			key: e.id,
			text: e.text,
			actor: e.actor,
			at: e.occurredAt ?? e.at,
			href: e.href,
		}));
	return {
		rows,
		pending: detail.spend?.approvals.pending.length ?? 0,
		href: workspaceHref("business", detail.handle, detail.spend ? "spend" : "finance"),
	};
}
// #endregion
