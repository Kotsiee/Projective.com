import type {
	ReportDeskQuery,
	ReportDeskQueue,
	ReportResolved,
	ReportResolveInput,
	ReportSubjectRead,
} from "@projective/types/ops";
import { apiFetch } from "@web/utils/api-client.ts";
import type { DeskResult } from "./DisputeDeskService.ts";

/** A flat `{ ok, message, errors, ...data }` envelope onto the desk's soft result. Never throws. */
async function call<T>(path: string, init?: RequestInit): Promise<DeskResult<T>> {
	try {
		const res = await apiFetch(path, {
			...init,
			headers: {
				accept: "application/json",
				...(init?.body ? { "content-type": "application/json" } : {}),
			},
		});
		const body = await res.json().catch(() => null) as Record<string, unknown> | null;
		if (!body || typeof body.ok !== "boolean") {
			return { ok: false, message: "Unexpected response from the review desk." };
		}
		const { ok, message, errors, details: _details, ...data } = body;
		return {
			ok: ok as boolean,
			message: message as string | undefined,
			errors: errors as Record<string, string> | undefined,
			data: ok ? data as T : undefined,
		};
	} catch {
		return { ok: false, message: "Network error — please try again." };
	}
}

/**
 * ReportsDeskService — the dumb client service behind the reviewer desk (T&S R3, Decision #632). It
 * builds a URL or a JSON body and calls `/api/admin/reports`; who may review, the order and what a
 * resolution writes are the database's (`security.is_admin()` in every reviewer door).
 */
export const ReportsDeskService = {
	/** One status's reports, with the counts and the penalty dials. */
	queue(query: ReportDeskQuery): Promise<DeskResult<ReportDeskQueue>> {
		const q = new URLSearchParams({ status: query.status });
		if (query.source) q.set("source", query.source);
		if (query.detector) q.set("detector", query.detector);
		return call<ReportDeskQueue>(`/api/admin/reports?${q}`);
	},

	/** The rows a report names, read now (audited). */
	subject(reportId: string): Promise<DeskResult<ReportSubjectRead>> {
		return call<ReportSubjectRead>(`/api/admin/reports/${encodeURIComponent(reportId)}/subject`);
	},

	/** Resolve a pending report — final. */
	resolve(reportId: string, input: ReportResolveInput): Promise<DeskResult<ReportResolved>> {
		return call<ReportResolved>(`/api/admin/reports/${encodeURIComponent(reportId)}/resolve`, {
			method: "POST",
			body: JSON.stringify(input),
		});
	},
};
