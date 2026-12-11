import { ProviderAuthConfigSchema } from "@projective/types/integrations";
import type { ErasedGrant } from "@projective/types/org";
import { isIntegrationsBackendLive } from "../../core/supabase.ts";
import { oauthFlow, revokeGrant } from "./oauth.ts";
import { activeKeyId, unseal } from "./token-vault.ts";

/**
 * erased-grants — revoking at the provider the grants an account erasure left (PRD-C38, Decision
 * #741).
 *
 * `org.fn_erase_account` deletes the person's connections, which ends Projective's own access, and
 * first copies each one's sealed OAuth tokens to `integrations.erased_grants`. The erasure sweep claims
 * those rows (`security.claim_erased_grants`) and hands each one here: the token vault opens it under
 * the erased connection's id, exactly as a disconnect reads the vault (`heldGrant` in
 * IntegrationsBackendService), and {@link revokeGrant} asks the provider to end the grant. The answer
 * tells the sweep what to do with the row:
 *
 * - `revoked`: a token was accepted; the row is settled (deleted).
 * - `closed`: nothing is left to do, so the row is settled: the provider no longer knows the tokens
 *   (it answered 400: the grant had already ended), it has no revoke endpoint (Microsoft: a grant lapses
 *   when its tokens do), its catalogue row has no OAuth config, or the seal will not open (another key,
 *   or a failed tag), which no later run can change.
 * - `retry`: this run could not try, or the provider could not be reached; the row waits for the next
 *   run, at most five attempts in all (the claim deletes it then).
 *
 * The plaintext tokens live only inside {@link revokeErasedGrant}: never returned, logged or thrown.
 */

/** What the sweep does with a claimed grant. */
export type ErasedGrantOutcome = "revoked" | "closed" | "retry";

/** The vault's columns of a claimed grant, as `unseal()` reads a `connection_secrets` row. */
function sealedOf(grant: ErasedGrant) {
	return {
		key_id: grant.key_id,
		wrapped_dek: grant.wrapped_dek,
		wrapped_dek_nonce: grant.wrapped_dek_nonce,
		access_token_cipher: grant.access_token_cipher,
		nonce: grant.nonce,
		refresh_token_cipher: grant.refresh_token_cipher,
		refresh_token_nonce: grant.refresh_token_nonce,
		api_secret_cipher: null,
		api_secret_nonce: null,
	};
}

/** Whether this environment can open the vault at all: the gate on and a usable key. */
async function vaultOpen(): Promise<boolean> {
	if (!isIntegrationsBackendLive()) return false;
	try {
		await activeKeyId();
		return true;
	} catch {
		return false;
	}
}

/**
 * Revoke one erased connection's grant at its provider. Never throws: every failure is an outcome.
 */
export async function revokeErasedGrant(grant: ErasedGrant): Promise<ErasedGrantOutcome> {
	const config = ProviderAuthConfigSchema.safeParse(grant.auth_config);
	if (!config.success) return "closed";
	if (!config.data.revoke_url) return "closed";
	const flow = oauthFlow(grant.provider_slug, grant.auth_config);
	// This environment has no client for the provider: a later run, configured, may.
	if (!flow) return "retry";
	if (!await vaultOpen()) return "retry";

	let tokens: (string | null)[];
	try {
		const sealed = sealedOf(grant);
		tokens = [
			await unseal(grant.connection_id, sealed, "refresh_token"),
			await unseal(grant.connection_id, sealed, "access_token"),
		];
	} catch (error) {
		console.error(
			`[erasure:grants] ${grant.provider_slug} grant will not open:`,
			error instanceof Error ? error.message : "",
		);
		return "closed";
	}

	try {
		const outcome = await revokeGrant(flow, tokens);
		return outcome === "revoked" ? "revoked" : outcome === "failed" ? "retry" : "closed";
	} finally {
		tokens.fill(null);
	}
}
