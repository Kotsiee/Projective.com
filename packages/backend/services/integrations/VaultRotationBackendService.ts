import type { ConnectionSecretRow, SealedSecret } from "@projective/types/integrations";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { getServiceClient, isIntegrationsBackendLive } from "../../core/supabase.ts";
import { activeKeyId, reseal } from "./token-vault.ts";

/**
 * VaultRotationBackendService — the token vault's key rotation (OPERATIONS CFG2, PRD-H2).
 *
 * A rotation sets `ENCRYPTION_KEY` to the new key and `ENCRYPTION_KEY_PREVIOUS` to the old one. Every
 * refresh re-seals its row under the active key on its own; {@link VaultRotationBackendService.rewrapDue}
 * re-seals the rest (API-key and S3 rows, which never refresh, and rows refreshed rarely). It is the
 * job `integrations-rewrap-secrets`, behind `POST /api/integrations/cron/rewrap`.
 *
 * Each run is claim → re-seal → commit, one row at a time:
 *
 * - `integrations.fn_claim_secrets_for_rewrap` takes rows under any key but the active one and leases
 *   each with the refresh's own lease (`refresh_claimed_at`), skipping any row a refresh holds. A
 *   refresh that spent its token while a re-seal rewrote the row would fail its commit and drop a
 *   rotated refresh token; the one lease makes the two exclude each other.
 * - `reseal()` opens every kind the row holds and seals them again under the active key, with a fresh
 *   DEK and fresh nonces. The plaintexts never leave the vault module.
 * - `integrations.fn_commit_rewrap` writes only while this run still holds the lease it was answered
 *   and the row still holds the envelope it read; otherwise it answers false and writes nothing.
 *
 * A row that will not open under the ring (a key outside it, or a failed tag) is logged once per run to
 * `ops.log_entries` under `integrations.vault`, naming the connection and nothing else, and its lease
 * is released at once so a refresh is never kept off it. It is never retried within a run, and the
 * claim takes it after the rows that waited. With every row on the active key a run claims nothing.
 * The answer carries the census, the runbook's check that the old key can go (SYSTEM_ARCHITECTURE.md
 * §The token vault).
 */

// #region Shapes

/** One row `fn_claim_secrets_for_rewrap` answers: the sealed row and the lease this run holds on it. */
export interface RewrapClaim {
	secret: ConnectionSecretRow;
	/** The lease (`user_connections.refresh_claimed_at`) the claim set, which the commit checks. */
	claimed_at: string;
}

/** The sealed tables the census counts. */
export type VaultTable = "connection_secrets" | "erased_grants";

/** One line of `fn_vault_key_census`: how many rows of a sealed table one key holds. */
export interface VaultKeyCount {
	table: VaultTable;
	keyId: string;
	rows: number;
}

/** What one run answers its cron route. Names no connection and no key material. */
export interface RewrapSweep {
	/** The `key_id` every row is being moved to. */
	activeKeyId: string;
	claimed: number;
	/** Re-sealed under the active key. */
	rewrapped: number;
	/** Changed under the claim (a refresh after the lease ran out, a reconnect, a revoke): nothing written. */
	skipped: number;
	/** Would not open under the ring: logged under `integrations.vault`, the lease released. */
	unopenable: number;
	/** The database refused the commit; the lease runs out and the next run takes the row again. */
	failed: number;
	/** Rows per key after this run, both sealed tables. */
	census: VaultKeyCount[];
}

/** What one claimed row came to. */
type RewrapOutcome = "rewrapped" | "skipped" | "unopenable" | "failed";

/** The database a run speaks to. The live one is the service role's; a test swaps in its own. */
export interface VaultRotationDb {
	/** `fn_claim_secrets_for_rewrap`. */
	claim(activeKeyId: string, limit: number): Promise<RewrapClaim[]>;
	/** `fn_commit_rewrap`; a `null` secret only releases the lease. */
	commit(claim: RewrapClaim, secret: SealedSecret | null): Promise<boolean>;
	/** `fn_vault_key_census`. */
	census(): Promise<VaultKeyCount[]>;
	/** One `ops.log_entries` row for a row that would not open. Never throws. */
	logUnopenable(connectionId: string): Promise<void>;
}

// #endregion

// #region The live database

/** The `ops.log_entries` scope a row that would not open is logged under. */
export const VAULT_LOG_SCOPE = "integrations.vault";

const integrationsDb = () => getServiceClient().schema("integrations");

