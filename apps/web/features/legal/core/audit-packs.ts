/**
 * audit-packs — the IP workspace's addresses and words for a project's audit pack (LEGAL LG5, Decision
 * #646). Pure; pinned by `audit-packs.test.ts`.
 *
 * @module
 */
import {
	AUDIT_PACK_POLICY,
	type AuditPackProject,
	type AuditPackSide,
	type AuditPackSummary,
} from "@projective/types/legal";
import { recordDate } from "./transfer-records.ts";

// #region Addresses (ROUTING.md § Legal)
/** The audit packs page: request one, see each one's status, download a ready one. */
export const AUDIT_PACKS_HREF = "/legal/workspace/audit-packs";

/** A ready pack's download. */
export function auditPackDownloadHref(slug: string): string {
	return `${AUDIT_PACKS_HREF}/${encodeURIComponent(slug)}/download`;
}

/** Where a stale session signs in again, coming back to the page. */
export const AUDIT_PACK_SIGN_IN_HREF = `/login?redirectTo=${encodeURIComponent(AUDIT_PACKS_HREF)}`;

/** The request form's one field: a project and a side, as `prj-…|client`. */
export const AUDIT_PACK_FIELD = "pack";

/** The value of one choice in the request form. */
export function packChoiceValue(projectSlug: string, side: AuditPackSide): string {
	return `${projectSlug}|${side}`;
}

/** A submitted choice back into its project and side, or `null` when it is not one. */
export function parsePackChoice(value: unknown): { project: string; side: string } | null {
	if (typeof value !== "string") return null;
	const [project, side, ...rest] = value.split("|");
	return project && side && rest.length === 0 ? { project, side } : null;
}
// #endregion

// #region Words
/** Which pack a side gets, in a reader's words. */
export const SIDE_LABEL: Readonly<Record<AuditPackSide, string>> = {
	client: "Client's pack",
	payee: "Payee's pack",
};

/** One choice in the request form, with why it cannot be chosen now, if it cannot. */
export interface PackChoice {
	value: string;
	label: string;
	disabled: boolean;
}

/** Every project and side the person may request, newest project first. */
export function packChoices(projects: readonly AuditPackProject[], now: Date): PackChoice[] {
	return projects.flatMap((project) =>
		project.sides.map((side) => {
			const waiting = project.nextRequestAt !== null &&
				Date.parse(project.nextRequestAt) > now.getTime();
			const note = project.open
				? " (being prepared)"
				: waiting
				? ` (next from ${recordDate(project.nextRequestAt!)})`
				: "";
			return {
				value: packChoiceValue(project.slug, side),
				label: `${project.title}: ${SIDE_LABEL[side].toLowerCase()}${note}`,
				disabled: project.open || waiting,
			};
		})
	);
}

/** A byte count as `412 KB`. */
export function packSize(bytes: number | null): string | null {
	if (bytes === null) return null;
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const FAILURE_LABEL: Readonly<Record<string, string>> = {
	build_failed: "Couldn't be prepared. Request it again.",
	too_large: "Too large to store. Contact us and we'll send it another way.",
	account_erased: "Withdrawn when the account closed.",
};

/** Where a pack stands, in one line. */
export function packStatusLine(pack: AuditPackSummary, now: Date): string {
	switch (pack.status) {
		case "pending":
		case "building":
			return "Being prepared";
		case "ready":
			return pack.expiresAt && Date.parse(pack.expiresAt) > now.getTime()
				? `Ready until ${recordDate(pack.expiresAt)}`
				: "Expired";
		case "expired":
			return "Expired";
		case "failed":
			return FAILURE_LABEL[pack.failureReason ?? "build_failed"] ?? FAILURE_LABEL.build_failed;
	}
}

/** Whether a pack can be downloaded now. */
export function packDownloadable(pack: AuditPackSummary, now: Date): boolean {
	return pack.status === "ready" && !!pack.expiresAt && Date.parse(pack.expiresAt) > now.getTime();
}

/** How long a ready pack lasts, for the copy that says so. */
export const PACK_DAYS = AUDIT_PACK_POLICY.linkDays;
// #endregion
