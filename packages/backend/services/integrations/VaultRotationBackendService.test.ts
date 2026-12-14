/**
 * The token vault's re-seal sweep (OPERATIONS CFG2, PRD-H2) against a fake database that keeps the
 * SQL doors' rules: the claim takes rows under any key but the active one and leases them, and the
 * commit writes only under its own lease over the envelope it read. What the definers themselves do is
 * `supabase/probes/vault_rewrap.sql`; the real wiring is the rotation drill.
 */
import { assert, assertEquals } from "@std/assert";
import type { ConnectionSecretRow, SealedSecret } from "@projective/types/integrations";
import { seal, unseal } from "./token-vault.ts";
import {
	type RewrapClaim,
	type RewrapSweep,
	useVaultRotationDb,
	type VaultKeyCount,
	VaultRotationBackendService as Service,
	type VaultRotationDb,
} from "./VaultRotationBackendService.ts";
import { test } from "@projective/testing";
import process from "node:process";

// #region Kit
const KEY_A = "ab".repeat(32);
const KEY_B = "cd".repeat(32);
const KEY_C = "ef".repeat(32);
const OAUTH = "c0a8012e-0000-4000-8000-000000000001";
const S3 = "c0a8012e-0000-4000-8000-000000000002";
const ON_B = "c0a8012e-0000-4000-8000-000000000003";
const STRANGER = "c0a8012e-0000-4000-8000-000000000004";
const OAUTH_TOKENS = { access_token: "ya29.access", refresh_token: "1//refresh" };
const S3_KEYS = { access_token: "AKIAEXAMPLE", api_secret: "s3-secret-access-key" };

const ENV: Record<string, string | undefined> = {
	USE_MOCKS: undefined,
	VITE_USE_MOCKS: undefined,
	INTEGRATIONS_BACKEND_LIVE: "true",
	SUPABASE_URL: "http://postgrest.fake",
	SUPABASE_ANON_KEY: "XXXX-XXXX",
	ENCRYPTION_KEY: KEY_A,
	ENCRYPTION_KEY_PREVIOUS: undefined,
};

/** Run `body` under `env` (over {@link ENV}), restoring the environment after. */
async function withEnv(env: typeof ENV, body: () => unknown) {
	const merged = { ...ENV, ...env };
	const saved = Object.keys(merged).map((name) => [name, process.env[name]] as const);
	const apply = (name: string, value: string | undefined) =>
		value === undefined ? delete process.env[name] : (process.env[name] = value);
	for (const [name, value] of Object.entries(merged)) apply(name, value);
	try {
		await body();
	} finally {
		for (const [name, value] of saved) apply(name, value);
	}
}

/** The rotation's env: B active, A previous. */
const ROTATING = { ENCRYPTION_KEY: KEY_B, ENCRYPTION_KEY_PREVIOUS: KEY_A };

function row(connectionId: string, sealed: SealedSecret): ConnectionSecretRow {
	return {
		...sealed,
		connection_id: connectionId,
		token_type: "bearer",
		access_token_expires_at: null,
		refresh_token_expires_at: null,
		encryption_alg: "aes-256-gcm",
		rotated_at: null,
		created_at: "2026-12-01T00:00:00+00:00",
		updated_at: "2026-12-01T00:00:00+00:00",
	};
}

/**
 * An in-memory `connection_secrets` with the doors' rules. `beforeCommit` lets a test act between a
 * claim and its commit, as a concurrent refresh would.
 */
class FakeVault implements VaultRotationDb {
	rows = new Map<string, ConnectionSecretRow>();
	leases = new Map<string, string>();
	logged: string[] = [];
	commits: { id: string; secret: SealedSecret | null }[] = [];
	beforeCommit?: (claim: RewrapClaim) => void;
	failCommitFor?: string;
	private tick = 0;

	add(id: string, sealed: SealedSecret) {
		this.rows.set(id, row(id, sealed));
	}

	claim(activeKeyId: string, limit: number): Promise<RewrapClaim[]> {
		const claims: RewrapClaim[] = [];
		for (const [id, secret] of this.rows) {
			if (claims.length >= limit) break;
			if (secret.key_id === activeKeyId || this.leases.has(id)) continue;
			const lease = `2026-12-11T14:00:${String(this.tick++).padStart(2, "0")}+00:00`;
			this.leases.set(id, lease);
			claims.push({ secret: structuredClone(secret), claimed_at: lease });
		}
		return Promise.resolve(claims);
	}

