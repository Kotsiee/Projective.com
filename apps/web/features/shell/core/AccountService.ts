import { type AccountSetup, AccountSetupSchema, type CurrentUser } from "@projective/types/user";
import type { WalletSwitcher } from "@projective/types/finance";
import { apiFetch } from "@web/utils/api-client.ts";
import { BACKGROUND_HEADER } from "@web/utils/offline.ts";
import { type ActingBalance, actingBalanceOf } from "./acting-balance.ts";

/**
 * AccountService — the THIN client service for the acting user's own account (the front half of the
 * thin-frontend / fat-backend contract; the back half is `@server/services/user/UserBackendService`).
 *
 * The header's account panel (`HeaderTray`) stays a dumb island: it calls {@link chrome}, one
 * GET of `/api/user/me` per revalidation that answers the {@link CurrentUser} projection and the
 * {@link AccountSetup} behind the ring together (WP13). This is pure chrome — a failed load is not an
 * access failure, so it degrades to `null` (the popover keeps the SSR-hydrated identity) rather than
 * throwing or forcing a sign-in redirect. Access is gated elsewhere (RLS + the `(dashboard)` guard).
 */
export const AccountService = {
	/**
	 * The account chrome in one request: the acting user's projection and how far their profile is set
	 * up (the completion ring + presence pip). `null` when it can't be resolved (chrome-safe). The setup
	 * is parsed against the SSOT, so a drifted payload degrades to `setup: null` — no ring — instead of
	 * painting a figure nobody measured.
	 */
	async chrome(): Promise<{ user: CurrentUser | null; setup: AccountSetup | null } | null> {
		try {
			const res = await fetch("/api/user/me", { headers: { accept: "application/json" } });
			if (!res.ok) return null;
			const body = await res.json().catch(() => null);
			if (!body || typeof body !== "object") return null;
			const { user, setup } = body as { user?: CurrentUser; setup?: unknown };
			const parsed = AccountSetupSchema.safeParse(setup ?? null);
			return { user: user ?? null, setup: parsed.success ? parsed.data : null };
		} catch {
			return null;
		}
	},

	/** The acting user's account projection, or `null` when it can't be resolved (chrome-safe). */
	async current(): Promise<CurrentUser | null> {
		return (await AccountService.chrome())?.user ?? null;
	},

	/**
	 * What the acting account can spend now, or `null` when it can't be read. The route is asked for no
	 * wallet by name, so the server answers for the account the session acts as.
	 */
	async balance(): Promise<ActingBalance | null> {
		try {
			const res = await apiFetch("/api/wallet/switcher", {
				headers: { accept: "application/json", [BACKGROUND_HEADER]: "1" },
			});
			if (!res.ok) return null;
			const body = await res.json() as { data?: { switcher?: WalletSwitcher } } | null;
			return actingBalanceOf(body?.data?.switcher);
		} catch {
			return null;
		}
	},
};
