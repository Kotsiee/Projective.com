/**
 * Revoking an erased person's grants at their provider (PRD-C38, Decision #741): a sealed row
 * opens under its connection id, its refresh token goes first, and the provider's answer decides
 * whether the sweep settles the row or tries it again. The plaintext never leaves the call.
 */
import { assertEquals } from "@std/assert";
import type { ErasedGrant } from "@projective/types/org";
import { revokeErasedGrant } from "./erased-grants.ts";
import { seal } from "./token-vault.ts";
import { test } from "@projective/testing";
import process from "node:process";

const CONNECTION = "c0a8012e-0000-4000-8000-0000000000c3";
const TOKENS = { access_token: "ya29.erased-access", refresh_token: "1//erased-refresh" };

const GOOGLE = {
	authorize_url: "https://accounts.google.com/o/oauth2/v2/auth",
	token_url: "https://oauth2.googleapis.com/token",
	revoke_url: "https://oauth2.googleapis.com/revoke",
	pkce: true,
	identity_url: "https://openidconnect.googleapis.com/v1/userinfo",
	identity_id_field: "sub",
	identity_label_fields: ["email"],
};
const OUTLOOK = {
	authorize_url: "https://login.microsoftonline.com/{tenant}/oauth2/v2.0/authorize",
	token_url: "https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token",
	pkce: true,
	identity_url: "https://graph.microsoft.com/v1.0/me",
	identity_id_field: "id",
	identity_label_fields: ["mail", "userPrincipalName"],
};
const ZOOM = {
	authorize_url: "https://zoom.us/oauth/authorize",
	token_url: "https://zoom.us/oauth/token",
	revoke_url: "https://zoom.us/oauth/revoke",
	pkce: true,
	token_auth: "basic",
	identity_url: "https://api.zoom.us/v2/users/me",
	identity_id_field: "id",
	identity_label_fields: ["email"],
};

const ENV: Record<string, string | undefined> = {
	USE_MOCKS: undefined,
	VITE_USE_MOCKS: undefined,
	INTEGRATIONS_BACKEND_LIVE: "true",
	SUPABASE_URL: "http://postgrest.fake",
	SUPABASE_ANON_KEY: "XXXX-XXXX",
	ENCRYPTION_KEY: "ab".repeat(32),
	APP_URL: "https://app.example.test",
	GOOGLE_INTEGRATION_CLIENT_ID: "google-client",
	GOOGLE_INTEGRATION_CLIENT_SECRET: "google-secret",
	MICROSOFT_INTEGRATION_CLIENT_ID: "ms-client",
	MICROSOFT_INTEGRATION_CLIENT_SECRET: "ms-secret",
	ZOOM_CLIENT_ID: "zoom-client",
	ZOOM_CLIENT_SECRET: "zoom-secret",
};

type Sent = { url: URL; authorization: string | null };

/**
 * Run `body` with the vault open and a fake provider answering `status` (or throwing, for `"down"`);
 * every request it received comes back in the list. `env` overrides the environment for the body only.
 */
async function world(
	answer: number | "down" | ((sent: Sent) => number),
	body: (sent: Sent[]) => Promise<void>,
	env: typeof ENV = {},
) {
	const sent: Sent[] = [];
	const merged = { ...ENV, ...env };
	const saved = Object.keys(merged).map((name) => [name, process.env[name]] as const);
	const apply = (name: string, value: string | undefined) =>
		value === undefined ? delete process.env[name] : (process.env[name] = value);
	for (const [name, value] of Object.entries(merged)) apply(name, value);
	const realFetch = globalThis.fetch;
	globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
		const request = new Request(input, init);
		const call = { url: new URL(request.url), authorization: request.headers.get("authorization") };
		sent.push(call);
		if (answer === "down") return Promise.reject(new TypeError("network down"));
		const status = typeof answer === "function" ? answer(call) : answer;
		return Promise.resolve(new Response(null, { status }));
	};
	try {
		await body(sent);
	} finally {
		globalThis.fetch = realFetch;
		for (const [name, value] of saved) apply(name, value);
	}
}

/** A claimed grant whose tokens were sealed under the test key and {@link CONNECTION}. */
async function claimed(
	providerSlug = "google",
	authConfig: unknown = GOOGLE,
	tokens: { access_token: string; refresh_token?: string } = TOKENS,
): Promise<ErasedGrant> {
	let sealed!: Awaited<ReturnType<typeof seal>>;
	await world(200, async () => {
		sealed = await seal(CONNECTION, tokens);
	});
	return {
		connection_id: CONNECTION,
		provider_slug: providerSlug,
		auth_config: authConfig,
		key_id: sealed.key_id,
		encryption_alg: "aes-256-gcm",
		wrapped_dek: sealed.wrapped_dek,
		wrapped_dek_nonce: sealed.wrapped_dek_nonce,
		access_token_cipher: sealed.access_token_cipher,
		nonce: sealed.nonce,
		refresh_token_cipher: sealed.refresh_token_cipher,
		refresh_token_nonce: sealed.refresh_token_nonce,
		attempts: 1,
	};
}

