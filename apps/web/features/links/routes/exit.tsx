import { page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { LinkPreviewBackendService } from "@server/services/links/LinkPreviewBackendService.ts";
import ExitInterstitial from "../islands/ExitInterstitial.island.tsx";

/**
 * `/exit?url=…` — the interstitial an external link from a message routes through unless its scan
 * came back safe (`externalLinkHref`). Thin controller: read the link, ask the fat
 * {@link LinkPreviewBackendService} what is known about it, hand the answer to the island. The page
 * never redirects — leaving is always the reader's own click — so it is not an open redirect.
 *
 * Shell-free: it lives in `routes/(standalone)/`, which has no layout, so the page is one focused
 * card with no navigation around it (Decision #682).
 *
 * `noindex` because the query string is a stranger's URL; `no-referrer` so the page that names the
 * link is not announced to it; `no-store` because a signed-in reader's visit may scan it afresh.
 */

const EXIT_HEADERS: Readonly<Record<string, string>> = Object.freeze({
	"x-robots-tag": "noindex, nofollow",
	"referrer-policy": "no-referrer",
	"cache-control": "private, no-store",
});

/**
 * The no-JavaScript consent round trip's answer. The canonical `Checkbox` submits a native checkbox
 * with no `value`, so the browser sends `on`; `1` is the older form's spelling.
 */
function confirmedIn(url: URL): boolean {
	const value = url.searchParams.get("confirm");
	return value === "1" || value === "on";
}

export const handler = define.handlers({
	async GET(ctx) {
		const raw = ctx.url.searchParams.get("url") ?? "";
		const result = await LinkPreviewBackendService.exitCheck(raw, readActor(ctx), ctx.url.host);
		const check = result.ok && result.data ? result.data : null;
		ctx.state.title = "Leaving Projective";
		return page(
			{
				check,
				confirmed: confirmedIn(ctx.url),
				backHref: ctx.state.isAuthenticated ? "/home" : "/",
			},
			{ status: check ? 200 : 422, headers: EXIT_HEADERS },
		);
	},
});

export default define.page<typeof handler>(function ExitPage({ data }) {
	return (
		<ExitInterstitial check={data.check} confirmed={data.confirmed} backHref={data.backHref} />
	);
});