	commit(claim: RewrapClaim, secret: SealedSecret | null): Promise<boolean> {
		const id = claim.secret.connection_id;
		this.beforeCommit?.(claim);
		if (this.failCommitFor === id) return Promise.reject(new Error("database refused"));
		this.commits.push({ id, secret });
		if (this.leases.get(id) !== claim.claimed_at) return Promise.resolve(false);
		const current = this.rows.get(id);
		const same = current && current.key_id === claim.secret.key_id &&
			current.wrapped_dek === claim.secret.wrapped_dek;
		this.leases.delete(id);
		if (!same || !secret) return Promise.resolve(false);
		this.rows.set(id, { ...current, ...secret, rotated_at: "2026-12-11T14:01:00+00:00" });
		return Promise.resolve(true);
	}

	census(): Promise<VaultKeyCount[]> {
		const counts = new Map<string, number>();
		for (const { key_id } of this.rows.values()) counts.set(key_id, (counts.get(key_id) ?? 0) + 1);
		return Promise.resolve(
			[...counts].sort().map(([keyId, rows]) => ({
				table: "connection_secrets" as const,
				keyId,
				rows,
			})),
		);
	}

	logUnopenable(connectionId: string): Promise<void> {
		this.logged.push(connectionId);
		return Promise.resolve();
	}
}

/** Run `body` against a fresh fake vault seeded by `seed` under key A. */
async function vault(
	seed: (fake: FakeVault) => Promise<void>,
	body: (fake: FakeVault) => Promise<void>,
) {
	const fake = new FakeVault();
	await withEnv({}, () => seed(fake));
	const restore = useVaultRotationDb(fake);
	try {
		await body(fake);
	} finally {
		restore();
	}
}

const twoRowsUnderA = async (fake: FakeVault) => {
	fake.add(OAUTH, await seal(OAUTH, OAUTH_TOKENS));
	fake.add(S3, await seal(S3, S3_KEYS));
};

const keyIdOf = (keyHex: string) => withKey(keyHex, async () => (await seal(OAUTH, {})).key_id);

async function withKey<T>(keyHex: string, read: () => Promise<T>): Promise<T> {
	let value!: T;
	await withEnv({ ENCRYPTION_KEY: keyHex }, async () => {
		value = await read();
	});
	return value;
}
/** The sweep a run answered, asserting it succeeded. */
async function run(limit: number): Promise<RewrapSweep> {
	const result = await Service.rewrapDue(limit);
	assert(result.ok && result.data, `the run answered ${result.status}`);
	return result.data;
}
// #endregion

test("a sweep re-seals every row under the old key, and B alone then opens them", () =>
	vault(async (fake) => {
		await twoRowsUnderA(fake);
		await withEnv(
			{ ENCRYPTION_KEY: KEY_B },
			async () => fake.add(ON_B, await seal(ON_B, OAUTH_TOKENS)),
		);
	}, async (fake) => {
		const keyB = await keyIdOf(KEY_B);
		await withEnv(ROTATING, async () => {
			const result = await run(100);
			assertEquals(result.activeKeyId, keyB);
			assertEquals(
				{ ...result, census: undefined },
				{
					activeKeyId: keyB,
					claimed: 2,
					rewrapped: 2,
					skipped: 0,
					unopenable: 0,
					failed: 0,
					census: undefined,
				},
			);
			assertEquals(result.census, [{ table: "connection_secrets", keyId: keyB, rows: 3 }]);
			assertEquals(fake.commits.map((c) => c.id).sort(), [OAUTH, S3]);
		});
		await withEnv({ ENCRYPTION_KEY: KEY_B }, async () => {
			assertEquals(
				await unseal(OAUTH, fake.rows.get(OAUTH)!, "refresh_token"),
				OAUTH_TOKENS.refresh_token,
			);
			assertEquals(await unseal(S3, fake.rows.get(S3)!, "api_secret"), S3_KEYS.api_secret);
			assertEquals(fake.rows.get(S3)!.refresh_token_cipher, null);
		});
	}));

test("with every row on the active key a run claims nothing", () =>
	vault(twoRowsUnderA, async (fake) => {
		await withEnv({}, async () => {
			const result = await run(100);
			assertEquals(result.claimed, 0);
			assertEquals(fake.commits, []);
		});
	}));

test("the limit caps a run, and the next run takes the rest", () =>
	vault(twoRowsUnderA, async () => {
		await withEnv(ROTATING, async () => {
			const first = await run(1);
			assertEquals([first.claimed, first.rewrapped], [1, 1]);
			const second = await run(1);
			assertEquals([second.claimed, second.rewrapped], [1, 1]);
			const third = await run(1);
			assertEquals(third.claimed, 0);
		});
	}));

