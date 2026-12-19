import type { ProjectDeleteBlocker } from "../types/projects-types.ts";

/**
 * The permanent-delete dialog's rules (Decision #779), kept pure so the island formats nothing and
 * decides nothing itself.
 *
 * A project is deleted outright only where nothing outside its owner's side depends on it; the
 * database says which blocker keeps any other (`projects.project_deletability`), and the dialog names
 * it and offers the soft door that fits: Cancel when work or money is held and the viewer may cancel,
 * else Archive (root CLAUDE.md §5).
 */

/** The soft door a blocked delete hands over to. */
export type DeleteFallback = "archive" | "cancel";

/** Why the project stays on record, in the dialog's words. */
export function blockerSentence(reason: ProjectDeleteBlocker): string {
	switch (reason) {
		case "bought_service":
			return "A bought service stays on record for both sides, so it is cancelled rather than deleted.";
		case "money":
			return "Money has moved on this project, so it stays on record. Cancel it to settle anything held, or archive it.";
		case "hires":
			return "People are hired or working on this project, so it stays on record for them. Cancel it to end the work, or archive it.";
		case "applicants":
			return "People have applied to this project, so it stays on record for them. Archive it to close it.";
		case "reviews":
			return "This project has reviews, so it stays on record. Archive it instead.";
	}
}

/** The door the dialog offers in place of Delete: Cancel where it settles something and is allowed. */
export function fallbackFor(reason: ProjectDeleteBlocker, canCancel: boolean): DeleteFallback {
	const settles = reason === "money" || reason === "hires" || reason === "bought_service";
	return settles && canCancel ? "cancel" : "archive";
}

/** Whether the typed name confirms the delete: the database's own rule, case and edge spaces aside. */
export function confirmsTitle(typed: string, title: string): boolean {
	const want = title.trim().toLowerCase();
	return want.length > 0 && typed.trim().toLowerCase() === want;
}
