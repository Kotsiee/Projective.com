import { createHash } from "node:crypto";
import type { SealedSecret } from "@projective/types/integrations";
import { serverEnv } from "../../core/env.ts";
import { isIntegrationsBackendLive } from "../../core/supabase.ts";

/**
 * token-vault — envelope encryption for `integrations.connection_secrets`.
 *
 * **SERVICE-ROLE ONLY.** That table has RLS on, no policy and no `authenticated` grant, and it is
 * projected by no view. Column safety is therefore STRUCTURAL, not a policy that could be loosened: a
 * client reads connections through `integrations.v_my_connections`, which physically cannot project a
 * token column. Nothing in this module may be reachable from a route that runs under a user's JWT.
 *
 * The key-encryption key is the `ENCRYPTION_KEY` env, not a KMS (Decision #343, ruling C4 (c), which
 * resolves Decision #59); the envelope columns are Decision #335 (b).
 *
 * ### The envelope
 *
 * Every write of a row mints a fresh 256-bit data key (DEK), wraps it under the KEK with AES-256-GCM
 * and its own nonce, and seals each token under the DEK with its own 96-bit nonce and the AAD
 * `<connection_id>|<kind>|<key_id>`, so a ciphertext moved to another row or another column fails its
 * tag. `key_id` is `env:` + the first 8 hex of sha256(KEK), and {@link unseal} refuses a row whose
 * `key_id` names no key of the ring rather than decrypt garbage. Web Crypto appends each 16-byte tag
 * to its ciphertext, so no tag column exists.
 *
 * ### Rotation (OPERATIONS CFG2, PRD-H2)
 *
 * The ring is two keys. `ENCRYPTION_KEY` is the active one: {@link seal} uses it alone.
 * `ENCRYPTION_KEY_PREVIOUS` is optional, and {@link unseal} opens a row under it by its `key_id`. A
 * rotation is a full RE-SEAL, never a re-wrap of the DEK: the `key_id` sits inside every token's AAD,
 * so a DEK merely re-wrapped under the new key would leave ciphers that fail their tag under the new
 * `key_id`. {@link reseal} opens every kind a row holds and seals them again under the active key, with
 * a fresh DEK and fresh nonces, and the AAD format never changes: every stored row depends on it.
 * Every refresh re-seals its row under the active key on its own; the `integrations-rewrap-secrets`
 * job (`VaultRotationBackendService`) re-seals the rest, under the refresh lease. A third key waits
 * until that sweep has finished. The runbook is SYSTEM_ARCHITECTURE.md §The token vault.
 */

// #region Shapes

/** Which credential a sealed column holds. Part of each ciphertext's AAD. */
export type SecretKind = "access_token" | "refresh_token" | "api_secret";

/** The plaintexts one row holds. Only {@link seal} takes these, and it keeps none of them. */
export type SecretPlaintexts = Partial<Record<SecretKind, string>>;

/** Each kind's cipher and nonce columns. `nonce` is the access token's. */
const COLUMNS = {
	access_token: ["access_token_cipher", "nonce"],
	refresh_token: ["refresh_token_cipher", "refresh_token_nonce"],
	api_secret: ["api_secret_cipher", "api_secret_nonce"],
} as const satisfies Record<SecretKind, readonly [keyof SealedSecret, keyof SealedSecret]>;

const KINDS = Object.keys(COLUMNS) as SecretKind[];

// #endregion

// #region Bytes

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const toHex = (bytes: Uint8Array) =>
	Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

const fromHex = (hex: string) =>
	Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));

/** PostgREST's text form of a `bytea`. */
const toBytea = (bytes: Uint8Array) => `\\x${toHex(bytes)}`;
const fromBytea = (value: string) => fromHex(value.slice(2));

const randomNonce = () => crypto.getRandomValues(new Uint8Array(12));

const aad = (connectionId: string, kind: SecretKind, keyId: string) =>
	encoder.encode(`${connectionId}|${kind}|${keyId}`);

async function gcmSeal(
	key: CryptoKey,
	iv: Uint8Array<ArrayBuffer>,
	plaintext: Uint8Array<ArrayBuffer>,
	additionalData?: Uint8Array<ArrayBuffer>,
): Promise<string> {
	const params: AesGcmParams = additionalData
		? { name: "AES-GCM", iv, additionalData }
		: { name: "AES-GCM", iv };
	return toBytea(new Uint8Array(await crypto.subtle.encrypt(params, key, plaintext)));
}

// #endregion

