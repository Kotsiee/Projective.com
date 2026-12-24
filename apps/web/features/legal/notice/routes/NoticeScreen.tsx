import { page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { CopyrightBackendService } from "@server/services/moderation/CopyrightBackendService.ts";
import { siteOrigin } from "@features/marketing/core/site-origin.ts";
import { applyPageMeta, pageMeta } from "@features/marketing/core/seo.ts";
import { WorkspaceFrame } from "../../components/TransferRecordViews.tsx";
import LegalStyleAnchor from "../../islands/LegalStyleAnchor.island.tsx";
import CopyrightNoticeForm from "../../islands/CopyrightNoticeForm.island.tsx";
import { noticeFormPreview } from "../core/notice-preview.ts";

/** The public form's address (ROUTING: a reserved legal segment, outranking `/legal/[slug]`). */
export const COPYRIGHT_NOTICE_HREF = "/legal/notice";

/**
 * `/legal/notice` (`?listing=` optional, prefilled) — a rights-holder's copyright notice, filed without
 * an account (MARKETPLACE SC8, Decision #496 (A)), re-exported by `routes/(public)/legal/notice.tsx`.
 * Thin controller: while `copyright_notices_enabled` is off (⚖️ counsel, never switched on by a build)
 * the page is a real 404, as an unknown legal page is; in development the Dev Context Switcher's
 * `noticeForm` axis renders it anyway, and the door still refuses what it sends. `noindex`: a form has
 * nothing for a search result, and its words are a draft until counsel's.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const open = noticeFormPreview(ctx.req) || await CopyrightBackendService.noticesOpen();
		applyPageMeta(
			ctx.state,
			pageMeta({
				title: open ? "Report a copyright infringement" : "Page not found",
				description: "Tell Projective that a listing uses work you own without permission.",
				path: COPYRIGHT_NOTICE_HREF,
				origin: siteOrigin(ctx.url),
				noindex: true,
			}),
		);
		if (!open) return page({ open: false, listing: "" }, { status: 404 });
		return page({
			open: true,
			listing: (ctx.url.searchParams.get("listing") ?? "").slice(0, 2000),
		});
	},
});

export default define.page<typeof handler>(function NoticeScreen({ data }) {
	if (!data.open) {
		return (
			<WorkspaceFrame
				title="Page not found"
				titleId="notice-title"
				styleAnchor={<LegalStyleAnchor />}
				intro={<p>There's nothing at this address. The legal hub lists every document.</p>}
			>
				<p class="lgl-ws__more">
					<a class="ui-hit-line" href="/legal">Go to the legal hub</a>
				</p>
			</WorkspaceFrame>
		);
	}
	return (
		<WorkspaceFrame
			title="Report a copyright infringement"
			titleId="notice-title"
			styleAnchor={<LegalStyleAnchor />}
			intro={
				<>
					<p>
						If a listing on Projective uses work you own without your permission, tell us here. You
						don't need an account.
					</p>
					<p>
						A reviewer reads every notice. If they take the listing down, its seller is told why and
						may answer with a counter-notice, which we forward to you. We write to you only about
						this notice.
					</p>
				</>
			}
		>
			<CopyrightNoticeForm listing={data.listing} />
		</WorkspaceFrame>
	);
});
