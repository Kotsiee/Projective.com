import { HttpError, page } from "@projective/render";
import { RequestAuditPackInputSchema } from "@projective/types/legal";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { AuditPackBackendService } from "@server/services/legal/AuditPackBackendService.ts";
import { auditPackRefusalMessage } from "@server/services/legal/audit-pack-refusals.ts";
import { type AuditPackNotice, AuditPacksView } from "../../components/AuditPackViews.tsx";
import { AUDIT_PACK_FIELD, AUDIT_PACKS_HREF, parsePackChoice } from "../../core/audit-packs.ts";
import LegalStyleAnchor from "../../islands/LegalStyleAnchor.island.tsx";

/** The words for a request that could not be filed for a reason the doors do not name. */
const NOT_FILED = "Your request couldn't be filed just now. Try again in a moment.";

/** What the query says about the last request: `?requested=1`, or `?refusal=<code>`. */
function noticeFrom(url: URL): AuditPackNotice | null {
	if (url.searchParams.get("requested") === "1") return { kind: "requested" };
	const code = url.searchParams.get("refusal");
	if (!code) return null;
	if (code === "unfiled") return { kind: "refused", message: NOT_FILED, signIn: false };
	const message = auditPackRefusalMessage(code);
	return message ? { kind: "refused", message, signIn: code === "reauth_required" } : null;
}

/** Back to the page, saying what happened, so a reload never files the request again. */
function back(query: Record<string, string>): Response {
	return new Response(null, {
		status: 303,
		headers: { location: `${AUDIT_PACKS_HREF}?${new URLSearchParams(query)}` },
	});
}

/**
 * `/legal/workspace/audit-packs` — a project's audit packs (LEGAL LG5, Decision #646), re-exported by
 * `routes/(dashboard)/legal/workspace/audit-packs.tsx`. Thin controller over
 * {@link AuditPackBackendService}: `GET` reads where the person stands under their own session (the
 * projects they may request a pack for, and as which side; their packs); `POST` files one request from
 * the form's one field (`prj-…|client`) and answers 303 back to the page with `?requested=1` or
 * `?refusal=<code>`. The doors decide every rule. Without the live database the page is a 503.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const result = await AuditPackBackendService.state(readActor(ctx));
		if (result.status === 503) throw new HttpError(503);
		ctx.state.title = "Audit packs · Projective";
		return page({
			state: result.ok && result.data
				? result.data
				: { error: result.message ?? "Your audit packs couldn't be read just now." },
			notice: noticeFrom(ctx.url),
		});
	},

	async POST(ctx) {
		const form = await ctx.req.formData().catch(() => null);
		const choice = parsePackChoice(form?.get(AUDIT_PACK_FIELD));
		const input = RequestAuditPackInputSchema.safeParse(choice ?? {});
		if (!input.success) return back({ refusal: "not_party" });
		const result = await AuditPackBackendService.request(readActor(ctx), input.data);
		if (result.status === 503 && !result.details) throw new HttpError(503);
		if (result.ok) return back({ requested: "1" });
		const refusal = (result.details as { refusal?: string } | undefined)?.refusal;
		return back({ refusal: refusal ?? "unfiled" });
	},
});

export default define.page<typeof handler>(function AuditPacksScreen({ data }) {
	return (
		<AuditPacksView
			state={data.state}
			notice={data.notice}
			now={new Date()}
			styleAnchor={<LegalStyleAnchor />}
		/>
	);
});
