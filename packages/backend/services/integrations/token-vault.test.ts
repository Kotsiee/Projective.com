/**
 * The token vault (Decision #343, ruling C4 (c)): the envelope round-trips, refuses another key's row,
 * fails a tag loudly, and never repeats a key or a nonce. The ring (CFG2, PRD-H2): a row under the
 * previous key opens, `reseal()` moves it to the active key with a fresh envelope and the AAD format
 * unchanged, and the boot refuses a ring that cannot work.
 */
import { assert, assertEquals, assertNotEquals, assertRejects, assertThrows } from "@std/assert";
import { type SealedSecret, SealedSecretSchema } from "@projective/types/integrations";
import { activeKeyId, assertVaultKeyAllowed, reseal, seal, unseal } from "./token-vault.ts";
import { test } from "@projective/testing";
import process from "node:process";

const CONNECTION = "c0a8012e-0000-4000-8000-000000000001";
const KEY = "ab".repeat(32);
const OTHER_KEY = "cd".repeat(32);
const TOKENS = { access_token: "ya29.access", refresh_token: "1//refresh" };
/** Two different keys whose `key_id`s collide (`env:aabbbe2a`), found by a birthday search. */
const COLLIDING = [
	"559ae227e4326e13903335db34b440c3173c91cfaaf31f217fd7d0efbce1410a",
	"70808d72cf987a7e2039315e32700b9f15a56f61a96bff2b2ed96b9c1daafbe9",
] as const;

const ENV: Record<string, string | undefined> = {
	USE_MOCKS: undefined,
	VITE_USE_MOCKS: undefined,
	INTEGRATIONS_BACKEND_LIVE: "true",
	SUPABASE_URL: "http://postgrest.fake",
	SUPABASE_ANON_KEY: "XXXX-XXXX",
	ENCRYPTION_KEY: KEY,
	ENCRYPTION_KEY_PREVIOUS: undefined,
};

/** Run `body` with the integrations gate on and a key configured, restoring the environment after. */
async function withVault(body: () => unknown, env: typeof ENV = {}) {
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

/** One bit flipped in the middle of a `\x…` value. */
function flipped(bytea: string): string {
	const at = Math.floor(bytea.length / 2);
	const nibble = (parseInt(bytea[at], 16) ^ 1).toString(16);
	return bytea.slice(0, at) + nibble + bytea.slice(at + 1);
}

// #region The envelope by hand
// These spell the envelope out with Web Crypto alone, so the tests pin the stored format rather than
// trust the module to agree with itself.

type Kind = "access_token" | "refresh_token" | "api_secret";
const CIPHER_COLUMNS = {
	access_token: ["access_token_cipher", "nonce"],
	refresh_token: ["refresh_token_cipher", "refresh_token_nonce"],
	api_secret: ["api_secret_cipher", "api_secret_nonce"],
} as const;

const bytes = (hex: string) =>
	Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));
const hexOf = (raw: Uint8Array) => Array.from(raw, (b) => b.toString(16).padStart(2, "0")).join("");
const bytea = (raw: Uint8Array) => `\\x${hexOf(raw)}`;
const unbytea = (value: string) => bytes(value.slice(2));

/** `env:` + the first 8 hex of sha256(key), computed here rather than by the module. */
async function keyIdByHand(keyHex: string): Promise<string> {
	return `env:${
		hexOf(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes(keyHex)))).slice(0, 8)
	}`;
}

/** The AAD every stored ciphertext is bound to. Changing it strands every row. */
const AAD = (connectionId: string, kind: Kind, keyId: string) =>
	new TextEncoder().encode(`${connectionId}|${kind}|${keyId}`);

const gcmKey = (raw: Uint8Array<ArrayBuffer>, use: KeyUsage) =>
	crypto.subtle.importKey("raw", raw, "AES-GCM", false, [use]);