test("a row a refresh rewrote between claim and commit is skipped, and its tokens stand", () =>
	vault(twoRowsUnderA, async (fake) => {
		let refreshed: SealedSecret | null = null;
		fake.beforeCommit = (claim) => {
			if (claim.secret.connection_id !== OAUTH || refreshed) return;
			// The lease ran out and a refresh took the row, rotated its token and committed.
			refreshed = { ...claim.secret, wrapped_dek: "\\x00", refresh_token_cipher: "\\x01" };
			fake.rows.set(OAUTH, { ...fake.rows.get(OAUTH)!, ...refreshed });
			fake.leases.set(OAUTH, "2026-12-11T14:06:00+00:00");
		};
		await withEnv(ROTATING, async () => {
			const result = await run(100);
			assertEquals([result.rewrapped, result.skipped], [1, 1]);
		});
		assertEquals(fake.rows.get(OAUTH)!.refresh_token_cipher, "\\x01");
		assertEquals(fake.leases.get(OAUTH), "2026-12-11T14:06:00+00:00");
	}));

test("a row that will not open is logged by its id alone, released, and never blocks the rest", () =>
	vault(async (fake) => {
		await twoRowsUnderA(fake);
		// Sealed under a third key, outside the ring.
		await withEnv(
			{ ENCRYPTION_KEY: KEY_C },
			async () => fake.add(STRANGER, await seal(STRANGER, OAUTH_TOKENS)),
		);
	}, async (fake) => {
		const realError = console.error;
		const printed: string[] = [];
		console.error = (...args: unknown[]) => void printed.push(args.map(String).join(" "));
		try {
			await withEnv(ROTATING, async () => {
				const result = await run(100);
				assertEquals(
					[result.claimed, result.rewrapped, result.unopenable],
					[3, 2, 1],
				);
				assertEquals(fake.logged, [STRANGER]);
				assertEquals(fake.commits.find((c) => c.id === STRANGER)?.secret, null);
				assertEquals(fake.leases.has(STRANGER), false);
			});
		} finally {
			console.error = realError;
		}
		const everything = JSON.stringify({ printed, rows: [...fake.rows.values()] });
		for (
			const secret of [
				...Object.values(OAUTH_TOKENS),
				...Object.values(S3_KEYS),
				KEY_A,
				KEY_B,
				KEY_C,
			]
		) {
			assert(!everything.includes(secret), "no plaintext or key reaches a log line or a row");
		}
	}));

test("a tampered row is unopenable too, and keeps its envelope", () =>
	vault(async (fake) => {
		await twoRowsUnderA(fake);
		const original = fake.rows.get(OAUTH)!;
		const cipher = original.refresh_token_cipher!;
		const at = Math.floor(cipher.length / 2);
		fake.rows.set(OAUTH, {
			...original,
			refresh_token_cipher: cipher.slice(0, at) + (parseInt(cipher[at], 16) ^ 1).toString(16) +
				cipher.slice(at + 1),
		});
	}, async (fake) => {
		const before = structuredClone(fake.rows.get(OAUTH));
		const realError = console.error;
		console.error = () => {};
		try {
			await withEnv(ROTATING, async () => {
				const result = await run(100);
				assertEquals([result.rewrapped, result.unopenable], [1, 1]);
			});
		} finally {
			console.error = realError;
		}
		assertEquals(fake.rows.get(OAUTH), before);
	}));

test("a commit the database refuses counts as failed, and the run goes on", () =>
	vault(twoRowsUnderA, async (fake) => {
		fake.failCommitFor = OAUTH;
		const realError = console.error;
		console.error = () => {};
		try {
			await withEnv(ROTATING, async () => {
				const result = await run(100);
				assertEquals([result.rewrapped, result.failed], [1, 1]);
			});
		} finally {
			console.error = realError;
		}
	}));

test("the gate off, or a ring the boot would refuse, answers 503 and claims nothing", () =>
	vault(twoRowsUnderA, async (fake) => {
		const realError = console.error;
		console.error = () => {};
		try {
			await withEnv({ ...ROTATING, INTEGRATIONS_BACKEND_LIVE: "false" }, async () => {
				const result = await Service.rewrapDue(100);
				assertEquals(result.ok ? 200 : result.status, 503);
			});
			for (const ring of [{ ENCRYPTION_KEY_PREVIOUS: KEY_A }, { ENCRYPTION_KEY: "XXXX-XXXX" }]) {
				await withEnv(ring, async () => {
					const result = await Service.rewrapDue(100);
					assertEquals(result.ok ? 200 : result.status, 503);
				});
			}
		} finally {
			console.error = realError;
		}
		assertEquals(fake.commits, []);
		assertEquals(fake.leases.size, 0);
	}));
