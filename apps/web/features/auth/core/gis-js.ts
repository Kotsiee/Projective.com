/**
 * gis-js — the one loader for Google Identity Services in the browser (Google One Tap, and the
 * Google button an account that only signs in with Google confirms an erasure with, Decision #743).
 *
 * Loaded on demand by the `/login` and `/join` islands when the page handed them a One Tap config,
 * and by Settings' erasure dialog when it asks for a Google sign-in; never in every page's `<head>`, and always from `accounts.google.com/gsi/client` (Google does not
 * support self-hosting it). The CSP (`utils/csp.ts`) allows exactly the `/gsi/` paths Google lists
 * for its script, frames, styles and FedCM config fetch. Only the calls Projective makes are typed
 * here. Client-only: nothing in this module touches the server environment.
 */

// #region Types
/** What a page hands its island to show the prompt: `null` renders none. */
export interface OneTapConfig {
	/** The public Google web client id (`GOOGLE_ONE_TAP_CLIENT_ID`). */
	clientId: string;
	/** The prompt's wording: "Sign in with Google" on `/login`, "Sign up with Google" on `/join`. */
	context: "signin" | "signup";
}

/** The answer One Tap's `callback` receives. */
export interface GisCredentialResponse {
	/** The Google-signed ID token (a JWT). */
	credential: string;
	/** How the person chose the account (`auto`, `user`, `fedcm`, …); informational only. */
	select_by?: string;
}

/** `google.accounts.id.initialize` options, by Google's own (snake_case) names. */
export interface GisIdConfiguration {
	client_id: string;
	callback: (response: GisCredentialResponse) => void;
	/** The hashed nonce Google signs into the token's `nonce` claim. */
	nonce?: string;
	context?: "signin" | "signup" | "use";
	auto_select?: boolean;
	cancel_on_tap_outside?: boolean;
	itp_support?: boolean;
	use_fedcm_for_prompt?: boolean;
	ux_mode?: "popup" | "redirect";
}

/** `google.accounts.id.renderButton` options, by Google's own names: the ones Projective sets. */
export interface GisButtonConfiguration {
	type?: "standard" | "icon";
	theme?: "outline" | "filled_blue" | "filled_black";
	size?: "large" | "medium" | "small";
	text?: "signin_with" | "signup_with" | "continue_with" | "signin";
	shape?: "rectangular" | "pill" | "circle" | "square";
	logo_alignment?: "left" | "center";
	/** The button's width in pixels (Google caps it at 400). */
	width?: number;
}

/** The subset of `google.accounts.id` Projective uses. */
export interface GisIdApi {
	initialize(config: GisIdConfiguration): void;
	prompt(): void;
	cancel(): void;
	/** Draw Google's own sign-in button (its frame) into `parent`; a press opens Google's chooser. */
	renderButton(parent: HTMLElement, options: GisButtonConfiguration): void;
}

declare global {
	var google: { accounts?: { id?: GisIdApi } } | undefined;
}
// #endregion

// #region Loader
const GIS_JS_URL = "https://accounts.google.com/gsi/client";
let loading: Promise<GisIdApi> | null = null;

function gisApi(): GisIdApi | undefined {
	return globalThis.google?.accounts?.id;
}

/** Inject the GIS client once; resolve with `google.accounts.id`. Rejects offline or when blocked. */
export function loadGis(): Promise<GisIdApi> {
	const ready = gisApi();
	if (ready) return Promise.resolve(ready);
	if (loading) return loading;
	loading = new Promise<GisIdApi>((resolve, reject) => {
		const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_JS_URL}"]`);
		const script = existing ?? document.createElement("script");
		const done = () => {
			const api = gisApi();
			if (api) resolve(api);
			else reject(new Error("Google Identity Services did not load"));
		};
		script.addEventListener("load", done, { once: true });
		script.addEventListener(
			"error",
			() => reject(new Error("Google Identity Services could not be loaded")),
			{ once: true },
		);
		if (!existing) {
			script.src = GIS_JS_URL;
			script.async = true;
			document.head.appendChild(script);
		}
	}).catch((error) => {
		loading = null;
		throw error;
	});
	return loading;
}
// #endregion
