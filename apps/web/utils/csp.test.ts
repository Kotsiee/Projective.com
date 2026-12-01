import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { EMBED_FRAME_ORIGINS } from "@projective/types/files";
import { contentSecurityPolicy, cspHeaderFor, frameOptionsFor, originOf } from "./csp.ts";

function directive(policy: string, name: string): string[] {
	const found = policy.split("; ").find((d) => d.startsWith(`${name} `));
	return found ? found.slice(name.length + 1).split(" ") : [];
}

Deno.test("csp: Stripe.js, the Payment Element frames and the Stripe API are allowed", () => {
	const policy = contentSecurityPolicy({ dev: false, supabaseOrigin: null });
	assert(directive(policy, "script-src").includes("https://js.stripe.com"));
	assert(directive(policy, "frame-src").includes("https://js.stripe.com"));
	assert(directive(policy, "frame-src").includes("https://hooks.stripe.com"));
	assert(directive(policy, "connect-src").includes("https://api.stripe.com"));
});

Deno.test("csp: Turnstile's script and challenge frame are allowed, and nothing else of Cloudflare's", () => {
	const policy = contentSecurityPolicy({ dev: false, supabaseOrigin: null });
	const turnstile = "https://challenges.cloudflare.com";
	assert(directive(policy, "script-src").includes(turnstile));
	assert(directive(policy, "frame-src").includes(turnstile));
	assert(!directive(policy, "connect-src").includes(turnstile));
	assert(!policy.includes("*.cloudflare.com"));
});

Deno.test("csp: Google Identity Services reaches only its /gsi/ paths, never the rest of accounts.google.com", () => {
	const policy = contentSecurityPolicy({ dev: false, supabaseOrigin: null });
	assertEquals(
		directive(policy, "script-src").filter((s) => s.includes("google.com")),
		["https://accounts.google.com/gsi/client"],
	);
	assertEquals(
		directive(policy, "style-src").filter((s) => s.includes("google.com")),
		["https://accounts.google.com/gsi/style"],
	);
	for (const name of ["frame-src", "connect-src"]) {
		const google = directive(policy, name).filter((s) => s.includes("accounts.google.com"));
		assertEquals(google, ["https://accounts.google.com/gsi/"], name);
	}
	assert(!policy.includes("https://accounts.google.com "));
	assert(!policy.includes("https://accounts.google.com;"));
	assert(!policy.includes("*.google.com"));
});

Deno.test("csp: frames load from exactly the allowlisted embed providers, in every profile", () => {
	for (const profile of ["app", "inspector", "framed"] as const) {
		const frames = directive(cspHeaderFor(profile), "frame-src");
		for (const origin of EMBED_FRAME_ORIGINS) {
			assert(frames.includes(origin), `${profile} ${origin}`);
		}
		assert(!frames.includes("https:"), profile);
		assert(!frames.includes("*"), profile);
		assertEquals(new Set(frames).size, frames.length, profile);
	}
	assertEquals(
		directive(contentSecurityPolicy({ dev: false, supabaseOrigin: null }), "frame-src"),
		[
			"'self'",
			"https://js.stripe.com",
			"https://*.js.stripe.com",
			"https://hooks.stripe.com",
			"https://challenges.cloudflare.com",
			"https://accounts.google.com/gsi/",
			"https://www.youtube-nocookie.com",
			"https://drive.google.com",
			"https://docs.google.com",
			"https://player.vimeo.com",
			"https://www.loom.com",
			"https://www.figma.com",
		],
	);
});

Deno.test("csp: the inspector profile carries no Stripe, Turnstile or Google sign-in, and frames only the preview ladder (F26)", () => {
	const policy = cspHeaderFor("inspector");
	for (const host of ["stripe.com", "challenges.cloudflare.com", "accounts.google.com"]) {
		assert(!policy.includes(host), host);
	}
	assertEquals(directive(policy, "frame-src"), [...EMBED_FRAME_ORIGINS]);
	assert(directive(policy, "script-src").includes("'wasm-unsafe-eval'"));
	assert(directive(policy, "connect-src").includes("blob:"));
	// The platform policy keeps every origin the inspector dropped.
	assertStringIncludes(cspHeaderFor("app"), "https://js.stripe.com");
});

Deno.test("csp: nothing can frame the app, and plugins are off", () => {
	const policy = contentSecurityPolicy({ dev: false, supabaseOrigin: null });
	assertEquals(directive(policy, "frame-ancestors"), ["'none'"]);
	assertEquals(directive(policy, "object-src"), ["'none'"]);
});

