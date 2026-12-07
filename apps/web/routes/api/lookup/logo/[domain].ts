import { define } from "@web/utils/state.ts";
import { directoryLogo } from "@server/services/profile/directory-logo.ts";

/**
 * `GET /api/lookup/logo/:domain` — thin route: a directory institution's logo (Decision #694 (C)).
 * Public, because the rows that show it are on public profiles. Redirects to the copy re-hosted in
 * the platform's own storage (found on first use, `directory-logo.ts`), or answers 404 when the
 * directory does not name the domain or the institution has no usable logo — the row's `<img>` then
 * fails over to its fallback icon. A visitor's browser never calls the institution or any third party.
 */
async function answer(domain: string, head: boolean): Promise<Response> {
	const logo = await directoryLogo(domain);
	if (logo.status === "found") {
		return new Response(null, {
			status: 302,
			headers: { Location: logo.url, "Cache-Control": "public, max-age=86400" },
		});
	}
	return new Response(head ? null : "No logo.", {
		status: 404,
		headers: {
			"Cache-Control": "public, max-age=3600",
			"Content-Type": "text/plain; charset=utf-8",
		},
	});
}

export const handler = define.handlers({
	GET: (ctx) => answer(ctx.params.domain, false),
	HEAD: (ctx) => answer(ctx.params.domain, true),
});
