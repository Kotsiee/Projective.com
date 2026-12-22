import type { CatalogueKind } from "@projective/types/catalogue";
import type { ToastMessage } from "@projective/ui/feedback";

/**
 * created-record — what a create modal made, and how the page is told (Decision #792). Creating
 * something leaves the reader where they are, so the record is announced: every list on the page that
 * would show it reads itself again (`create-bridge.ts` `onCreated`), and one toast names it with a link
 * to it.
 */

// #region Records
/** A project was drafted. */
export interface CreatedProjectRecord {
	entity: "project";
	slug: string;
	title: string;
	/** The business it is billed to, `null` when it is the reader's own. */
	businessId: string | null;
	/** The invitation it was created with, once it has gone out, in the server's words. */
	invitation: string | null;
}

/** A listing was drafted. */
export interface CreatedListingRecord {
	entity: "listing";
	slug: string;
	title: string;
	kind: CatalogueKind;
	/** The team whose catalogue it joined, `null` for the reader's own. */
	team: { handle: string; name: string } | null;
}

/** A team or a business was created. */
export interface CreatedWorkspaceRecord {
	entity: "team" | "business";
	handle: string;
	name: string;
}

/** One thing a create modal made. */
export type CreatedRecord = CreatedProjectRecord | CreatedListingRecord | CreatedWorkspaceRecord;
// #endregion

// #region Toast
/** How long the toast stays: long enough to read it and decide whether to follow its link. */
export const CREATED_TOAST_LIFE_MS = 10_000;

/** What each entity is called in the toast. */
function nounOf(record: CreatedRecord): string {
	return record.entity === "listing" ? record.kind : record.entity;
}

function detailOf(record: CreatedRecord): string {
	switch (record.entity) {
		case "project":
			return record.invitation
				? `“${record.title}” is saved as a draft. ${record.invitation}`
				: `“${record.title}” is saved as a draft.`;
		case "listing":
			return record.team
				? `“${record.title}” is a draft in ${record.team.name}'s catalogue.`
				: `“${record.title}” is a draft in your catalogue.`;
		case "team":
		case "business":
			return `${record.name} is a draft until you publish it.`;
	}
}

/** The toast that says a record was created and links to it at `href`. */
export function createdToast(record: CreatedRecord, href: string): Omit<ToastMessage, "id"> {
	const noun = nounOf(record);
	return {
		severity: "success",
		summary: `${noun.charAt(0).toUpperCase()}${noun.slice(1)} created`,
		detail: detailOf(record),
		action: { label: `Open ${noun}`, href },
		life: CREATED_TOAST_LIFE_MS,
	};
}
// #endregion
