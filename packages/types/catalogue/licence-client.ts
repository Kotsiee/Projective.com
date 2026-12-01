/**
 * licence-client — the check a kit makes against Projective's licence gateway, written to FAIL OPEN
 * (MARKETPLACE SC9 phase 6, Decision #656; ASSET_DELIVERY_ARCHITECTURE.md §9.3).
 *
 * A buyer's production system must never stop because Projective is unreachable. So
 * {@link checkLicence} never throws and never hangs: a network error, a timeout, a 4xx or 5xx, a body
 * it cannot read or a signature it cannot verify all answer `unverified`, which a kit treats as
 * "continue". Only a signed `valid: false` from the gateway answers `invalid`, and a kit should use
 * that only to withhold an update, never to stop what the buyer already runs.
 *
 * Dependency-free (Web APIs only: `fetch`, `AbortController`, Web Crypto), so a seller can copy it into
 * a kit as it stands. Call it from a server or a build step: the token is a secret, so it never
 * belongs in a browser bundle.
 *
 * @module
 */

// #region Types
/** One published key, as `GET /api/licences/keys` lists it. */
export interface LicencePublicKey {
	keyId: string;
	/** The raw 32-byte Ed25519 public key, unpadded base64url. */
	publicKey: string;
}

/** What {@link checkLicence} needs. */
export interface LicenceCheckOptions {
	/** The site's origin, e.g. `https://projective.dev`. */
	origin: string;
	/** The purchase's `pjt_` token. */
	token: string;
	/** The package (`@projective-kits/prd-…`) or its `prd-` slug. */
	product: string;
	/** The version the kit is, e.g. `1.0.0`. */
	version: string;
	/**
	 * Keys to verify the verdict's signature against; without them the verdict is trusted as it
	 * arrived over TLS. A signature that does not verify answers `unverified`.
	 */
	keys?: LicencePublicKey[];
	/** How long to wait for the gateway, in milliseconds. Default 3000. */
	timeoutMs?: number;
	/** The fetch to use (a test's, or a runtime's own). Default `globalThis.fetch`. */
	fetch?: typeof fetch;
}

/** What a check concluded. Only `invalid` is the gateway's own word that the licence does not hold. */
export type LicenceCheck =
	| { status: "valid"; expiresAt: string; statement: Record<string, unknown> }
	| { status: "invalid"; expiresAt: string; statement: Record<string, unknown> }
	| { status: "unverified"; reason: string };
// #endregion

// #region Canonical JSON (RFC 8785), as the gateway signs
function canonical(value: unknown): string {
	if (value === null) return "null";
	if (typeof value === "boolean") return value ? "true" : "false";
	if (typeof value === "number") {
		if (!Number.isFinite(value)) throw new TypeError("non-finite number");
		return JSON.stringify(value);
	}
	if (typeof value === "string") return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map((v) => canonical(v ?? null)).join(",")}]`;
	if (typeof value === "object") {
		const record = value as Record<string, unknown>;
		const keys = Object.keys(record).filter((k) => record[k] !== undefined).sort();
		return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(record[k])}`).join(",")}}`;
	}
	throw new TypeError(`cannot hold a ${typeof value}`);
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
	const normal = text.replaceAll("-", "+").replaceAll("_", "/");
	if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normal)) return null;
	try {
		const binary = atob(normal.padEnd(Math.ceil(normal.length / 4) * 4, "="));
		return Uint8Array.from(binary, (c) => c.charCodeAt(0));
	} catch {
		return null;
	}
}

/** Whether `signature` is `keyId`'s Ed25519 signature over the canonical text of `statement`. */
async function verifies(
	statement: Record<string, unknown>,
	signature: string,
	keyId: string,
	keys: LicencePublicKey[],
): Promise<boolean> {
	const key = keys.find((k) => k.keyId === keyId);
	const raw = key ? fromBase64Url(key.publicKey) : null;
	const sig = fromBase64Url(signature);
	if (!raw || raw.length !== 32 || !sig) return false;
	try {
		const publicKey = await crypto.subtle.importKey("raw", raw, { name: "Ed25519" }, false, [
			"verify",
		]);
		return await crypto.subtle.verify(
			{ name: "Ed25519" },
			publicKey,
			sig,
			new TextEncoder().encode(canonical(statement)),
		);
	} catch {
		return false;
	}
}
// #endregion

// #region The check
/**
 * Ask the gateway whether `token` licenses `product` at `version`. Never throws, never waits past
 * `timeoutMs`: anything but a readable, verifiable verdict answers `unverified`, and a kit continues.
 */
export async function checkLicence(options: LicenceCheckOptions): Promise<LicenceCheck> {
	const doFetch = options.fetch ?? globalThis.fetch;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 3000);
	try {
		const url = new URL("/api/licences/verify", options.origin);
		const response = await doFetch(url, {
			method: "POST",
			headers: { "content-type": "application/json", accept: "application/json" },
			body: JSON.stringify({
				token: options.token,
				product: options.product,
				version: options.version,
			}),
			signal: controller.signal,
		});
		if (!response.ok) {
			await response.body?.cancel();
			return { status: "unverified", reason: `gateway answered ${response.status}` };
		}
		const body = await response.json() as Record<string, unknown>;
		const signed = body?.statement as Record<string, unknown> | undefined;
		const statement = signed?.statement as Record<string, unknown> | undefined;
		const expiresAt = typeof body?.expiresAt === "string" ? body.expiresAt : null;
		if (
			typeof body?.valid !== "boolean" || !statement || typeof statement !== "object" ||
			statement.valid !== body.valid || !expiresAt
		) {
			return { status: "unverified", reason: "unreadable verdict" };
		}
		if (
			options.keys &&
			!await verifies(
				statement,
				String(signed?.signature ?? ""),
				String(signed?.keyId ?? ""),
				options.keys,
			)
		) {
			return { status: "unverified", reason: "signature did not verify" };
		}
		return body.valid
			? { status: "valid", expiresAt, statement }
			: { status: "invalid", expiresAt, statement };
	} catch (error) {
		return {
			status: "unverified",
			reason: controller.signal.aborted
				? "gateway timed out"
				: `gateway unreachable: ${error instanceof Error ? error.message : String(error)}`,
		};
	} finally {
		clearTimeout(timer);
	}
}
// #endregion
