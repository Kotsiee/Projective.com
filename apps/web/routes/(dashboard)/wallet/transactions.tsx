import { page } from "@projective/render";
import { asAuthenticatedContext } from "@projective/types/auth";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { resolveWalletHome } from "@features/wallet/core/wallet-ssr.ts";
import { WalletBody, walletStamp } from "@features/wallet/components/WalletBody.tsx";

/**
 * `/wallet/transactions` — the wallet's transactions page, for the wallet `?w=` names in the currency
 * `?display=` names, as the signed-in viewer; a 503 when the wallet itself cannot be read, and a 303
 * when the address must be corrected or names a wallet the viewer cannot open (ROUTING.md).
 */
export const handler = define.handlers({
	async GET(ctx) {
		const context = asAuthenticatedContext(ctx.state.userContext);
		const home = await resolveWalletHome(context, ctx.url, readActor(ctx), "transactions", {
			state: ctx.state,
			req: ctx.req,
		});
		if ("redirect" in home) {
			return new Response(null, { status: 303, headers: { location: home.redirect } });
		}
		ctx.state.title = "Transactions · Wallet · Projective";
		const requested = {
			wallet: ctx.url.searchParams.get("w"),
			currency: ctx.url.searchParams.get("currency"),
		};
		return page({ home, stamp: walletStamp(), requested }, home.ok ? undefined : { status: 503 });
	},
});

export default define.page<typeof handler>(function WalletTransactionsPage({ data }) {
	return (
		<WalletBody
			stamp={data.stamp}
			view="transactions"
			home={data.home}
			requested={data.requested}
		/>
	);
});
