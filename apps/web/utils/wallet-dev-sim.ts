import {
	WALLET_PROCESSOR_SIM_COOKIE,
	WALLET_VERIFICATION_SIM_COOKIE,
	type WalletDevSim,
	walletDevSimFrom,
} from "@projective/types/finance";
import { readCookies } from "@web/utils/auth-cookies.ts";
import { isDevelopmentEnv } from "@web/utils/app-env.ts";

/**
 * The Dev Context Switcher's wallet simulation on a request (FBP UI3, FCA R13): `walletVerification`
 * (`pj.dev.wallet-verification`) and `walletProcessor` (`pj.dev.wallet-processor`), which the wallet
 * read applies to the viewer and to the processor locks. Honoured only when `DENO_ENV` is
 * `development` (never when unset), as `routes/api/checkout/create.ts` reads `checkoutPayment`;
 * `undefined` everywhere else, and when both axes are `auto`. It changes what the wallet draws, never
 * what the database or the processor accept. Server-only.
 */
export function walletDevSimOf(req: Request | undefined): WalletDevSim | undefined {
	if (!req || !isDevelopmentEnv()) return undefined;
	const cookies = readCookies(req);
	return walletDevSimFrom(
		cookies[WALLET_VERIFICATION_SIM_COOKIE],
		cookies[WALLET_PROCESSOR_SIM_COOKIE],
	);
}