// #region The key ring

const KEY_HEX = /^[0-9a-f]{64}$/i;
const PLACEHOLDER = "XXXX-XXXX";

/** One configured key: its hex and the `key_id` a row sealed under it records. */
interface RingEntry {
	hex: string;
	keyId: string;
}

/** The ring as configured, or why it is refused. A refusal never quotes a key. */
type RingRead =
	| { ok: true; active: RingEntry; previous: RingEntry | null }
	| { ok: false; problem: string };

/** One imported key of the ring. */
interface RingKey {
	kek: CryptoKey;
	keyId: string;
}

/** The loaded ring: the active key seals; either key opens a row whose `key_id` names it. */
interface KeyRing {
	active: RingKey;
	previous: RingKey | null;
}

/** `env:` + the first 8 hex of sha256(the key's 32 bytes). Zeroes the bytes it was given. */
function keyIdOf(raw: Uint8Array): string {
	try {
		return `env:${createHash("sha256").update(raw).digest("hex").slice(0, 8)}`;
	} finally {
		raw.fill(0);
	}
}

/**
 * Read the ring from the environment. Read at call time, never captured at import, so a changed key
 * takes effect on the next seal. An unset or `XXXX-XXXX` `ENCRYPTION_KEY_PREVIOUS` is no previous key.
 * Refused: an active key that is missing, the placeholder or not 32 bytes of hex; a previous key that
 * is set but malformed; a previous key equal to the active one; two keys whose `key_id`s collide.
 */
function readRing(): RingRead {
	const env = serverEnv();
	const active = env.encryptionKey?.trim();
	if (!active || !KEY_HEX.test(active)) {
		return {
			ok: false,
			problem: "ENCRYPTION_KEY is missing, a placeholder or not 32 bytes of hex.",
		};
	}
	const activeEntry = { hex: active, keyId: keyIdOf(fromHex(active)) };
	const previous = env.encryptionKeyPrevious?.trim();
	if (!previous || previous === PLACEHOLDER) {
		return { ok: true, active: activeEntry, previous: null };
	}
	if (!KEY_HEX.test(previous)) {
		return { ok: false, problem: "ENCRYPTION_KEY_PREVIOUS is set but is not 32 bytes of hex." };
	}
	if (previous.toLowerCase() === active.toLowerCase()) {
		return {
			ok: false,
			problem: "ENCRYPTION_KEY_PREVIOUS is the active key; remove it or name the old key.",
		};
	}
	const previousEntry = { hex: previous, keyId: keyIdOf(fromHex(previous)) };
	if (previousEntry.keyId === activeEntry.keyId) {
		return {
			ok: false,
			problem: "ENCRYPTION_KEY and ENCRYPTION_KEY_PREVIOUS share a key_id; generate another key.",
		};
	}
	return { ok: true, active: activeEntry, previous: previousEntry };
}

async function importKek({ hex, keyId }: RingEntry): Promise<RingKey> {
	const raw = fromHex(hex);
	try {
		return {
			kek: await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]),
			keyId,
		};
	} finally {
		raw.fill(0);
	}
}

/** The ring's keys, imported. Throws the ring's refusal, which never quotes a key. */
async function loadKeyRing(): Promise<KeyRing> {
	const ring = readRing();
	if (!ring.ok) throw new Error(`token-vault: ${ring.problem}`);
	return {
		active: await importKek(ring.active),
		previous: ring.previous ? await importKek(ring.previous) : null,
	};
}

/**
 * Refuse to boot with the integrations gate on and a ring that cannot load: no usable active key, a
 * malformed previous key, a previous key equal to the active one, or two colliding `key_id`s. Called
 * once by `apps/web/server.ts` after the env files load, in production too; throws, so the server never
 * starts listening.
 */
export function assertVaultKeyAllowed(): void {
	if (!isIntegrationsBackendLive()) return;
	const ring = readRing();
	if (!ring.ok) {
		throw new Error(`Refusing to start: INTEGRATIONS_BACKEND_LIVE is on, but ${ring.problem}`);
	}
}

/** The `key_id` new rows record: `env:` + the first 8 hex of sha256(the active KEK). */
export async function activeKeyId(): Promise<string> {
	return (await loadKeyRing()).active.keyId;
}

// #endregion

// #region Operations

/**
 * Seal one row's credentials under a fresh DEK.
 *
 * Refuses while the integrations gate is off rather than returning a reversible encoding: a stub that
 * base64s a token and calls it sealed writes a row indistinguishable from a real one, which would
 * survive the gate flip as plaintext in a table nobody looks inside.
 */
