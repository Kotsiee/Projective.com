import type { AccountLifecycle, ErasureCheck, HandlePolicy } from "@projective/types/org";
import type { SettingsSectionDataOf } from "@projective/types/settings";

/**
 * account-simulation — the dev `accountLifecycle` axis's substitute answers for Settings → Account
 * (Decision #156). It fakes what `org.get_handle_policy` and `org.get_account_lifecycle` would answer;
 * the section still renders them through its shipping code, and nothing is written.
 */

/** The positions of the dev `accountLifecycle` axis (mirrors `DevAccountLifecycle`). */
export type AccountSimulation =
	| "auto"
	| "handle-window"
	| "handle-locked"
	| "removal-scheduled"
	| "erasure-scheduled"
	| "deletion-scheduled";

/** The positions of the dev `erasureCheck` axis (mirrors `DevErasureCheck`, Decision #743). */
export type ErasureCheckSimulation = "auto" | ErasureCheck;

const DAY = 86_400_000;

function at(now: Date, days: number): string {
	return new Date(now.getTime() + days * DAY).toISOString();
}

function basePolicy(data: SettingsSectionDataOf<"account">): HandlePolicy {
	return data.handlePolicy ?? {
		handle: data.identity?.username ?? "you",
		remaining: 2,
		windowEndsAt: null,
		lockedUntil: null,
		lastChangedAt: null,
		totalChanges: 0,
	};
}

/** The seeded dials' answer (`erasure_freelancer_profile_days`, `erasure_account_days`), for a fake read. */
const SEEDED_WINDOWS: AccountLifecycle["windows"] = { freelancerProfileDays: 90, erasureDays: 30 };

function baseLifecycle(data: SettingsSectionDataOf<"account">): AccountLifecycle {
	return data.lifecycle ?? {
		isFreelancer: true,
		hasFreelancerProfile: true,
		freelancerRemoval: null,
		accountDeletion: null,
		freelancerBlockers: [],
		accountBlockers: [],
		windows: SEEDED_WINDOWS,
		seats: { freelancerProfile: [], account: [] },
		erasureCheck: "password",
	};
}

/** The account payload a simulation position renders; `auto` returns the real one untouched. */
export function simulatedAccountData(
	mode: AccountSimulation,
	data: SettingsSectionDataOf<"account">,
	now: Date,
): SettingsSectionDataOf<"account"> {
	switch (mode) {
		case "handle-window":
			return {
				...data,
				handlePolicy: {
					...basePolicy(data),
					remaining: 1,
					windowEndsAt: at(now, 2),
					lockedUntil: null,
					lastChangedAt: at(now, -1),
					totalChanges: 1,
				},
			};
		case "handle-locked":
			return {
				...data,
				handlePolicy: {
					...basePolicy(data),
					remaining: 0,
					windowEndsAt: null,
					lockedUntil: at(now, 60),
					lastChangedAt: at(now, -30),
					totalChanges: 2,
				},
			};
		case "removal-scheduled":
		case "erasure-scheduled": {
			const life = baseLifecycle(data);
			const explicit = mode === "erasure-scheduled";
			const window = explicit ? life.windows.erasureDays : life.windows.freelancerProfileDays;
			return {
				...data,
				lifecycle: {
					...life,
					isFreelancer: false,
					hasFreelancerProfile: true,
					freelancerRemoval: {
						id: explicit ? "dev-erasure" : "dev-removal",
						scope: "freelancer_profile",
						requestedAt: at(now, -5),
						scheduledFor: at(now, window - 5),
						explicit,
					},
				},
			};
		}
		case "deletion-scheduled": {
			const life = baseLifecycle(data);
			return {
				...data,
				lifecycle: {
					...life,
					accountDeletion: {
						id: "dev-deletion",
						scope: "account",
						requestedAt: at(now, -5),
						scheduledFor: at(now, life.windows.erasureDays - 5),
						explicit: false,
					},
				},
			};
		}
		default:
			return data;
	}
}

/**
 * The account payload with the dev `erasureCheck` axis applied: how the erasure dialog asks the person
 * to confirm it is them (a code, the current password, or a Google sign-in). `auto` returns the payload
 * untouched; another position substitutes the lifecycle's `erasureCheck` (the seeded lifecycle when
 * there is no real read). Only the question is faked: the route and the definer still decide.
 */
export function simulatedErasureCheck(
	mode: ErasureCheckSimulation,
	data: SettingsSectionDataOf<"account">,
): SettingsSectionDataOf<"account"> {
	if (mode === "auto") return data;
	return { ...data, lifecycle: { ...baseLifecycle(data), erasureCheck: mode } };
}
