import type { IconName } from "@ui/icons/core/paths.tsx";
import {
	HOME_TAB_PATH,
	type HomeActivityCategory,
	type HomeActivityKind,
	type HomeAttentionKind,
	type HomeContextKind,
	type HomeTab,
	type HomeWorkInHand,
} from "@projective/types/home";

/**
 * home-view — the words, glyphs and addresses the `/home` interface draws from its view model. Pure,
 * DOM-free and free of every server import, so the server components and the header island share it
 * and a unit test reads it whole. Every time is formatted here, once, in the viewer's own locale and
 * zone, so the server render is the page.
 */

// #region Glyphs
/**
 * A glyph this interface draws, by its `@projective/ui/icons` name — read from the registry's own
 * CSS-free module, since the icon component imports its stylesheet and a unit test leaves it out.
 */
export type HomeGlyph = IconName;
// #endregion

// #region Tabs
/** One tab of the header's strip. */
export interface HomeTabLink {
	key: HomeTab;
	label: string;
	href: string;
	current: boolean;
}

/** Where a seller finds an open brief to send a proposal on — Explore's projects category. */
export const OPEN_BRIEFS_HREF = "/explore?category=projects";

/** Each page tab's name: the strip's words, and what a swap's arrival is announced by. */
export const TAB_LABEL: Readonly<Record<HomeTab, string>> = {
	overview: "Overview",
	analytics: "Analytics",
	activity: "Activity",
};

/**
 * The tab strip: Overview · Analytics · Activity, with Analytics left out for a 13–17 account, which
 * holds no money or selling figures (Decision #192) — the route sends it home anyway.
 */
export function homeTabs(kind: HomeContextKind, current: HomeTab): HomeTabLink[] {
	return (["overview", "analytics", "activity"] as const)
		.filter((key) => key !== "analytics" || kind !== "restricted")
		.map((key) => ({
			key,
			label: TAB_LABEL[key],
			href: HOME_TAB_PATH[key],
			current: key === current,
		}));
}
// #endregion

// #region Greeting (Decision #676)
/** The hour (0–23) of an instant on the viewer's own clock; `null` for an unknown zone. */
export function localHour(iso: string, timeZone: string): number | null {
	const at = new Date(iso);
	if (Number.isNaN(at.getTime())) return null;
	try {
		const hour = new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone })
			.formatToParts(at).find((p) => p.type === "hour")?.value;
		const n = hour === undefined ? NaN : Number(hour);
		return Number.isInteger(n) ? n % 24 : null;
	} catch {
		return null;
	}
}

/**
 * The band's salutation for the hour on the viewer's clock: morning from 5, afternoon from 12,
 * evening from 18; through the small hours, and whenever the zone cannot be read, "Welcome back".
 */
export function greetingAt(iso: string, timeZone: string): string {
	const hour = localHour(iso, timeZone);
	if (hour === null || hour < 5) return "Welcome back";
	if (hour < 12) return "Good morning";
	if (hour < 18) return "Good afternoon";
	return "Good evening";
}

/**
 * The name a greeting addresses: a person's first name, or their handle when they gave no name (the
 * identity then reads `@handle`). An entity's home is addressed by the entity's whole name.
 */
export function greetingName(displayName: string, person: boolean): string {
	const name = displayName.trim();
	if (!person || name.startsWith("@")) return name;
	return name.split(/\s+/)[0] ?? name;
}
// #endregion

// #region Attention
/** The verb on an attention row's one action — repeated per row, so always a text button (§B.8.2). */
export const ATTENTION_ACTION: Readonly<Record<HomeAttentionKind, string>> = {
	submission_review: "Review",
	ticket_needs_funding: "Fund",
	application_pending: "Decide",
	join_request: "Answer",
	spend_approval: "Decide",
	quote_response: "Reply",
	claim_expiring: "Start",
	ticket_in_progress: "Open",
	revision_requested: "Revise",
	fair_exit_contest: "Review",
	stage_invitation: "Answer",
	quote_request: "Reply",
};

/** Each attention kind's leading glyph. */
export const ATTENTION_ICON: Readonly<Record<HomeAttentionKind, HomeGlyph>> = {
	submission_review: "submission",
	ticket_needs_funding: "wallet",
	application_pending: "user-plus",
	join_request: "user-plus",
	spend_approval: "wallet",
	quote_response: "message",
	claim_expiring: "hourglass",
	ticket_in_progress: "ticket",
	revision_requested: "refresh",
	fair_exit_contest: "flag",
	stage_invitation: "mail",
	quote_request: "message",
};
// #endregion

// #region Checklist
const CHECKLIST_ICON: Readonly<Record<string, HomeGlyph>> = {
	email: "mail",
	email_verified: "mail",
	profile: "user",
	account: "user",
	avatar: "user",
	profile_copy: "edit",
	skills: "star",
	payout: "shield-check",
	verification: "shield-check",
	hours: "clock",
	working_hours: "clock",
	first_offer: "service",
	first_project: "projects",
	invite: "user-plus",
	money: "wallet",
	fund: "wallet",
	publish: "globe",
};

/** A checklist step's glyph; a step this build has no glyph for reads the neutral circle. */
export function checklistIcon(key: string): HomeGlyph {
	return CHECKLIST_ICON[key] ?? "circle";
}
// #endregion