export async function seal(
	connectionId: string,
	plaintexts: SecretPlaintexts,
): Promise<SealedSecret> {
	if (!isIntegrationsBackendLive()) {
		throw new Error("token-vault: sealing is disabled while INTEGRATIONS_BACKEND_LIVE is off.");
	}
	const { kek, keyId } = (await loadKeyRing()).active;
	const dek = crypto.getRandomValues(new Uint8Array(32));
	try {
		const key = await crypto.subtle.importKey("raw", dek, "AES-GCM", false, ["encrypt"]);
		const wrapNonce = randomNonce();
		const sealed: SealedSecret = {
			key_id: keyId,
			wrapped_dek: await gcmSeal(kek, wrapNonce, dek),
			wrapped_dek_nonce: toBytea(wrapNonce),
			access_token_cipher: null,
			nonce: null,
			refresh_token_cipher: null,
			refresh_token_nonce: null,
			api_secret_cipher: null,
			api_secret_nonce: null,
		};
		for (const kind of KINDS) {
			const plaintext = plaintexts[kind];
			if (plaintext === undefined) continue;
			const nonce = randomNonce();
			const [cipherColumn, nonceColumn] = COLUMNS[kind];
			sealed[cipherColumn] = await gcmSeal(
				key,
				nonce,
				encoder.encode(plaintext),
				aad(connectionId, kind, keyId),
			);
			sealed[nonceColumn] = toBytea(nonce);
		}
		return sealed;
	} finally {
		dek.fill(0);
	}
}

/**
 * Open one credential of a sealed row, or `null` when the row holds none of that kind.
 *
 * The plaintext must never be returned to a route, echoed into a `ServiceResult`, written to a log
 * line, or attached to an error. The row opens under whichever ring key its `key_id` names; a row under
 * any other key refuses before any decryption. A failed tag is a tamper signal and throws, never a
 * partial read.
 */
export async function unseal(
	connectionId: string,
	secret: SealedSecret,
	kind: SecretKind,
): Promise<string | null> {
	if (!isIntegrationsBackendLive()) {
		throw new Error("token-vault: unsealing is disabled while INTEGRATIONS_BACKEND_LIVE is off.");
	}
	const ring = await loadKeyRing();
	const ringKey = [ring.active, ring.previous].find((key) => key?.keyId === secret.key_id);
	if (!ringKey) {
		throw new Error(
			`token-vault: this row was sealed under ${secret.key_id}, not the current key or the previous one.`,
		);
	}
	const { kek, keyId } = ringKey;
	const [cipherColumn, nonceColumn] = COLUMNS[kind];
	const cipher = secret[cipherColumn];
	const nonce = secret[nonceColumn];
	if (!cipher || !nonce) return null;

	let dek: Uint8Array<ArrayBuffer> | null = null;
	try {
		dek = new Uint8Array(
			await crypto.subtle.decrypt(
				{ name: "AES-GCM", iv: fromBytea(secret.wrapped_dek_nonce) },
				kek,
				fromBytea(secret.wrapped_dek),
			),
		);
		const key = await crypto.subtle.importKey("raw", dek, "AES-GCM", false, ["decrypt"]);
		return decoder.decode(
			await crypto.subtle.decrypt(
				{
					name: "AES-GCM",
					iv: fromBytea(nonce),
					additionalData: aad(connectionId, kind, keyId),
				},
				key,
				fromBytea(cipher),
			),
		);
	} catch {
		throw new Error(`token-vault: the ${kind} failed its tag check; the row was altered.`);
	} finally {
		dek?.fill(0);
	}
}

/**
 * Re-seal one row under the active key (key rotation, CFG2): open every kind it holds, under whichever
 * ring key its `key_id` names, then {@link seal} them again with a fresh DEK and fresh nonces. Each
 * open and the seal zero their own DEK. A row that will not open throws, as {@link unseal} does, and
 * the plaintexts never leave this call.
 */
export async function reseal(connectionId: string, secret: SealedSecret): Promise<SealedSecret> {
	const plaintexts: SecretPlaintexts = {};
	try {
		for (const kind of KINDS) {
			const plaintext = await unseal(connectionId, secret, kind);
			if (plaintext !== null) plaintexts[kind] = plaintext;
		}
		return await seal(connectionId, plaintexts);
	} finally {
		for (const kind of KINDS) delete plaintexts[kind];
	}
}

// #endregion
