import { define } from "@web/utils/state.ts";
import { InviteMailLinkService } from "@server/services/comms/InviteMailLinkService.ts";

/**
 * `/api/comms/invite-mail` — the URL an invitation email's `List-Unsubscribe` header names (PJ-17,
 * Decision #753; RFC 8058), beside the account's `/api/comms/unsubscribe`.
 *
 * - `GET` writes nothing: a mail scanner may fetch the header's URL, and an older client opens it in a
 *   browser. It `303`s to `/mail/stop`, where the reader presses the button themselves.
 * - `POST` (the mail client's one-click, `List-Unsubscribe=One-Click`, or any form post) spends the
 *   signed link in `?token=` as a stop at once and answers plain text. It comes from the mail
 *   provider's servers, cross-site and with no `Origin`, so the `/api` origin guard stands aside for
 *   this path (`utils/csrf.ts`, a form body or none): the signed token is the credential.
 *
 * The fat {@link InviteMailLinkService} does the write; the mail's wrong-recipient report has a page of
 * its own and no one-click.
 */
const HEADERS = {
	"cache-control": "no-store",
	"referrer-policy": "no-referrer",
	"x-robots-tag": "noindex, nofollow",
};

export const handler = define.handlers({
	GET(ctx) {
		const token = ctx.url.searchParams.get("token") ?? "";
		return new Response(null, {
			status: 303,
			headers: { ...HEADERS, location: `/mail/stop?${new URLSearchParams({ token })}` },
		});
	},

	async POST(ctx) {
		const form = await ctx.req.formData().catch(() => null);
		const field = form?.get("token");
		const token = typeof field === "string" ? field : ctx.url.searchParams.get("token");
		const result = await InviteMailLinkService.act(token, "stop");
		return new Response(result.message ?? (result.ok ? "Stopped." : "Not found."), {
			status: result.ok ? 200 : result.status,
			headers: { ...HEADERS, "content-type": "text/plain; charset=utf-8" },
		});
	},
});
