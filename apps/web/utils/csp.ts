/**
 * csp — the platform's Content-Security-Policy, as a pure builder (root CLAUDE.md §6;
 * SYSTEM_ARCHITECTURE §Runtime & API Security).
 *
 * The third-party origins are exactly the ones a page genuinely talks to:
 *
 * - **Stripe** (Decision #125/#126): Stripe.js is loaded from `js.stripe.com` (versioned `dahlia`
 *   build, `features/payments/core/stripe-js.ts`), talks to `api.stripe.com`, and renders the Payment
 *   Element and 3-D Secure challenges in frames from `js.stripe.com` / `*.js.stripe.com` /
 *   `hooks.stripe.com` — the directives Stripe's integration security guide lists for Stripe.js.
 * - **Supabase** (the storage bucket a signed upload PUTs to, and the origin stored images and media
 *   are served from) — whatever `SUPABASE_PUBLIC_URL` points at, which is `http://127.0.0.1` locally.
 * - **YouTube (no-cookie)** for an article's video embed, loaded only after the reader presses play.
 * - **Provider frames** (Decision #401): the file preview's second rung draws a connected Google
 *   Drive file or a link to Google Docs, YouTube, Vimeo, Loom or Figma in that provider's own
 *   viewer. `EMBED_FRAME_ORIGINS` (`@projective/types/files`) is both the resolver's allowlist and
 *   these `frame-src` entries, so a frame the policy would refuse is never built.
 * - **Cloudflare Turnstile** (Decision #447): the auth forms' bot check loads its script from, and
 *   renders its challenge frame on, `challenges.cloudflare.com` — the two directives Cloudflare lists.
 * - **Google Identity Services** (Google One Tap on `/login` and `/join`): exactly the
 *   `accounts.google.com/gsi/` paths Google lists — the client script, the prompt's frames, its
 *   stylesheet, and the FedCM config and assertion fetches. Path-scoped, so nothing else of
 *   `accounts.google.com` (its sign-in pages included) can be scripted, framed or fetched.
 *
 * `'unsafe-inline'` stays on `script-src` and `style-src`: the page layer writes its boot script
 * and the theme's pre-paint script without nonces, and the design system sets custom properties
 * through `style` attributes. Moving to a nonce-based policy is a separate change (flagged in
 * Decision #126). Images accept any `https:` origin because profile photos and listing covers come
 * from arbitrary hosts.
 *
 * Three profiles exist: `app`, the platform policy every response gets by default; `inspector`
 * (Decision #161(D)), sent by the `/inspect/*` and `/files/*` pages, which has its own `viewer` base
 * (Decision #563): no Stripe, no Turnstile and no Google Identity Services anywhere, and
 * `frame-src` holding only the preview
 * ladder's provider origins, plus `'wasm-unsafe-eval'` (pdf.js decoders, Draco/Basis/meshopt) and
 * `blob:` in `connect-src` (GLB embedded textures); and
 * `framed` (Decision #217 (j)), the same policy with `frame-ancestors 'self'` — sent only by the
 * catalogue's buyer simulation (`/catalogue/[id]/simulate`), which the item workspace's Preview tab
 * frames. The middleware pairs that one profile, and no other, with `x-frame-options: SAMEORIGIN`.
 */

import { EMBED_FRAME_ORIGINS } from "@projective/types/files";
import { isProductionEnv } from "@web/utils/app-env.ts";
import { supabasePublicUrlEnv } from "@projective/backend/core/env.ts";

/** Page-scoped loosenings of the platform policy; each is off unless a profile asks for it. */
export interface CspRelaxations {
	/** Adds `'wasm-unsafe-eval'` to `script-src`: WebAssembly compilation only, never JS `eval`. */
	wasm?: boolean;
	/** Adds `blob:` to `connect-src`, so a page may `fetch` the blob URLs it minted itself. */
	blobConnect?: boolean;
	/** `frame-ancestors 'self'` instead of `'none'`: this origin's own pages may frame the page. */
	frameSelf?: boolean;
}

/** What the policy depends on. */
export interface CspOptions {
	/** Development relaxes nothing that matters, but lets Vite's HMR socket connect and skips the upgrade. */
	dev: boolean;
	/** The public Supabase origin (`https://xyz.supabase.co`, or `http://127.0.0.1:54321` locally). */
	supabaseOrigin: string | null;
	/** Page-scoped loosenings; omitted for the platform policy. */
	relax?: CspRelaxations;
	/**
	 * `viewer`: a file viewer's own base, with no payment or bot-check origin and frames from the
	 * preview ladder's providers only. Omitted for the platform policy.
	 */
	base?: "viewer";
}

/**
 * A named policy: `app` for every page, `inspector` for the shell-free file inspector, `framed` for
 * the one page this origin frames (the catalogue's buyer simulation).
 */
export type CspProfile = "app" | "inspector" | "framed";