/** Seal a row by hand, as any version of the vault has written one. */
async function sealByHand(
	keyHex: string,
	connectionId: string,
	plaintexts: Partial<Record<Kind, string>>,
): Promise<SealedSecret> {
	const keyId = await keyIdByHand(keyHex);
	const dek = crypto.getRandomValues(new Uint8Array(32));
	const wrapNonce = crypto.getRandomValues(new Uint8Array(12));
	const row: SealedSecret = {
		key_id: keyId,
		wrapped_dek: bytea(
			new Uint8Array(
				await crypto.subtle.encrypt(
					{ name: "AES-GCM", iv: wrapNonce },
					await gcmKey(bytes(keyHex), "encrypt"),
					dek,
				),
			),
		),
		wrapped_dek_nonce: bytea(wrapNonce),
		access_token_cipher: null,
		nonce: null,
		refresh_token_cipher: null,
		refresh_token_nonce: null,
		api_secret_cipher: null,
		api_secret_nonce: null,
	};
	const key = await gcmKey(dek, "encrypt");
	for (const [kind, plaintext] of Object.entries(plaintexts) as [Kind, string][]) {
		const nonce = crypto.getRandomValues(new Uint8Array(12));
		const [cipherColumn, nonceColumn] = CIPHER_COLUMNS[kind];
		row[cipherColumn] = bytea(
			new Uint8Array(
				await crypto.subtle.encrypt(
					{ name: "AES-GCM", iv: nonce, additionalData: AAD(connectionId, kind, keyId) },
					key,
					new TextEncoder().encode(plaintext),
				),
			),
		);
		row[nonceColumn] = bytea(nonce);
	}
	return row;
}

/** Open one token of a row by hand, with the AAD spelled out above. */
async function openByHand(
	keyHex: string,
	connectionId: string,
	kind: Kind,
	row: SealedSecret,
): Promise<string> {
	const dek = new Uint8Array(
		await crypto.subtle.decrypt(
			{ name: "AES-GCM", iv: unbytea(row.wrapped_dek_nonce) },
			await gcmKey(bytes(keyHex), "decrypt"),
			unbytea(row.wrapped_dek),
		),
	);
	const [cipherColumn, nonceColumn] = CIPHER_COLUMNS[kind];
	return new TextDecoder().decode(
		await crypto.subtle.decrypt(
			{
				name: "AES-GCM",
				iv: unbytea(row[nonceColumn]!),
				additionalData: AAD(connectionId, kind, row.key_id),
			},
			await gcmKey(dek, "decrypt"),
			unbytea(row[cipherColumn]!),
		),
	);
}
// #endregion

test("a sealed row round-trips each token, and holds neither as plaintext", () =>
	withVault(async () => {
		const sealed = await seal(CONNECTION, TOKENS);
		SealedSecretSchema.parse(sealed);
		assertEquals(sealed.key_id, await activeKeyId());
		assertEquals(await unseal(CONNECTION, sealed, "access_token"), TOKENS.access_token);
		assertEquals(await unseal(CONNECTION, sealed, "refresh_token"), TOKENS.refresh_token);
		assertEquals(await unseal(CONNECTION, sealed, "api_secret"), null);
		assertEquals(sealed.api_secret_cipher, null);
		assert(!JSON.stringify(sealed).includes(TOKENS.access_token));
	}));

test("key_id is env: and the first 8 hex of sha256(key)", () =>
	withVault(async () => {
		const raw = Uint8Array.from({ length: 32 }, () => 0xab);
		const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
		const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
		assertEquals(await activeKeyId(), `env:${hex.slice(0, 8)}`);
	}));

test("the strand: with key B active and key A gone, a row sealed under A refuses before any decryption", () =>
	withVault(async () => {
		const sealed = await seal(CONNECTION, TOKENS);
		await withVault(
			() =>
				assertRejects(
					() => unseal(CONNECTION, sealed, "access_token"),
					Error,
					"not the current key",
				),
			{ ENCRYPTION_KEY: OTHER_KEY },
		);
	}));

test("one flipped ciphertext byte fails the tag loudly", () =>
	withVault(async () => {
		const sealed = await seal(CONNECTION, TOKENS);
		await assertRejects(
			() =>
				unseal(
					CONNECTION,
					{ ...sealed, access_token_cipher: flipped(sealed.access_token_cipher!) },
					"access_token",
				),
			Error,
			"tag check",
		);
		await assertRejects(
			() =>
				unseal(CONNECTION, { ...sealed, wrapped_dek: flipped(sealed.wrapped_dek) }, "access_token"),
			Error,
			"tag check",
		);
	}));

test("a ciphertext moved to another connection or another column fails the tag", () =>
	withVault(async () => {
		const sealed = await seal(CONNECTION, TOKENS);
		const elsewhere = "c0a8012e-0000-4000-8000-000000000002";
		await assertRejects(() => unseal(elsewhere, sealed, "access_token"), Error, "tag check");
		const swapped = {
			...sealed,
			refresh_token_cipher: sealed.access_token_cipher,
			refresh_token_nonce: sealed.nonce,
		};
		await assertRejects(() => unseal(CONNECTION, swapped, "refresh_token"), Error, "tag check");
	}));

