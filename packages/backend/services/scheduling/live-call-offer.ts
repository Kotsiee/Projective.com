import type { SupabaseClient } from "supabaseClient";
import { ConferencingProviderSchema, type PublicCallOffer } from "@projective/types/scheduling";
import type { ProfileOwnerType } from "@projective/types/profile";
import { getAnonClient, getUserClient } from "../../core/supabase.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import {
	callFee,
	PUBLIC_CALL_COLUMNS,
	type PublicCallRow,
	scheduleOwnerType,
} from "./live-owner-availability.ts";

/**
 * live-call-offer — a profile owner's PUBLIC discovery-call offer, read live from their published
 * schedule (`scheduling.schedules` + `call_settings` + `call_platforms`).
 *
 * The ONE reader every surface that offers a call uses — the profile's "Book consultation" row, a
 * listing's Contact menu and the discovery-call slot grid — so the three cannot disagree about which
 * call flavours exist, how long they run or what they cost. It needs no session: the "View call
 * settings" policy lets anyone read the settings of a PUBLISHED schedule, so the anonymous client
 * answers a guest and a member identically (a signed-in owner additionally sees their own draft, but
 * this reader ignores an unpublished schedule either way — a draft offers nothing). It selects only
 * {@link PUBLIC_CALL_COLUMNS}: the anonymous client holds no grant on the host's caps and cooldown.
 *
 * Returns `null` when the owner takes no calls (no published schedule, calls switched off, or no
 * flavour on offer — a paid call with no fee is no offer), and `undefined` when the database could
 * not answer. The consultation row is ABSENT for `null`, never disabled: the capability does not
 * exist. A paid call is an offer only while the host can take one now (`scheduling.get_paid_call_quote`:
 * paid calls on, priced, and the host payout-ready, Decision #343 ruling C1): a host whose payout set-up
 * lapsed keeps their stored setting, and no surface draws a paid card checkout would refuse.
 *
 * `platforms` is the owner's declared allow-list in their order. It is not yet intersected with the
 * owner's connected conferencing accounts — a visitor cannot read those — so an empty list reads as
 * "the host arranges the room".
 */

// #region By owner

/** The public offer of a known owner, through whichever client the caller holds. */
export async function readPublicCallOffer(
	client: SupabaseClient,
	owner: { type: ProfileOwnerType; id: string },
): Promise<PublicCallOffer | null | undefined> {
	try {
		// One request: the settings (one-to-one by schedule_id) and platforms embed in the schedule.
		const schedule = await client.schema("scheduling").from("schedules")
			.select(
				`id, is_published, call_settings(${PUBLIC_CALL_COLUMNS}), call_platforms(provider_slug, position)`,
			)
			.eq("owner_type", scheduleOwnerType(owner.type))
			.eq("owner_id", owner.id)
			.order("position", { referencedTable: "call_platforms" })
			.maybeSingle();
		if (schedule.error) return undefined;
		const row = schedule.data as
			| {
				id: string;
				is_published: boolean;
				call_settings: PublicCallRow | null;
				call_platforms: Array<{ provider_slug: string }> | null;
			}
			| null;
		if (!row || !row.is_published || !row.call_settings) return null;
		const settings = row.call_settings;
		const { feeAmountMinor, feeCurrency } = callFee(settings);
		const priced = settings.paid_enabled && feeAmountMinor !== null && feeAmountMinor > 0 &&
			feeCurrency !== null && await paidCallPayable(client, row.id);
		if (!settings.accepts_calls || (!settings.courtesy_enabled && !priced)) return null;
		return {
			acceptsCalls: true,
			courtesyEnabled: settings.courtesy_enabled,
			courtesyDurationMinutes: settings.courtesy_duration_minutes,
			paidEnabled: priced,
			paidDurationMinutes: settings.paid_duration_minutes,
			feeAmountMinor: priced ? feeAmountMinor : null,
			feeCurrency: priced ? feeCurrency : null,
			agendaRequired: settings.agenda_required,
			platforms: (row.call_platforms ?? [])
				.map((p) => ConferencingProviderSchema.safeParse(p.provider_slug))
				.flatMap((r) => (r.success ? [r.data] : [])),
		};
	} catch {
		return undefined;
	}
}

/**
 * Whether the schedule can take a paid call now: `get_paid_call_quote`'s `payable`, the rule checkout
 * charges by. A failed read is `false`: a paid card is drawn only when it can be paid for.
 */
async function paidCallPayable(client: SupabaseClient, scheduleId: string): Promise<boolean> {
	const { data, error } = await client.schema("scheduling").rpc("get_paid_call_quote", {
		p_schedule: scheduleId,
	});
	if (error || !data) return false;
	return (data as { payable?: unknown }).payable === true;
}

// #endregion

// #region By handle

/**
 * The public offer of the owner a `@handle` names. The handle is resolved through
 * `org.get_profile_owner`, which answers only for a profile the caller may see — a private profile
 * offers nobody a call.
 */
export async function fetchPublicCallOffer(
	handle: string,
	actor: ReadActor,
): Promise<PublicCallOffer | null | undefined> {
	try {
		const client = canReadLive(actor) ? getUserClient(actor.accessToken) : getAnonClient();
		const { data, error } = await client.schema("org").rpc("get_profile_owner", {
			p_handle: handle,
		});
		if (error) return undefined;
		const owner = data as { owner_type: ProfileOwnerType; owner_id: string } | null;
		if (!owner) return null;
		return await readPublicCallOffer(client, { type: owner.owner_type, id: owner.owner_id });
	} catch {
		return undefined;
	}
}

// #endregion
