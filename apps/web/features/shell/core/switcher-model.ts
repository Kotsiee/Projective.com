import type { UserContext } from "@projective/types/auth";
import type { WorkspaceKind } from "@projective/types/workspace";
import { createMenuOptions } from "./actions-model.ts";
import { canUseTeams } from "./restricted-surfaces.ts";

/**
 * switcher-model — the one rule for what a context switcher lists and what it lets the viewer
 * create, shared by the account popover's switcher (`ContextSwitcherView`) and Home's
 * (`features/home/core/home-model.ts`), so the two never disagree with each other or with the
 * Create menu (Decision #633 (a), owner ruling 2026-11-30).
 *
 * Chrome only: every switch is re-checked when the session is re-minted, and every create flow by
 * the database.
 */

// #region Kinds
/** The facts the switcher's rule reads from a context. */
export type SwitcherFacts = Pick<
	UserContext,
	"contextType" | "isFreelancer" | "isOperator" | "restricted"
>;

/**
 * The workspace kinds a switcher lists: Teams wherever Teams are usable ({@link canUseTeams}: a
 * freelancer outside operator mode, or a member acting as a team, Decision #228 (A)); Businesses
 * for any adult (Decision #230 (a)). A 13–17 account lists neither (Decision #208).
 */
export function switcherKinds(context: SwitcherFacts): WorkspaceKind[] {
	return [
		...(canUseTeams(context) ? ["team" as const] : []),
		...(context.restricted ? [] : ["business" as const]),
	];
}
// #endregion

// #region Create
const CREATE_LABEL: Readonly<Record<WorkspaceKind, string>> = {
	team: "Create a team",
	business: "Create a business",
};

/**
 * The switcher's create link for `kind`: offered exactly when the Create menu offers that entry
 * ({@link createMenuOptions}), to the same address, so a switcher never offers a create flow the
 * menu withholds or the reverse.
 */
export function switcherCreateLink(
	context: UserContext,
	kind: WorkspaceKind,
): { href: string; label: string } | null {
	const option = createMenuOptions(context).find((o) => o.key === kind);
	return option ? { href: option.href, label: CREATE_LABEL[kind] } : null;
}
// #endregion
