import type {
	CreatedLicenceToken,
	CreateLicenceTokenInput,
	LicenceToken,
	LicenceVerifyInput,
	LicenceVerifyResponse,
	PurchaseTokens,
} from "@projective/types/catalogue";
import type { ServiceResult } from "../ServiceResult.ts";
import type { ReadActor } from "../read-actor.ts";
import {
	createToken,
	publicKeys,
	purchaseTokens,
	type RegistryAnswer,
	registryRequest,
	revokeToken,
	verifyLicence,
} from "./registry.ts";
import { ok } from "../ServiceResult.ts";

/**
 * RegistryBackendService — the private npm registry and licence gateway for source-code purchases
 * (MARKETPLACE SC9 phase 6, Decision #656; ASSET_DELIVERY_ARCHITECTURE.md §9.3, §11).
 *
 * The fat half of five routes: the holder's tokens (`/api/entitlements/[entitlement]/tokens`, `/[id]`),
 * the registry (`/api/registry/[...path]`), the gateway (`/api/licences/verify`) and its public keys
 * (`/api/licences/keys`). The logic, its refusals and why each is what it is live in `registry.ts`.
 */
export class RegistryBackendService {
	/** A purchase's package and its live tokens, for its holder acting as the holder. */
	static tokens(actor: ReadActor, entitlementSlug: string): Promise<ServiceResult<PurchaseTokens>> {
		return purchaseTokens(actor, entitlementSlug);
	}

	/** Mint a token; the only answer that ever carries its secret. 201. */
	static createToken(
		actor: ReadActor,
		entitlementSlug: string,
		input: CreateLicenceTokenInput,
	): Promise<ServiceResult<CreatedLicenceToken>> {
		return createToken(actor, entitlementSlug, input);
	}

	/** Revoke a token (idempotent). */
	static revokeToken(
		actor: ReadActor,
		entitlementSlug: string,
		tokenId: string,
	): Promise<ServiceResult<{ token: LicenceToken }>> {
		return revokeToken(actor, entitlementSlug, tokenId);
	}

	/** One npm request: a packument or a tarball; every refusal a 404. */
	static registry(
		authorization: string | null,
		path: string,
		origin: string,
	): Promise<ServiceResult<RegistryAnswer>> {
		return registryRequest(authorization, path, origin);
	}

	/** A signed, expiring verdict; a kit fails open on anything else. */
	static verify(input: LicenceVerifyInput): Promise<ServiceResult<LicenceVerifyResponse>> {
		return verifyLicence(input);
	}

	/** The gateway's public key(s); empty when none is configured. */
	static async keys(): Promise<ServiceResult<{ keyId: string; publicKey: string }[]>> {
		return ok(await publicKeys());
	}
}
