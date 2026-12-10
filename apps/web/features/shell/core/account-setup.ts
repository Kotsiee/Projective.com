import type { AccountSetup } from "@projective/types/user";
import {
	type ProfileSetupProgress,
	SETUP_STEP_ORDER,
	type VerificationStamp,
} from "@projective/types/org";
import {
	effectivePresence,
	type PresenceDocument,
	type PresenceTone as StatusTone,
	presenceToneLabel,
} from "@projective/types/org";
import type { ProfileHours } from "@projective/types/profile";
import type { DevProfileSetup, DevVerificationStamp } from "@web/utils/dev-seam.ts";
import { availabilityAt, hoursSummary } from "@web/features/profile/core/hours.ts";

/**
 * account-setup — the account popover's view of the PERSON's own profile: where each setup step and
 * the suggested next action are completed, the presence pip derived from published working hours,
 * and the dev simulation of both.
 *
 * The completeness RULE is not here; it is `org.fn_compute_profile_setup_progress` (Decision #155).
 * This module only names and routes what that function answered.
 */

// #region Step + action routes
export {
	SETUP_ACTION_LABEL,
	SETUP_ACTION_REASON,
	SETUP_STEP_LABEL,
	setupActionHref,
	setupChecklist,
	type SetupChecklistLine,
	setupStepHref,
} from "./setup-actions.ts";
// #endregion

// #region Presence (derived under `auto`, or set by hand — Decision #701)
/**
 * Every tone the dot draws (`@projective/types/org`): the three `auto` derives from the hours
 * (Decision #680 ruling (B): inside a published band, inside it at the Global Soft Cap, outside it)
 * and the ones a person sets by hand or their calendar answers — tentative, focus, not working.
 */
export type PresenceTone = StatusTone;

/** The tones the working hours alone can give. */
export type DerivedPresenceTone = "available" | "busy" | "away";

/** The held Workload Intensity against the Global Soft Cap (`ProjectWorkloadService.mine`). */
export interface PresenceLoad {
	current: number;
	cap: number;
}

/** The presence line + its tooltip, derived from published hours, the clock and the held load. */
export interface Presence {
	tone: DerivedPresenceTone;
	/** `Available now` / `Busy` / `Away`. */
	label: string;
	/** The next edge: `Until 5:30 PM` / `Back Mon 9:00 AM`, or `null` when there is none. */
	next: string | null;
	/** The weekly schedule in the schedule's own zone: `Mon–Fri, 9:00 AM – 5:30 PM · BST`. */
	schedule: string;
}

/** The short zone name (`BST`, `EDT`, `GMT+1`) in the viewer's own locale, or the IANA id. */
function zoneLabel(timezone: string, now: number): string {
	try {
		const parts = new Intl.DateTimeFormat(undefined, { timeZone: timezone, timeZoneName: "short" })
			.formatToParts(new Date(now));
		return parts.find((p) => p.type === "timeZoneName")?.value ?? timezone;
	} catch {
		return timezone;
	}
}

/** Whether a held load has reached its soft cap — a cap of 0 is unset, never "always full". */
export function atSoftCap(load: PresenceLoad | null | undefined): boolean {
	return !!load && load.cap > 0 && load.current >= load.cap;
}

/**
 * The owner's presence at `now`, derived from the SAME published working hours a visitor's
 * "Available now ⁄ Away" badge reads (`PRODUCT_SPEC.md` — availability is derived, never asserted),
 * and from the owner's held workload: inside the band with the load at the Global Soft Cap reads
 * `Busy` (Decision #680 ruling (B)). Outside the band is `Away` whatever the load. `null` when no
 * hours are published: there is then nothing to say, and the pip is not drawn.
 */
export function presenceAt(
	hours: ProfileHours | null,
	now: number,
	load?: PresenceLoad | null,
): Presence | null {
	if (!hours || hours.rules.length === 0) return null;
	const state = availabilityAt(hours, now);
	const lines = hoursSummary(hours.rules).map((line) => `${line.days}, ${line.times}`);
	if (lines.length === 0) return null;
	const tone: DerivedPresenceTone = !state.available
		? "away"
		: atSoftCap(load)
		? "busy"
		: "available";
	return {
		tone,
		label: tone === "available" ? "Available now" : tone === "busy" ? "Busy" : "Away",
		next: state.nextLabel,
		schedule: `${lines.join("; ")} · ${zoneLabel(hours.timezone, now)}`,
	};
}

/** What the dot, the status line and its tooltip say at `now` (Decision #701). */
export interface StatusReading {
	tone: PresenceTone;
	/** `Available` / `Busy` / `Tentative` / `Focus` / `Not working` (Decision #718). */
	label: string;
	/** The edge in words: `Until 3:00 PM`, `Back Mon 9:00 AM`, or `null`. */
	next: string | null;
	/** The person's note, or `null`. */
	note: string | null;
	/**
	 * `manual`: set by hand · `calendar`: an entry holds the time · `hours`: the working hours ·
	 * `default`: nothing says otherwise, so Available.
	 */
	source: "manual" | "calendar" | "hours" | "default";
	/** The weekly schedule, when hours are published: the tooltip while synced. */
	schedule: string | null;
}

