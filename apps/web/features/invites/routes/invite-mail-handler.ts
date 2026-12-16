import { page } from "@projective/render";
import type { Context } from "@projective/render";
import type { InviteMailAction } from "@server/services/mail/invite-mail-notice.ts";
import { InviteMailLinkService } from "@server/services/comms/InviteMailLinkService.ts";
import { define, type State } from "@web/utils/state.ts";
import {
	type InviteMailPageData,
	inviteMailPageView,
	otherInviteMailHref,
} from "../core/invite-mail-page.ts";

/**
 * The handlers behind `/mail/stop` and `/mail/wrong-recipient` (PJ-17, Decision #753): the two links
 * every invitation email carries, opened by whoever reads the inbox, signed out, on a page with no
 * shell. Kept apart from the pages so they load under `deno test`. Thin: the signed `?token=` is the
 * only authority, and the fat {@link InviteMailLinkService} decides what it may do.
 *
 * **A GET reads nothing and changes nothing**, because mail scanners follow every link in a message.
 * It only checks the token's signature, so a guessed or altered link learns nothing, not even whether
 * a mail exists. The press is a POST from a plain form back to the same URL, so the page needs no
 * JavaScript; the root middleware's page write guard (`utils/csrf.ts` `refuseCrossSitePageWrite`)
 * refuses a cross-site POST before it runs. A press is idempotent, so a reload that posts again
 * changes nothing.
 *
 * `noindex`, `no-referrer` and `no-store`, because the URL is a capability.
 */

const HEADERS: Readonly<Record<string, string>> = Object.freeze({
	"x-robots-tag": "noindex, nofollow",
	"referrer-policy": "no-referrer",
	"cache-control": "private, no-store",
});

type Ctx = Context<State>;

function show(ctx: Ctx, data: InviteMailPageData, status: number) {
	ctx.state.title = inviteMailPageView(data.action, data.state).title;
	return page(data, { status, headers: HEADERS });
}

/** One page's handler: GET checks the signature, POST spends the link. */
export function inviteMailPageHandler(action: InviteMailAction) {
	return define.handlers({
		async GET(ctx) {
			const token = ctx.url.searchParams.get("token");
			const checked = await InviteMailLinkService.check(token);
			if (!checked.ok || !token) {
				return show(
					ctx,
					{ action, state: "invalid", otherHref: null, notice: checked.message },
					404,
				);
			}
			return show(
				ctx,
				{ action, state: "ready", otherHref: otherInviteMailHref(action, token) },
				200,
			);
		},

		async POST(ctx) {
			const token = ctx.url.searchParams.get("token");
			const res = await InviteMailLinkService.act(token, action);
			if (res.ok) {
				return show(ctx, { action, state: "done", otherHref: null, notice: res.message }, 200);
			}
			if (res.status === 404) {
				return show(ctx, { action, state: "invalid", otherHref: null, notice: res.message }, 404);
			}
			if (res.status === 410) {
				return show(ctx, { action, state: "gone", otherHref: null, notice: res.message }, 410);
			}
			return show(ctx, {
				action,
				state: "ready",
				otherHref: token ? otherInviteMailHref(action, token) : null,
				refusal: res.message,
			}, res.status);
		},
	});
}

/** `/mail/stop`: stop invitation emails to this address. */
export const stopMailHandler = inviteMailPageHandler("stop");

/** `/mail/wrong-recipient`: the mail reached the wrong person. */
export const wrongRecipientHandler = inviteMailPageHandler("wrong_recipient");
