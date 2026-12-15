/**
 * transfer-records — the IP workspace's addresses and words for the signed transfer record (LEGAL
 * LG4, Decision #643). Every label a person reads says "Transfer record", never "deed", until counsel
 * rules (Decision #530 (d), readiness/counsel-brief.md E2.17). Pure; pinned by `transfer-records.test.ts`.
 *
 * @module
 */
import type { TransferParty, TransferRecordView } from "@projective/types/legal";
import { IP_OWNERSHIP_LABEL, PORTFOLIO_LABEL } from "@projective/types/projects";

// #region Addresses (ROUTING.md § Legal)
/** The IP workspace's index: a short explanation and the latest records. */
export const LEGAL_WORKSPACE_HREF = "/legal/workspace";
/** Every record the viewer is party to. */
export const TRANSFER_RECORDS_HREF = "/legal/workspace/transfers";
/** The public check (Decision #530 (e)). */
export const TRANSFER_CHECK_HREF = "/legal/verify";
/** The published signing keys (Decision #530 (c)). */
export const TRANSFER_KEYS_HREF = "/api/legal/transfer-keys";

/** A record's PDF. */
export function transferPdfHref(slug: string): string {
	return `${TRANSFER_RECORDS_HREF}/${encodeURIComponent(slug)}/pdf`;
}

/** A record as signed: its exact payload text, hash, signature, key id and public key. */
export function transferJsonHref(slug: string): string {
	return `${TRANSFER_RECORDS_HREF}/${encodeURIComponent(slug)}/json`;
}

/** The public check, asked about one record. */
export function transferCheckHref(slug: string, sha256: string): string {
	const q = new URLSearchParams({ record: slug, sha256 });
	return `${TRANSFER_CHECK_HREF}?${q}`;
}
// #endregion

// #region Words
/** `30 Nov 2026`, in UTC, so a server render and a reload never disagree. */
export function recordDate(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "";
	return d.toLocaleDateString("en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
		timeZone: "UTC",
	});
}

/** A party as one name: the legal name or name, else the handle. */
export function partyName(party: TransferParty): string {
	return party.legalName ?? party.name ?? `@${party.handle}`;
}

/** The record's IP setting in a reader's words. */
export function ipModeLabel(view: Pick<TransferRecordView, "ipMode">): string {
	return IP_OWNERSHIP_LABEL[view.ipMode];
}

/** The record's portfolio right in a reader's words. */
export function portfolioLabel(view: Pick<TransferRecordView, "portfolioRights">): string {
	return PORTFOLIO_LABEL[view.portfolioRights];
}

/** Who passed what to whom, from the viewer's side when it is known. */
export function sideLine(view: TransferRecordView): string {
	if (view.side === "assignor") return `You made it; ${partyName(view.assignee)} paid for it`;
	if (view.side === "assignee") return `${partyName(view.assignor)} made it; you paid for it`;
	return `${partyName(view.assignor)} made it; ${partyName(view.assignee)} paid for it`;
}

/** `1 file` / `3 files`. */
export function fileCount(n: number): string {
	return n === 1 ? "1 file" : `${n} files`;
}
// #endregion