Deno.test("csp: the Supabase origin reaches connect/img/media, and only the origin", () => {
	const origin = originOf("http://127.0.0.1:54321/storage/v1/object/x");
	assertEquals(origin, "http://127.0.0.1:54321");
	const policy = contentSecurityPolicy({ dev: true, supabaseOrigin: origin });
	for (const name of ["connect-src", "img-src", "media-src"]) {
		assert(directive(policy, name).includes("http://127.0.0.1:54321"), name);
	}
});

Deno.test("csp: development allows the HMR socket; production upgrades insecure requests instead", () => {
	const dev = contentSecurityPolicy({ dev: true, supabaseOrigin: null });
	const prod = contentSecurityPolicy({ dev: false, supabaseOrigin: null });
	assert(directive(dev, "connect-src").includes("ws:"));
	assert(!directive(prod, "connect-src").includes("ws:"));
	assertStringIncludes(prod, "upgrade-insecure-requests");
	assert(!dev.includes("upgrade-insecure-requests"));
});

Deno.test("csp: a non-http supabase value is ignored rather than widening the policy", () => {
	assertEquals(originOf("javascript:alert(1)"), null);
	assertEquals(originOf("not a url"), null);
});

Deno.test("csp: the platform policy allows neither wasm compilation nor blob: fetches", () => {
	const policy = contentSecurityPolicy({ dev: false, supabaseOrigin: null });
	assert(!directive(policy, "script-src").includes("'wasm-unsafe-eval'"));
	assert(!directive(policy, "connect-src").includes("blob:"));
	assertEquals(contentSecurityPolicy({ dev: false, supabaseOrigin: null, relax: {} }), policy);
});

Deno.test("csp: each relaxation adds exactly its own source and never JS eval", () => {
	const base = { dev: false, supabaseOrigin: null };
	const wasm = contentSecurityPolicy({ ...base, relax: { wasm: true } });
	assert(directive(wasm, "script-src").includes("'wasm-unsafe-eval'"));
	assert(!directive(wasm, "script-src").includes("'unsafe-eval'"));
	assert(!directive(wasm, "connect-src").includes("blob:"));
	const blob = contentSecurityPolicy({ ...base, relax: { blobConnect: true } });
	assert(directive(blob, "connect-src").includes("blob:"));
	assert(!directive(blob, "script-src").includes("'wasm-unsafe-eval'"));
});

Deno.test("csp: the inspector profile is its own viewer base, and differs from the app only in scripts, styles, connects and frames", () => {
	const app = cspHeaderFor("app");
	const inspector = cspHeaderFor("inspector");
	assertEquals(cspHeaderFor("inspector"), inspector);
	assert(!directive(app, "script-src").includes("'wasm-unsafe-eval'"));
	assert(!directive(app, "connect-src").includes("blob:"));
	assertEquals(directive(inspector, "script-src"), [
		"'self'",
		"'unsafe-inline'",
		"'wasm-unsafe-eval'",
	]);
	assertEquals(directive(inspector, "connect-src"), [
		"'self'",
		"blob:",
		...directive(app, "connect-src").slice(1).filter((s) =>
			!s.includes("stripe.com") && !s.includes("accounts.google.com")
		),
	]);
	assertEquals(directive(inspector, "style-src"), ["'self'", "'unsafe-inline'"]);
	const rest = (policy: string) =>
		policy.split("; ").filter((d) => !/^(script|style|connect|frame)-src /.test(d));
	assertEquals(rest(inspector), rest(app));
	assertEquals(directive(inspector, "frame-ancestors"), ["'none'"]);
	assertEquals(directive(inspector, "object-src"), ["'none'"]);
	assert(!directive(inspector, "script-src").includes("'unsafe-eval'"));
});

Deno.test("csp: the framed profile differs from the platform policy only in frame-ancestors 'self'", () => {
	const app = cspHeaderFor("app");
	const framed = cspHeaderFor("framed");
	assertEquals(directive(framed, "frame-ancestors"), ["'self'"]);
	const rest = (policy: string) =>
		policy.split("; ").filter((d) => !d.startsWith("frame-ancestors "));
	assertEquals(rest(framed), rest(app));
});

Deno.test("csp: only the exact framed policy earns x-frame-options SAMEORIGIN", () => {
	assertEquals(frameOptionsFor(cspHeaderFor("framed")), "SAMEORIGIN");
	assertEquals(frameOptionsFor(cspHeaderFor("app")), "DENY");
	assertEquals(frameOptionsFor(cspHeaderFor("inspector")), "DENY");
	assertEquals(frameOptionsFor(null), "DENY");
	assertEquals(frameOptionsFor("frame-ancestors 'self'"), "DENY");
});