test("two seals of one plaintext share no DEK, nonce or ciphertext", () =>
	withVault(async () => {
		const first = await seal(CONNECTION, TOKENS);
		const second = await seal(CONNECTION, TOKENS);
		for (
			const column of [
				"wrapped_dek",
				"wrapped_dek_nonce",
				"access_token_cipher",
				"nonce",
				"refresh_token_cipher",
				"refresh_token_nonce",
			] as const
		) assertNotEquals(first[column], second[column], column);
		assertNotEquals(first.nonce, first.refresh_token_nonce);
	}));

test("with the gate off the vault refuses rather than encode", () =>
	withVault(async () => {
		await assertRejects(() => seal(CONNECTION, TOKENS), Error, "disabled");
		await assertRejects(
			() => unseal(CONNECTION, {} as Parameters<typeof unseal>[1], "access_token"),
			Error,
			"disabled",
		);
		await assertRejects(() => reseal(CONNECTION, {} as SealedSecret), Error, "disabled");
	}, { INTEGRATIONS_BACKEND_LIVE: "false" }));

test("a row sealed under A opens with B active and A as the previous key; seal() uses B alone", () =>
	withVault(async () => {
		const sealed = await seal(CONNECTION, TOKENS);
		await withVault(async () => {
			assertEquals(await unseal(CONNECTION, sealed, "access_token"), TOKENS.access_token);
			assertEquals(await unseal(CONNECTION, sealed, "refresh_token"), TOKENS.refresh_token);
			const fresh = await seal(CONNECTION, TOKENS);
			assertEquals(fresh.key_id, await keyIdByHand(OTHER_KEY));
			assertNotEquals(fresh.key_id, sealed.key_id);
		}, { ENCRYPTION_KEY: OTHER_KEY, ENCRYPTION_KEY_PREVIOUS: KEY });
	}));

test("reseal() moves a row to the active key with a fresh DEK and fresh nonces, and B alone opens it", () =>
	withVault(async () => {
		const plaintexts = { ...TOKENS, api_secret: "s3-secret-access-key" };
		const sealed = await seal(CONNECTION, plaintexts);
		await withVault(async () => {
			const moved = await reseal(CONNECTION, sealed);
			SealedSecretSchema.parse(moved);
			assertEquals(moved.key_id, await keyIdByHand(OTHER_KEY));
			for (
				const column of [
					"wrapped_dek",
					"wrapped_dek_nonce",
					"access_token_cipher",
					"nonce",
					"refresh_token_cipher",
					"refresh_token_nonce",
					"api_secret_cipher",
					"api_secret_nonce",
				] as const
			) assertNotEquals(moved[column], sealed[column], column);
			for (const plaintext of Object.values(plaintexts)) {
				assert(!JSON.stringify(moved).includes(plaintext));
			}
			await withVault(async () => {
				assertEquals(await unseal(CONNECTION, moved, "access_token"), plaintexts.access_token);
				assertEquals(await unseal(CONNECTION, moved, "refresh_token"), plaintexts.refresh_token);
				assertEquals(await unseal(CONNECTION, moved, "api_secret"), plaintexts.api_secret);
				await assertRejects(
					() => unseal(CONNECTION, sealed, "access_token"),
					Error,
					"not the current key",
				);
			}, { ENCRYPTION_KEY: OTHER_KEY, ENCRYPTION_KEY_PREVIOUS: undefined });
		}, { ENCRYPTION_KEY: OTHER_KEY, ENCRYPTION_KEY_PREVIOUS: KEY });
	}));

test("reseal() keeps exactly the kinds a row holds: an S3 key pair stays without a refresh token", () =>
	withVault(async () => {
		const sealed = await seal(CONNECTION, { access_token: "AKIAEXAMPLE", api_secret: "s3-secret" });
		await withVault(async () => {
			const moved = await reseal(CONNECTION, sealed);
			assertEquals(moved.refresh_token_cipher, null);
			assertEquals(moved.refresh_token_nonce, null);
			assertEquals(await unseal(CONNECTION, moved, "access_token"), "AKIAEXAMPLE");
			assertEquals(await unseal(CONNECTION, moved, "api_secret"), "s3-secret");
		}, { ENCRYPTION_KEY: OTHER_KEY, ENCRYPTION_KEY_PREVIOUS: KEY });
	}));

test("the AAD stays <connection_id>|<kind>|<key_id>, for a row written by hand and after a reseal", () =>
	withVault(async () => {
		const byHand = await sealByHand(KEY, CONNECTION, TOKENS);
		assertEquals(await unseal(CONNECTION, byHand, "refresh_token"), TOKENS.refresh_token);
		const sealed = await seal(CONNECTION, TOKENS);
		assertEquals(await openByHand(KEY, CONNECTION, "access_token", sealed), TOKENS.access_token);
		await withVault(async () => {
			const moved = await reseal(CONNECTION, byHand);
			assertEquals(
				await openByHand(OTHER_KEY, CONNECTION, "access_token", moved),
				TOKENS.access_token,
			);
			assertEquals(
				await openByHand(OTHER_KEY, CONNECTION, "refresh_token", moved),
				TOKENS.refresh_token,
			);
		}, { ENCRYPTION_KEY: OTHER_KEY, ENCRYPTION_KEY_PREVIOUS: KEY });
	}));