/** The origin of a URL, or `null` when it is not an http(s) URL. */
export function originOf(url: string | null | undefined): string | null {
	if (!url) return null;
	try {
		const u = new URL(url);
		return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
	} catch {
		return null;
	}
}

const STRIPE_SCRIPT = ["https://js.stripe.com", "https://*.js.stripe.com"];
const STRIPE_FRAME = [
	"https://js.stripe.com",
	"https://*.js.stripe.com",
	"https://hooks.stripe.com",
];
const STRIPE_CONNECT = ["https://api.stripe.com"];
const TURNSTILE = ["https://challenges.cloudflare.com"];
const GIS_SCRIPT = ["https://accounts.google.com/gsi/client"];
const GIS_STYLE = ["https://accounts.google.com/gsi/style"];
const GIS_FRAME_CONNECT = ["https://accounts.google.com/gsi/"];

/** Build the `Content-Security-Policy` header value. */
export function contentSecurityPolicy(options: CspOptions): string {
	const supabase = options.supabaseOrigin ? [options.supabaseOrigin] : [];
	const wasm = options.relax?.wasm === true ? ["'wasm-unsafe-eval'"] : [];
	const blobConnect = options.relax?.blobConnect === true ? ["blob:"] : [];
	const viewer = options.base === "viewer";
	const directives: [string, string[]][] = [
		["default-src", ["'self'"]],
		[
			"script-src",
			[
				"'self'",
				"'unsafe-inline'",
				...wasm,
				...(viewer ? [] : [...STRIPE_SCRIPT, ...TURNSTILE, ...GIS_SCRIPT]),
			],
		],
		["style-src", ["'self'", "'unsafe-inline'", ...(viewer ? [] : GIS_STYLE)]],
		["img-src", ["'self'", "data:", "blob:", "https:", ...supabase]],
		["font-src", ["'self'", "data:"]],
		["media-src", ["'self'", "data:", "blob:", "https:", ...supabase]],
		[
			"connect-src",
			[
				"'self'",
				...blobConnect,
				...(viewer ? [] : [...STRIPE_CONNECT, ...GIS_FRAME_CONNECT]),
				...supabase,
				...(options.dev ? ["ws:", "wss:"] : []),
			],
		],
		[
			"frame-src",
			viewer ? [...EMBED_FRAME_ORIGINS] : [
				"'self'",
				...STRIPE_FRAME,
				...TURNSTILE,
				...GIS_FRAME_CONNECT,
				"https://www.youtube-nocookie.com",
				...EMBED_FRAME_ORIGINS,
			],
		],
		["worker-src", ["'self'", "blob:"]],
		["object-src", ["'none'"]],
		["base-uri", ["'self'"]],
		["form-action", ["'self'"]],
		["frame-ancestors", [options.relax?.frameSelf === true ? "'self'" : "'none'"]],
	];
	const policy = directives.map(([name, values]) => `${name} ${[...new Set(values)].join(" ")}`);
	if (!options.dev) policy.push("upgrade-insecure-requests");
	return policy.join("; ");
}

const PROFILE_RELAXATIONS: Readonly<Record<CspProfile, CspRelaxations>> = {
	app: {},
	inspector: { wasm: true, blobConnect: true },
	framed: { frameSelf: true },
};

/**
 * The `x-frame-options` a response is sent with, given the policy it carries. `SAMEORIGIN` only for a
 * response whose policy is EXACTLY the `framed` profile's — the two headers must agree, and a route
 * cannot earn the looser one by writing a header of its own — and `DENY` for everything else.
 */
export function frameOptionsFor(policy: string | null): "DENY" | "SAMEORIGIN" {
	return policy !== null && policy === cspHeaderFor("framed") ? "SAMEORIGIN" : "DENY";
}

const cachedHeaders = new Map<CspProfile, string>();

/**
 * The Supabase origin the policy admits: the origin a browser reaches (`SUPABASE_PUBLIC_URL`, else
 * `SUPABASE_URL`), the same one every public storage URL is built on. `null` when neither is set.
 */
export function cspSupabaseOrigin(): string | null {
	return originOf(supabasePublicUrlEnv());
}

/**
 * The `Content-Security-Policy` header for a profile, built once per process on first use (it
 * depends only on the environment). Lazily, not at module load: under the dev server this module
 * can be imported before `server.ts` has loaded `.env`, and a policy built then silently omitted
 * the Supabase origin.
 */
export function cspHeaderFor(profile: CspProfile): string {
	const cached = cachedHeaders.get(profile);
	if (cached !== undefined) return cached;
	const header = contentSecurityPolicy({
		dev: !isProductionEnv(),
		supabaseOrigin: cspSupabaseOrigin(),
		relax: PROFILE_RELAXATIONS[profile],
		base: profile === "inspector" ? "viewer" : undefined,
	});
	cachedHeaders.set(profile, header);
	return header;
}
