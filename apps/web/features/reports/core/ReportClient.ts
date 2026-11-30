import type { PersonReportReason } from "@projective/types/ops";
import { apiFetch } from "@web/utils/api-client.ts";
import { type FileOutcome, fileOutcome, type ReportSubject } from "./report-form.ts";

/**
 * ReportClient — the dumb client behind the shared report dialog (T&S R2, Decision #635): one POST to
 * `/api/reports`. Who may report what, and what is frozen as evidence, are the server's. Never throws.
 */
export const ReportClient = {
	/** File one report: the subject and a reason, nothing else (SA §Content moderation step 1). */
	async file(subject: ReportSubject, reason: PersonReportReason): Promise<FileOutcome> {
		try {
			const res = await apiFetch("/api/reports", {
				method: "POST",
				headers: { accept: "application/json", "content-type": "application/json" },
				body: JSON.stringify({
					subjectType: subject.subjectType,
					subjectId: subject.subjectId,
					reason,
				}),
			});
			const body = await res.json().catch(() => null) as { ok?: boolean; message?: string } | null;
			return fileOutcome(res.status, body?.ok === true, body?.message);
		} catch {
			return { kind: "refused", message: "Network error — please try again." };
		}
	},
};