const LIVE_DB: VaultRotationDb = {
	async claim(keyId, limit) {
		const { data, error } = await integrationsDb().rpc("fn_claim_secrets_for_rewrap", {
			p_active_key_id: keyId,
			p_limit: limit,
		});
		if (error) throw new Error(`integrations.fn_claim_secrets_for_rewrap failed: ${error.message}`);
		return (data ?? []) as RewrapClaim[];
	},
	async commit(claim, secret) {
		const { data, error } = await integrationsDb().rpc("fn_commit_rewrap", {
			p_connection_id: claim.secret.connection_id,
			p_claimed_at: claim.claimed_at,
			p_read_key_id: claim.secret.key_id,
			p_read_wrapped_dek: claim.secret.wrapped_dek,
			p_secret: secret,
		});
		if (error) throw new Error(`integrations.fn_commit_rewrap failed: ${error.message}`);
		return data === true;
	},
	async census() {
		const { data, error } = await integrationsDb().rpc("fn_vault_key_census");
		if (error) throw new Error(`integrations.fn_vault_key_census failed: ${error.message}`);
		return ((data ?? []) as { table_name: VaultTable; key_id: string; row_count: number }[]).map((
			row,
		) => ({
			table: row.table_name,
			keyId: row.key_id,
			rows: Number(row.row_count),
		}));
	},
	async logUnopenable(connectionId) {
		try {
			const { error } = await getServiceClient().schema("ops").from("log_entries").insert({
				client_id: `integrations-rewrap-secrets:${connectionId}`,
				level: "error",
				message: `A token-vault row would not open under the key ring, so it was not re-sealed. ` +
					`It stays under its old key until its owner reconnects or disconnects the connection.`,
				occurred_at: new Date().toISOString(),
				source: "server",
				scope: VAULT_LOG_SCOPE,
				data: { connection_id: connectionId },
			});
			if (error) console.error("[integrations:vault] unopenable row not logged", error.message);
		} catch (error) {
			console.error(
				"[integrations:vault] unopenable row not logged",
				error instanceof Error ? error.message : "",
			);
		}
	},
};

let db: VaultRotationDb = LIVE_DB;

/** Swap the database a run speaks to (tests). Answers the function that puts the previous one back. */
export function useVaultRotationDb(fake: VaultRotationDb): () => void {
	const previous = db;
	db = fake;
	return () => {
		db = previous;
	};
}

// #endregion

// #region The sweep

const NOT_LIVE = "Connections aren't live in this environment.";
const NO_RING = "The token vault's keys aren't usable in this environment.";
const UNREACHABLE = "The token vault couldn't be reached just now.";

/** Re-seal one claimed row and commit it under its lease. Never throws. */
async function rewrapOne(claim: RewrapClaim): Promise<RewrapOutcome> {
	const id = claim.secret.connection_id;
	let sealed: SealedSecret;
	try {
		sealed = await reseal(id, claim.secret);
	} catch (error) {
		// The vault's errors name a key_id or a kind, never a token.
		console.error(
			"[integrations:vault] row would not open",
			id,
			error instanceof Error ? error.message : "",
		);
		await db.logUnopenable(id);
		try {
			await db.commit(claim, null);
		} catch (released) {
			console.error(
				"[integrations:vault] lease not released",
				id,
				released instanceof Error ? released.message : "",
			);
		}
		return "unopenable";
	}
	try {
		return (await db.commit(claim, sealed)) ? "rewrapped" : "skipped";
	} catch (error) {
		console.error(
			"[integrations:vault] re-seal not committed",
			id,
			error instanceof Error ? error.message : "",
		);
		return "failed";
	}
}

/** The token vault's key rotation: the re-seal sweep. */
export class VaultRotationBackendService {
	/**
	 * Re-seal under the active key up to `limit` rows still under another key (job
	 * `integrations-rewrap-secrets`). Rows go one at a time; one row's failure never stops the rest.
	 * 503 while the integrations gate is off or the key ring is refused.
	 */
	static async rewrapDue(limit = 100): Promise<ServiceResult<RewrapSweep>> {
		if (!isIntegrationsBackendLive()) return fail(503, { message: NOT_LIVE });
		let keyId: string;
		try {
			keyId = await activeKeyId();
		} catch (error) {
			console.error("[integrations:vault]", error instanceof Error ? error.message : "");
			return fail(503, { message: NO_RING });
		}
		try {
			const claims = await db.claim(keyId, limit);
			const outcomes: RewrapOutcome[] = [];
			for (const claim of claims) outcomes.push(await rewrapOne(claim));
			const count = (outcome: RewrapOutcome) => outcomes.filter((o) => o === outcome).length;
			return ok({
				activeKeyId: keyId,
				claimed: claims.length,
				rewrapped: count("rewrapped"),
				skipped: count("skipped"),
				unopenable: count("unopenable"),
				failed: count("failed"),
				census: await db.census(),
			});
		} catch (error) {
			console.error("[integrations:vault]", error instanceof Error ? error.message : "");
			return fail(503, { message: UNREACHABLE });
		}
	}
}

// #endregion
