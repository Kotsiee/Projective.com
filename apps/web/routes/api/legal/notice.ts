import { define } from "@web/utils/state.ts";
import { serviceResponse } from "@web/utils/service-response.ts";
import { clientKey } from "@web/utils/client-key.ts";
import { appCaptchaGate } from "@features/auth/core/captcha.ts";
import { CopyrightBackendService } from "@server/services/moderation/CopyrightBackendService.ts";

/**
 * `POST /api/legal/notice` `{ listing, notice, captchaToken? }` — thin route: a rights-holder's copyright
 * notice about one listing on sale, filed without an account (MARKETPLACE SC8, Decision #496 (A)). The
 * body is parsed by {@link CopyrightBackendService.fileNotice} (Zod), which rate-limits this client,
 * runs this request's Turnstile check (action `notice`) and files it as the service role: 201 filed ·
 * 404 the form is shut (`copyright_notices_enabled` off, ⚖️ counsel) or no listing on sale there · 409
 * already sent · 422 a field · 429 too many.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const body = await ctx.req.json().catch(() => null);
		return serviceResponse(
			await CopyrightBackendService.fileNotice(body, {
				client: clientKey(ctx.info.remoteAddr, ctx.req.headers),
				captcha: appCaptchaGate(ctx.req, ctx.info.remoteAddr, "notice"),
			}),
		);
	},
});
