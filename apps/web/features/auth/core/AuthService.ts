import { purgeThumbs } from "@features/files/core/thumbs/thumb-cache.ts";
import { releasePushOnSignOut } from "@features/settings/core/push-device.ts";
import { getAuth, postAuth } from "./api.ts";
import { clearQueryCache } from "@web/utils/query-cache.ts";
import type { AuthResult } from "../types/mod.ts";

/**
 * AuthService — the THIN, client-side auth service (the front half of the thin-frontend /
 * fat-backend contract; the back half is `@server/services/auth/AuthBackendService.ts`).
 *
 * Islands stay dumb: they gather inputs and manage local UI state, then call one of these named
 * methods, which make the structured HTTP request to the matching `/api/auth/*` route and hand back
 * the {@link AuthResult}. No business logic, no DB, no `fetch` sprinkled through the components — one
 * place that knows the endpoint map. See `SYSTEM_ARCHITECTURE.md` §Backend Services.
 */
export const AuthService = {
	/** Create an individual or enterprise account. */
	join(payload: unknown): Promise<AuthResult> {
		return postAuth("/api/auth/join", payload);
	},

	/** Email + password sign-in. */
	login(payload: unknown): Promise<AuthResult> {
		return postAuth("/api/auth/login", payload);
	},

	/** Confirm an email with the 6-digit code. */
	verify(payload: { code: string; email?: string; redirectTo: string }): Promise<AuthResult> {
		return postAuth("/api/auth/verify", payload);
	},

	/** Poll the `/verify` confirmation state for the account this browser's pending cookie names. */
	verificationStatus(query: { redirectTo?: string }): Promise<AuthResult> {
		const qs = new URLSearchParams();
		if (query.redirectTo) qs.set("redirectTo", query.redirectTo);
		return getAuth(`/api/auth/verification-status?${qs.toString()}`);
	},

	/** Begin password recovery (emails a reset code). */
	forgotPassword(
		payload: { email: string; redirectTo: string; captchaToken?: string },
	): Promise<AuthResult> {
		return postAuth("/api/auth/forgot-password", payload);
	},

	/** Complete password recovery with the code + new password. */
	resetPassword(payload: unknown): Promise<AuthResult> {
		return postAuth("/api/auth/reset", payload);
	},

	/** Re-send the email verification code. */
	resend(payload: { email?: string; captchaToken?: string }): Promise<AuthResult> {
		return postAuth("/api/auth/resend", payload);
	},

	/** Enterprise SSO domain discovery. */
	sso(payload: { domain: string; redirectTo: string }): Promise<AuthResult> {
		return postAuth("/api/auth/sso", payload);
	},

	/**
	 * Begin a Google One Tap prompt: the hashed nonce to hand Google Identity Services. The raw nonce
	 * stays in an `HttpOnly` cookie the exchange reads back.
	 */
	oneTapNonce(): Promise<AuthResult> {
		return getAuth("/api/auth/oauth/one-tap");
	},

	/** Exchange a One Tap ID token for a session; `redirectTo` says where it lands. */
	oneTap(payload: { credential: string; redirectTo: string }): Promise<AuthResult> {
		return postAuth("/api/auth/oauth/one-tap", payload);
	},

	/**
	 * End the session. Delegates to `POST /api/auth/logout`, which revokes the session server-side
	 * (best-effort) and clears the HttpOnly `sb-*` cookies. Resolves even on a network hiccup (a soft
	 * `ok: false`), so the caller can proceed with its route-aware redirect regardless — the cookies are
	 * cleared server-side, so the local session is gone either way. Thumbnails of the viewer's files go
	 * first: they are copies of private content on this device. So does this browser's push
	 * subscription, while the session can still revoke its device: a shared browser must not keep
	 * showing the last person's notifications (COMMS NT4). The tab's client cache and shell snapshot are
	 * emptied too, so the next person at this tab paints nothing the last one could see.
	 */
	async logout(): Promise<AuthResult> {
		clearQueryCache();
		await purgeThumbs();
		await releasePushOnSignOut();
		return await postAuth("/api/auth/logout", {});
	},
};
