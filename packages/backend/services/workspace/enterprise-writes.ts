import type { UpdateEnterprise } from "@projective/types/org";
import { ok, type ServiceResult } from "../ServiceResult.ts";
import { getServiceClient } from "../../core/supabase.ts";
import {
	clearPublicCopyWrite,
	type PublicCopyWriteDeps,
} from "../moderation/public-text-screen.ts";
import { badId, isUuid, type LiveActor, refusalFrom } from "./live-support.ts";

/**
 * enterprise-writes — an organisation's own edit, through `org.update_enterprise` (Decision #150 (B)).
 *
 * The legal and trading names are public copy: they are screened first (Sightengine), then the door
 * is called as `service_role` for the verified member (T&S SN4; PRD-D23, Decision #748), so no client
 * reaches the door past the screen. The door still decides who may edit what (owner, admin member or
 * platform admin; the legal identity owner-only and frozen once KYB begins), bounds every value and
 * meets the public-copy floor; a refusal arrives field-keyed (`trading_name` → `tradingName`). No app
 * surface calls this yet: enterprise settings are not built (#150 flag (b)).
 */

// #region Update

/** The words an edit writes that Sightengine screens, keyed by the payload's own field. */
export function enterpriseScreenFields(
	patch: UpdateEnterprise,
): Record<string, string | undefined> {
	return { legalName: patch.legalName, tradingName: patch.tradingName };
}

/** Edit an organisation the caller manages; `patch` is the partial `org.update_enterprise` reads. */
export async function updateEnterprise(
	enterpriseId: string,
	patch: UpdateEnterprise,
	actor: LiveActor,
	deps: PublicCopyWriteDeps = {},
): Promise<ServiceResult<{ updated: true }>> {
	if (!isUuid(enterpriseId)) return badId("enterpriseId", "enterprise");
	const cleared = await clearPublicCopyWrite(actor, "profile", enterpriseScreenFields(patch), deps);
	if (!cleared.ok) return cleared.refusal;
	const { error } = await getServiceClient().schema("org").rpc("update_enterprise", {
		p_actor: cleared.actorId,
		p_enterprise_id: enterpriseId,
		p_payload: patch,
	});
	if (error) return refusalFrom(error, "update_enterprise");
	return ok({ updated: true as const }, { message: "Enterprise updated." });
}

// #endregion
