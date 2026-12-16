import { page } from "@projective/render";
import { asAuthenticatedContext } from "@projective/types/auth";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { resolveWalletHome } from "@features/wallet/core/wallet-ssr.ts";
import { WalletBody, walletStamp } from "@features/wallet/components/WalletBody.tsx";

/**
 * `/wallet` — the wallet overview, the command centre of the wallet's four pages. Resolves the scoped wallet (`?w=`), its display currency
 * (`?display=`) and cash-flow window (`?flow=`) as the signed-in viewer; a 503 when the wallet itself
 * cannot be read, and a 303 when the address must be corrected or names a wallet the viewer cannot
 * open (ROUTING.md).
 */
export const handler = define.handlers({
	async GET(ctx) {
		const context = asAuthenticatedContext(ctx.state.userContext);
		const home = await resolveWalletHome(context, ctx.url, readActor(ctx), "overview", {
			state: ctx.state,
			req: ctx.req,
		});
		if ("redirect" in home) {
			return new Response(null, { status: 303, headers: { location: home.redirect } });
		}
		ctx.state.title = "Wallet · Projective";
		const requested = {
			wallet: ctx.url.searchParams.get("w"),
			currency: ctx.url.searchParams.get("currency"),
		};
		return page({ home, stamp: walletStamp(), requested }, home.ok ? undefined : { status: 503 });
	},
});

export default define.page<typeof handler>(function WalletPage({ data }) {
	return (
		<WalletBody
			stamp={data.stamp}
			view="overview"
			home={data.home}
			requested={data.requested}
		/>
	);
});
