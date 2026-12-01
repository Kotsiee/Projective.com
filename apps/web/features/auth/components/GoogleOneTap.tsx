import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import { WarnIcon } from "./icons.tsx";
import { AuthService } from "../core/AuthService.ts";
import { type GisCredentialResponse, loadGis, type OneTapConfig } from "../core/gis-js.ts";

/** The copy when the exchange answers without a message of its own (a network failure has one). */
const ONE_TAP_FAILED =
	"We couldn't sign you in with Google just now. Try again, or use another way to sign in.";

/** What {@link GoogleOneTap} is told by the island that renders it. */
export interface GoogleOneTapProps {
	/** The page handler's config (`oneTapConfigFor`); `null` or absent renders no prompt. */
	config: OneTapConfig | null | undefined;
	/** The sanitised return path a returning account lands on. */
	redirectTo: string;
	/**
	 * Whether the prompt may show now. Turning it off withdraws a prompt that is showing: the `/join`
	 * wizard switching to an enterprise account, the under-13 lock, `/login`'s SSO panel opening.
	 */
	active: boolean;
	/** Runs just before the credential is exchanged, while the browser's session is still unchanged. */
	onBeforeExchange?: () => void;
}

/**
 * GoogleOneTap — Google One Tap on `/login` and `/join` for a signed-out guest with a Google session:
 * Google's own prompt (drawn by the browser through FedCM where it supports it), so this renders
 * nothing of its own but the alert a refused exchange leaves.
 *
 * Each prompt begins with `GET /api/auth/oauth/one-tap`, whose hashed nonce Google signs into the ID
 * token while the raw nonce stays in an `HttpOnly` cookie. The token Google hands back is POSTed to
 * the same route, which verifies it through GoTrue and answers where to land: the return path for a
 * returning account, `/join?oauth=google` for a new identity. Nothing loads, and no prompt shows,
 * without a config: stub or mock auth and an unset client id degrade to nothing.
 */
export function GoogleOneTap(
	{ config, redirectTo, active, onBeforeExchange }: GoogleOneTapProps,
): JSX.Element | null {
	const error = useSignal<string | null>(null);
	const busy = useRef(false);
	// The prompt outlives renders; its callback reads the props of the latest one.
	const latest = useRef({ redirectTo, onBeforeExchange });
	latest.current = { redirectTo, onBeforeExchange };

	const clientId = config?.clientId ?? null;
	const context = config?.context ?? "signin";

	async function exchange(response: GisCredentialResponse) {
		if (busy.current || !response?.credential) return;
		busy.current = true;
		error.value = null;
		latest.current.onBeforeExchange?.();
		const result = await AuthService.oneTap({
			credential: response.credential,
			redirectTo: latest.current.redirectTo,
		});
		if (result.ok && result.redirectTo) {
			globalThis.location.assign(result.redirectTo);
			return;
		}
		busy.current = false;
		error.value = result.message ?? ONE_TAP_FAILED;
	}

	// Google Identity Services is an external DOM library: the effect is where it is started and
	// withdrawn (root CLAUDE.md §3 allows `useEffect` for exactly this).
	useEffect(() => {
		if (!clientId || !active) return;
		let withdrawn = false;
		let cancel: (() => void) | null = null;
		Promise.all([loadGis(), AuthService.oneTapNonce()])
			.then(([gis, begun]) => {
				if (withdrawn || !begun.ok || !begun.nonce) return;
				gis.initialize({
					client_id: clientId,
					nonce: begun.nonce,
					context,
					callback: (response) => void exchange(response),
					auto_select: false,
					itp_support: true,
					use_fedcm_for_prompt: true,
					ux_mode: "popup",
				});
				gis.prompt();
				cancel = () => gis.cancel();
			})
			// Blocked, offline or refused: One Tap is an accelerator, and the page's own Google button
			// and forms are still there, so a prompt that cannot begin says nothing.
			.catch(() => {});
		return () => {
			withdrawn = true;
			cancel?.();
		};
	}, [clientId, context, active]);

	if (!error.value) return null;
	return (
		<div class="auth-banner auth-banner--error" role="alert">
			<span class="auth-banner__icon">{WarnIcon()}</span>
			<span>{error.value}</span>
		</div>
	);
}