/** "Until 3:00 PM" today, "Until Mon 9:00 AM" this week, "Until 12 Dec" beyond it — in `timeZone`. */
export function untilLabel(until: number, now: number, timeZone?: string): string {
	const zone = timeZone ? { timeZone } : {};
	const day = (at: number) =>
		new Intl.DateTimeFormat("en-CA", { ...zone, dateStyle: "short" }).format(at);
	const time = new Intl.DateTimeFormat(undefined, { ...zone, hour: "numeric", minute: "2-digit" })
		.format(until);
	if (day(until) === day(now)) return `Until ${time}`;
	if (until - now < 6 * 86_400_000) {
		const weekday = new Intl.DateTimeFormat(undefined, { ...zone, weekday: "short" }).format(until);
		return `Until ${weekday} ${time}`;
	}
	return `Until ${
		new Intl.DateTimeFormat(undefined, { ...zone, day: "numeric", month: "short" }).format(until)
	}`;
}

/**
 * The status at `now`: a hand-set one while it stands; with the calendar sync on, what the calendar
 * says holds the time, then the published hours (and the held load), then Available —
 * `@projective/types/org`'s `effectivePresence` over {@link presenceAt}. `null` only with no status
 * document and no published hours. A hidden status is still the owner's to see; who else may is decided by the read, not here.
 */
export function statusAt(
	hours: ProfileHours | null,
	presence: PresenceDocument | null | undefined,
	now: number,
	load?: PresenceLoad | null,
	timeZone?: string,
): StatusReading | null {
	const derived = presenceAt(hours, now, load);
	const effective = effectivePresence(
		presence,
		derived ? { tone: derived.tone, next: derived.next } : null,
		now,
	);
	if (!effective) return null;
	const fromHours = effective.source === "hours" && derived !== null;
	return {
		tone: effective.tone,
		label: presenceToneLabel(effective.tone),
		next: fromHours
			? derived.next
			: effective.until !== null
			? untilLabel(effective.until, now, timeZone)
			: null,
		note: effective.note,
		source: effective.source,
		schedule: derived?.schedule ?? null,
	};
}

/**
 * The reading a person's OWN status control draws: theirs, or Available when it could not be read —
 * never "Set a status" (Decision #718). The sync's own fallback, so the two never disagree.
 */
export function ownStatusReading(reading: StatusReading | null): StatusReading {
	return reading ?? {
		tone: "available",
		label: presenceToneLabel("available"),
		next: null,
		note: null,
		source: "default",
		schedule: null,
	};
}

/** A reading as one sentence, for a tooltip or a control's name: "Busy · Until 3:00 PM · In a workshop". */
export function statusSentence(reading: StatusReading): string {
	return [reading.label, reading.next, reading.note].filter(Boolean).join(" · ");
}

/** A reading as one short line of the `/home` band: "Busy, until 3:00 PM" (the note is said apart). */
export function statusLine(reading: StatusReading): string {
	return reading.next
		? `${reading.label}, ${reading.next.charAt(0).toLowerCase()}${reading.next.slice(1)}`
		: reading.label;
}
// #endregion

// #region Dev simulation
/** The browser's own zone, so a simulated schedule is "working hours" wherever the developer is. */
function browserZone(): string {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
	} catch {
		return "UTC";
	}
}

/** Mon–Fri 9:00–17:30 — the schedule the `complete` simulation publishes. */
function weekdayHours(): ProfileHours {
	return {
		timezone: browserZone(),
		rules: [1, 2, 3, 4, 5].map((weekday) => ({
			weekday,
			startMinute: 9 * 60,
			endMinute: 17 * 60 + 30,
			kind: "working_hours" as const,
		})),
	};
}

/**
 * What `org.fn_compute_profile_setup_progress` answers at each simulated position. Fixed answers,
 * not a re-derivation: the weights live in SQL alone.
 */
function simulatedProgress(
	position: Exclude<DevProfileSetup, "auto">,
	seller: boolean,
): ProfileSetupProgress {
	switch (position) {
		case "new":
			return {
				score: 40,
				completedKeys: ["account", "email_verified", "skills"],
				nextSuggestedAction: seller ? "verify_identity" : "add_photo",
			};
		case "live":
			return {
				score: 80,
				completedKeys: ["account", "email_verified", "skills", "avatar", "profile_copy"],
				nextSuggestedAction: seller ? "add_payout" : "publish_hours",
			};
		case "complete":
			return {
				score: 100,
				completedKeys: [...SETUP_STEP_ORDER],
				nextSuggestedAction: seller ? null : "become_partner",
			};
	}
}

/**
 * The {@link AccountSetup} the Dev Context Switcher's `profileSetup` and `verificationStamp`
 * positions stand for, over the real read (or a bare base when it has not landed). Keeps the real
 * handle and standing so links in the simulation still go somewhere real.
 */
export function simulatedSetup(
	real: AccountSetup | null,
	position: DevProfileSetup,
	stamp: DevVerificationStamp,
	base: { handle: string; seller: boolean; standing: AccountSetup["standing"] },
): AccountSetup | null {
	if (position === "auto" && stamp === "auto") {
		return real ? { ...real, seller: base.seller } : null;
	}
	const finished = position === "complete";
	const progress = position !== "auto"
		? simulatedProgress(position, base.seller)
		: real?.progress ?? simulatedProgress("new", base.seller);
	const verificationStamp: VerificationStamp = stamp !== "auto"
		? stamp
		: real?.verificationStamp ?? "none";
	return {
		handle: real?.handle ?? base.handle,
		seller: base.seller,
		progress,
		verificationStamp,
		hours: position === "auto" ? real?.hours ?? null : finished ? weekdayHours() : null,
		standing: real?.standing ?? base.standing ?? (base.seller ? { level: 1, label: "New" } : null),
	};
}
// #endregion
