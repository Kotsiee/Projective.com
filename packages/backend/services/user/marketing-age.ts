import { getUserClient, isAuthBackendLive } from "../../core/supabase.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { type AgeOverride, computeAge, isUnderMarketingAge } from "@projective/types/auth";

/**
 * marketing-age — whether the signed-in caller is in the no-Marketing band: under 16, where no
 * Marketing reaches them on any channel and the newsletter refuses them (Decision #336, ruling I4).
 *
 * The answer comes from the server, never from a client flag: the caller's own date of birth and zone
 * (`org.get_own_private_profile`), counted as `org.fn_age_years` counts it. In development the Dev
 * Context Switcher's age position (`pj.dev.age`, read by the route through `ageOverrideOf`) decides
 * instead, so the band can be simulated.
 *
 * `false` when the age cannot be read (a guest, no live backend, a failed read). That is safe because
 * the database bars an unprovable age on its own (`comms.fn_marketing_barred`); this answer only
 * decides what Settings shows and which refusal a door answers first.
 */

// #region Read
/** Reads the caller's own date of birth and zone; injectable so tests run without a database. */
export type OwnAgeReader = (
	actor: ReadActor,
) => Promise<{ dob: string | null; timezone: string | null } | null>;

const liveOwnAge: OwnAgeReader = async (actor) => {
	if (!isAuthBackendLive() || !canReadLive(actor)) return null;
	try {
		const { data, error } = await getUserClient(actor.accessToken).schema("org")
			.rpc("get_own_private_profile").maybeSingle();
		if (error || !data) return null;
		const row = data as { dob: string | null; timezone: string | null };
		return { dob: row.dob, timezone: row.timezone };
	} catch {
		return null;
	}
};

/**
 * Whether `actor` is provably under 16. `override` is the development age position, already filtered
 * to development by the caller; when set it answers alone.
 */
export async function isUnder16(
	actor: ReadActor,
	override?: AgeOverride | null,
	read: OwnAgeReader = liveOwnAge,
): Promise<boolean> {
	if (override) return override === "under16";
	if (!actor.userId) return false;
	const own = await read(actor);
	if (!own?.dob) return false;
	return isUnderMarketingAge(computeAge(own.dob, own.timezone));
}
// #endregion