// #region Activity
/** The filter tabs' words. */
export const ACTIVITY_CATEGORY_LABEL: Readonly<Record<HomeActivityCategory, string>> = {
	all: "All",
	money: "Escrow & payouts",
	work: "Stages & submissions",
	team: "Team & membership",
};

/** Each event kind's glyph. */
export const ACTIVITY_ICON: Readonly<Record<HomeActivityKind, HomeGlyph>> = {
	escrow_held: "lock",
	escrow_released: "unlock",
	payment: "wallet",
	sale: "wallet",
	funds_added: "arrow-down-left",
	payout: "arrow-up-right",
	transfer: "switch",
	refund: "arrow-down-left",
	fee: "document",
	stage_approved: "check",
	submission_uploaded: "submission",
	submission_reviewed: "check",
	member_joined: "user-plus",
	project_status_changed: "projects",
	other: "circle",
};

/** The address of a filter's first page. */
export function activityCategoryHref(
	category: HomeActivityCategory,
	base: string = HOME_TAB_PATH.activity,
): string {
	return category === "all" ? base : `${base}?category=${category}`;
}

/** The address of the page after this one. */
export function activityNextHref(
	category: HomeActivityCategory,
	cursor: string,
	base: string = HOME_TAB_PATH.activity,
): string {
	const params = new URLSearchParams();
	if (category !== "all") params.set("category", category);
	params.set("before", cursor);
	return `${base}?${params.toString()}`;
}
// #endregion

// #region Time
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function plural(n: number, unit: string): string {
	return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/** A span in its largest whole unit: "3 days", "5 hours", "12 minutes", "1 minute". */
export function spanLabel(ms: number): string {
	const abs = Math.abs(ms);
	if (abs >= DAY) return plural(Math.floor(abs / DAY), "day");
	if (abs >= HOUR) return plural(Math.floor(abs / HOUR), "hour");
	return plural(Math.max(1, Math.floor(abs / MINUTE)), "minute");
}

/** A deadline as the queue says it: "3 days left", "Overdue by 2 hours"; `null` for none. */
export function timeRemaining(dueAt: string | null, now: number): string | null {
	if (!dueAt) return null;
	const due = Date.parse(dueAt);
	if (!Number.isFinite(due)) return null;
	return due <= now ? `Overdue by ${spanLabel(now - due)}` : `${spanLabel(due - now)} left`;
}

/** A date and time in the viewer's locale and zone: "Tue 1 Dec, 14:30". */
export function formatWhen(iso: string, locale: string, timeZone: string): string {
	const at = new Date(iso);
	if (Number.isNaN(at.getTime())) return "";
	try {
		return new Intl.DateTimeFormat(locale, {
			weekday: "short",
			day: "numeric",
			month: "short",
			hour: "2-digit",
			minute: "2-digit",
			timeZone,
		}).format(at);
	} catch {
		return at.toISOString().slice(0, 16).replace("T", " ");
	}
}

/** A date alone in the viewer's locale and zone: "Tue 1 Dec". */
export function formatDate(iso: string, locale: string, timeZone: string): string {
	const at = new Date(iso);
	if (Number.isNaN(at.getTime())) return "";
	try {
		return new Intl.DateTimeFormat(locale, {
			weekday: "short",
			day: "numeric",
			month: "short",
			timeZone,
		})
			.format(at);
	} catch {
		return at.toISOString().slice(0, 10);
	}
}

/** What the work-in-hand figure means, for its `?` hint (Decision #769). */
export const WORK_IN_HAND_HINT =
	"When the work you hold should be finished, at your usual pace. Clients who need work by a date see sellers who can make it first.";

/** The work-in-hand figure in the viewer's locale and zone: "Until 20 Dec", or "None". */
export function workInHandText(work: HomeWorkInHand, locale: string, timeZone: string): string {
	const at = work.until === null ? null : new Date(work.until);
	if (!at || Number.isNaN(at.getTime())) return "None";
	try {
		const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone });
		return `Until ${day.format(at)}`;
	} catch {
		return `Until ${at.toISOString().slice(0, 10)}`;
	}
}

/** A time alone in the viewer's locale and zone: "14:30". */
export function formatTime(iso: string, locale: string, timeZone: string): string {
	const at = new Date(iso);
	if (Number.isNaN(at.getTime())) return "";
	try {
		return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", timeZone }).format(
			at,
		);
	} catch {
		return at.toISOString().slice(11, 16);
	}
}

/** A day heading in the viewer's locale and zone: "Today", "Tomorrow", else "Wed 2 Dec". */
export function dayLabel(iso: string, now: number, locale: string, timeZone: string): string {
	const key = (ms: number) => {
		try {
			return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(ms));
		} catch {
			return new Date(ms).toISOString().slice(0, 10);
		}
	};
	const at = Date.parse(iso);
	if (!Number.isFinite(at)) return "";
	if (key(at) === key(now)) return "Today";
	if (key(at) === key(now + DAY)) return "Tomorrow";
	try {
		return new Intl.DateTimeFormat(locale, {
			weekday: "short",
			day: "numeric",
			month: "short",
			timeZone,
		})
			.format(new Date(at));
	} catch {
		return new Date(at).toISOString().slice(0, 10);
	}
}
// #endregion