test("reseal() of a row the ring cannot open throws, and quotes no plaintext", () =>
	withVault(async () => {
		const sealed = await seal(CONNECTION, TOKENS);
		const altered = { ...sealed, refresh_token_cipher: flipped(sealed.refresh_token_cipher!) };
		await withVault(async () => {
			const error = await assertRejects(() => reseal(CONNECTION, altered), Error, "tag check");
			assert(!error.message.includes(TOKENS.access_token));
		}, { ENCRYPTION_KEY: OTHER_KEY, ENCRYPTION_KEY_PREVIOUS: KEY });
		await withVault(
			() =>
				assertRejects(
					() => reseal(CONNECTION, sealed),
					Error,
					"not the current key or the previous one",
				),
			{ ENCRYPTION_KEY: OTHER_KEY },
		);
	}));

test("the ring refuses a malformed previous key, the active key twice, and colliding key_ids", () =>
	withVault(async () => {
		assertEquals(await keyIdByHand(COLLIDING[0]), await keyIdByHand(COLLIDING[1]));
		const refusals: [Record<string, string>, string][] = [
			[{ ENCRYPTION_KEY_PREVIOUS: "zz".repeat(32) }, "ENCRYPTION_KEY_PREVIOUS is set but"],
			[{ ENCRYPTION_KEY_PREVIOUS: "ab".repeat(16) }, "ENCRYPTION_KEY_PREVIOUS is set but"],
			[{ ENCRYPTION_KEY_PREVIOUS: KEY }, "is the active key"],
			[{ ENCRYPTION_KEY_PREVIOUS: KEY.toUpperCase() }, "is the active key"],
			[{ ENCRYPTION_KEY: COLLIDING[0], ENCRYPTION_KEY_PREVIOUS: COLLIDING[1] }, "share a key_id"],
		];
		for (const [env, message] of refusals) {
			await withVault(async () => {
				assertThrows(assertVaultKeyAllowed, Error, "Refusing to start");
				assertThrows(assertVaultKeyAllowed, Error, message);
				// No silent fallback to the active key alone: every vault call refuses too.
				await assertRejects(() => seal(CONNECTION, TOKENS), Error, message);
			}, env);
			await withVault(assertVaultKeyAllowed, { ...env, INTEGRATIONS_BACKEND_LIVE: "false" });
		}
		for (const fine of ["XXXX-XXXX", "", OTHER_KEY]) {
			await withVault(assertVaultKeyAllowed, { ENCRYPTION_KEY_PREVIOUS: fine });
		}
		const sealed = await seal(CONNECTION, TOKENS);
		await withVault(
			() =>
				assertRejects(
					() => unseal(CONNECTION, sealed, "access_token"),
					Error,
					"not the current key",
				),
			{ ENCRYPTION_KEY: OTHER_KEY, ENCRYPTION_KEY_PREVIOUS: "XXXX-XXXX" },
		);
	}));

test("no refusal quotes a key", () =>
	withVault(async () => {
		for (
			const env of [
				{ ENCRYPTION_KEY_PREVIOUS: KEY },
				{ ENCRYPTION_KEY_PREVIOUS: "zz".repeat(32) },
				{ ENCRYPTION_KEY: COLLIDING[0], ENCRYPTION_KEY_PREVIOUS: COLLIDING[1] },
			]
		) {
			await withVault(() => {
				const error = assertThrows(assertVaultKeyAllowed);
				for (const value of Object.values(env)) {
					assert(
						!(error as Error).message.toLowerCase().includes(value.toLowerCase().slice(0, 16)),
					);
				}
			}, env);
		}
	}));

test("the boot refuses a missing, placeholder or short key while the gate is on", () =>
	withVault(async () => {
		assertVaultKeyAllowed();
		for (const bad of [undefined, "XXXX-XXXX", "ab".repeat(16), "zz".repeat(32)]) {
			await withVault(
				() => void assertThrows(assertVaultKeyAllowed, Error, "Refusing to start"),
				{ ENCRYPTION_KEY: bad },
			);
		}
		await withVault(assertVaultKeyAllowed, {
			INTEGRATIONS_BACKEND_LIVE: "false",
			ENCRYPTION_KEY: undefined,
		});
	}));
