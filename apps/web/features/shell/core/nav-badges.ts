import { computed, type ReadonlySignal } from "@preact/signals";
import type { NotificationSummary } from "@projective/types/comms";
import type { AccountSetup } from "@projective/types/user";
import { basketCount } from "@web/features/checkout/core/basket-state.ts";
import { inboxSummary } from "@web/features/notifications/core/notification-state.ts";
import {
	type PresenceTone,
	statusAt,
	type StatusReading,
	statusSentence,
} from "./account-setup.ts";
import { myPresence } from "./presence-state.ts";

/**
 * nav-badges — what every update dot and presence pip on the shell's chrome says, in one place. The
 * header tray, the global rail and the phone's bottom bar and Menu sheet read these, so two controls for
 * the same destination can never disagree about whether something is new.
 *
 * It only DERIVES. The figures come from stores that already exist: the inbox summary, the basket and
 * the person's own status. Nothing here fetches or polls: `ShellHost`, mounted on every page with
 * chrome at every width, runs the one `/summary` poller (`startInboxPolling`) and the basket read, and
 * must stay mounted for a badge to move.
 *
 * A badge is a dot, never a printed count (DESIGN_SYSTEM.md §D.1), so each value is the PHRASE its
 * control speaks, or `null` while the dot is off. On the server and until the first read lands every
 * badge is off: an unread summary is not an update.
 */

// #region Update dots
/** A destination that can carry an update dot. */
export type NavBadgeKey = "notifications" | "messages" | "basket";

/** What a lit update dot is announced as. */
const UPDATES = "new updates";

/** The notifications dot: something arrived since the drawer was last opened. */
export function notificationsBadge(summary: NotificationSummary | null): string | null {
	return (summary?.unseen ?? 0) > 0 ? UPDATES : null;
}

/**
 * The messages dot: an unread notification in the `messages` category. `byCategory` is sparse, so a
 * category with nothing unread is absent rather than zero.
 *
 * It counts notifications, not conversations. Reading a conversation reads the notices about it
 * (Decision #803), so the dot goes out once every chat with news has been opened.
 */
export function messagesBadge(summary: NotificationSummary | null): string | null {
	return (summary?.byCategory.messages ?? 0) > 0 ? UPDATES : null;
}

/** The basket dot: it holds something. The tally is spoken and never drawn. */
export function basketBadge(lines: number): string | null {
	return lines > 0 ? `${lines} ${lines === 1 ? "item" : "items"}` : null;
}

/**
 * The live badges. One signal each, holding a string or `null`, so a poll that changes nothing
 * re-renders nothing.
 */
export const navBadges: Readonly<Record<NavBadgeKey, ReadonlySignal<string | null>>> = {
	notifications: computed(() => notificationsBadge(inboxSummary.value)),
	messages: computed(() => messagesBadge(inboxSummary.value)),
	basket: computed(() => basketBadge(basketCount.value)),
};

/** The phrase each badge key speaks right now, or `null` while its dot is off. */
export function liveBadge(key: NavBadgeKey | undefined): string | null {
	return key ? navBadges[key].value : null;
}

/**
 * The dot of a control that OPENS a set of destinations: lit while any of them is, and naming which
 * ("Basket: 2 items"), so the reader knows what is behind it. Pass only what this reader is shown: a
 * withheld destination must not light the control in front of it.
 */
export function foldedBadge(
	items: readonly { label: string; badge?: NavBadgeKey }[],
	read: (key: NavBadgeKey | undefined) => string | null = liveBadge,
): string | null {
	const lit = items.flatMap((item) => {
		const badge = read(item.badge);
		return badge === null ? [] : [`${item.label}: ${badge}`];
	});
	return lit.length > 0 ? lit.join(", ") : null;
}

/** A control's accessible name with its badge folded in: "Messages — new updates". */
export function badgedName(label: string, badge: string | null): string {
	return badge === null ? label : `${label} — ${badge}`;
}
// #endregion

// #region Presence pip
/** The person's own status, as the chrome draws it. */
export interface PresenceBadge {
	/** The status itself, hidden or not: the account menu always shows it to its owner. */
	reading: StatusReading | null;
	/** Whether its owner lets it be seen (Decision #701). */
	shown: boolean;
	/** The pip's tone; `null` draws no pip, because there is no status or its owner hides it. */
	tone: PresenceTone | null;
	/** The pip's tooltip, or `undefined` with no pip. */
	label: string | undefined;
}

/**
 * The presence pip at `now`: the page's one status store ({@link myPresence}) over the account
 * setup's copy, until a surface has seeded it. Reads a signal, so a component that calls it while
 * rendering follows a change made anywhere on the page.
 */
export function presenceBadge(
	setup: Pick<AccountSetup, "hours" | "presence"> | null,
	now: number,
): PresenceBadge {
	const doc = myPresence.value ?? setup?.presence ?? null;
	const reading = setup ? statusAt(setup.hours, doc, now) : null;
	const shown = doc?.showAvailabilityStatus ?? true;
	const drawn = shown ? reading : null;
	return {
		reading,
		shown,
		tone: drawn?.tone ?? null,
		label: drawn ? statusSentence(drawn) : undefined,
	};
}
// #endregion