const tokenOf = (sent: Sent) => sent.url.searchParams.get("token");

test("erased grant: the refresh token is sent first and an accepted one is revoked", async () => {
	const grant = await claimed();
	await world(200, async (sent) => {
		assertEquals(await revokeErasedGrant(grant), "revoked");
		assertEquals(sent.length, 1);
		assertEquals(sent[0].url.origin + sent[0].url.pathname, GOOGLE.revoke_url);
		assertEquals(tokenOf(sent[0]), TOKENS.refresh_token);
	});
});

test("erased grant: a refused refresh token falls through to the access token", async () => {
	const grant = await claimed();
	await world((s) => tokenOf(s) === TOKENS.refresh_token ? 400 : 200, async (sent) => {
		assertEquals(await revokeErasedGrant(grant), "revoked");
		assertEquals(sent.map(tokenOf), [TOKENS.refresh_token, TOKENS.access_token]);
	});
});

test("erased grant: a provider that knows neither token closes the row", async () => {
	const grant = await claimed();
	await world(400, async (sent) => {
		assertEquals(await revokeErasedGrant(grant), "closed");
		assertEquals(sent.length, 2);
	});
});

test("erased grant: a provider error or no network leaves the row for the next run", async () => {
	const grant = await claimed();
	await world(503, async () => {
		assertEquals(await revokeErasedGrant(grant), "retry");
	});
	await world("down", async () => {
		assertEquals(await revokeErasedGrant(grant), "retry");
	});
});

test("erased grant: a sealed access token alone is still revoked", async () => {
	const grant = await claimed("google", GOOGLE, { access_token: TOKENS.access_token });
	await world(200, async (sent) => {
		assertEquals(await revokeErasedGrant(grant), "revoked");
		assertEquals(sent.map(tokenOf), [TOKENS.access_token]);
	});
});

test("erased grant: Zoom is asked with its client's basic credentials", async () => {
	const grant = await claimed("zoom", ZOOM);
	await world(200, async (sent) => {
		assertEquals(await revokeErasedGrant(grant), "revoked");
		assertEquals(sent[0].url.origin + sent[0].url.pathname, ZOOM.revoke_url);
		assertEquals(sent[0].authorization, `Basic ${btoa("zoom-client:zoom-secret")}`);
	});
});

test("erased grant: a provider with no revoke endpoint closes the row without a call", async () => {
	const grant = await claimed("outlook", OUTLOOK);
	await world(200, async (sent) => {
		assertEquals(await revokeErasedGrant(grant), "closed");
		assertEquals(sent, []);
	});
});

test("erased grant: a catalogue row with no OAuth config closes the row without a call", async () => {
	const grant = await claimed("google", null);
	await world(200, async (sent) => {
		assertEquals(await revokeErasedGrant(grant), "closed");
		assertEquals(sent, []);
	});
});

test("erased grant: no client for the provider in this environment waits for one that has it", async () => {
	const grant = await claimed();
	await world(200, async (sent) => {
		assertEquals(await revokeErasedGrant(grant), "retry");
		assertEquals(sent, []);
	}, { GOOGLE_INTEGRATION_CLIENT_SECRET: "XXXX-XXXX" });
});

test("erased grant: a closed vault (gate off or no key) waits without opening anything", async () => {
	const grant = await claimed();
	await world(200, async (sent) => {
		assertEquals(await revokeErasedGrant(grant), "retry");
		assertEquals(sent, []);
	}, { INTEGRATIONS_BACKEND_LIVE: "false" });
	await world(200, async (sent) => {
		assertEquals(await revokeErasedGrant(grant), "retry");
		assertEquals(sent, []);
	}, { ENCRYPTION_KEY: undefined });
});

test("erased grant: a seal that will not open (another key, another connection) is closed, never sent", async () => {
	const grant = await claimed();
	await world(200, async (sent) => {
		assertEquals(await revokeErasedGrant(grant), "closed");
		assertEquals(sent, []);
	}, { ENCRYPTION_KEY: "cd".repeat(32) });
	await world(200, async (sent) => {
		const moved = { ...grant, connection_id: "c0a8012e-0000-4000-8000-0000000000c4" };
		assertEquals(await revokeErasedGrant(moved), "closed");
		assertEquals(sent, []);
	});
});
