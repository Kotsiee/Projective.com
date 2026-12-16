import { HttpError, page } from "@projective/render";
import type { EditorialArticlePage } from "@projective/types/editorial";
import { define } from "@web/utils/state.ts";
import { applyPageMeta, type JsonLdGraph } from "@features/marketing/core/seo.ts";
import { siteOrigin } from "@features/marketing/core/site-origin.ts";
import { EditorialArticlesBackendService } from "@server/services/editorial/EditorialArticlesBackendService.ts";
import { articleHref, isArticleSlug } from "../core/index-query.ts";
import { readFailureStatus } from "../core/read-status.ts";
import { articleJsonLdGraph, articleMeta, articleMissingMeta } from "../core/article-seo.ts";

/** What the reader renders: the article, or the not-found notice in the same reading frame. */
export type ArticleReaderData =
	| { kind: "article"; page: EditorialArticlePage; signedIn: boolean; jsonLd: JsonLdGraph }
	| { kind: "missing" };

/**
 * `/articles/[slug]`'s handler (P6), kept apart from the page so it loads without an island under
 * `deno test`. Thin: shape-check the slug, ask the fat service, set the `<head>`.
 *
 * - A slug in the wrong case is a 308 to its lower-case spelling (slugs are stored lower-case).
 * - A renamed article's former slug is a 308 to the visible article that lists it (query kept).
 * - Anything else that cannot be a slug, or names no visible article — never written, a draft, dated
 *   in the future, or retracted — is a 404, all alike, so a hidden article is never confirmed to
 *   exist. It is rendered in the reading frame (inside the public shell), `noindex`, with its own
 *   `<h1>` and the way back to the index — never the bare root error page.
 * - A failed read is the error page's status (503 when the content store is unreachable).
 *
 * Projective's articles live only here (Decision #271): member posts stay at `/view`, and neither
 * address redirects to the other.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const slug = ctx.params.slug;
		const lower = slug.toLowerCase();
		if (lower !== slug && isArticleSlug(lower)) {
			return new Response(null, {
				status: 308,
				headers: { location: `${articleHref(lower)}${ctx.url.search}` },
			});
		}
		const origin = siteOrigin(ctx.url);
		const missing = () => {
			applyPageMeta(ctx.state, articleMissingMeta(origin));
			return page<ArticleReaderData>({ kind: "missing" }, { status: 404 });
		};
		if (!isArticleSlug(slug)) return missing();
		const result = await EditorialArticlesBackendService.article(slug);
		if (!result.ok && result.status === 404) {
			// A renamed article's old address follows it (Decision #274 (k)), so no inbound link breaks.
			const moved = await EditorialArticlesBackendService.movedTo(slug);
			if (moved.ok && moved.data) {
				return new Response(null, {
					status: 308,
					headers: { location: `${articleHref(moved.data)}${ctx.url.search}` },
				});
			}
			return missing();
		}
		if (!result.ok || !result.data) throw new HttpError(readFailureStatus(result.status));
		applyPageMeta(ctx.state, articleMeta(result.data, origin));
		return page<ArticleReaderData>({
			kind: "article",
			page: result.data,
			signedIn: ctx.state.isAuthenticated ?? false,
			jsonLd: articleJsonLdGraph(result.data, origin),
		});
	},
});
