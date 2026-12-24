import { useSignal, useSignalEffect } from "@preact/signals";
import type { ContextType, UserContext } from "@projective/types/auth";
import {
	type ActingEnterprise,
	workspaceHref,
	type WorkspaceKind,
	type WorkspaceSummary,
} from "@projective/types/workspace";
import { accountFacts } from "@web/features/shell/core/account-facts.ts";
import { onCreated } from "@web/features/shell/core/create-bridge.ts";
import { canUseTeams } from "@web/features/shell/core/restricted-surfaces.ts";
import { useContextSwitch } from "@web/features/workspaces/core/useContextSwitch.ts";
import { WorkspaceService } from "@web/features/workspaces/core/WorkspaceService.ts";

/**
 * useActingContexts — who the viewer may act as besides who they are acting as now, and the switch
 * itself. Held once per header, so the {@link AccountPanel}'s switcher and the right-click menu's
 * Profile rows share one read and one in-flight switch.
 *
 * Nothing is read until a surface asks ({@link ActingContexts.loadAll} ·
 * {@link ActingContexts.loadForMenu}): most page views never open a switcher, and a membership list
 * that paid for itself on every page load would be the header's slowest part.
 */
export function useActingContexts(effCtx: UserContext) {
	/** The viewer's real teams and businesses through the live roster, `null` per kind until read. */
	const memberships = useSignal<Record<WorkspaceKind, readonly WorkspaceSummary[] | null>>({
		team: null,
		business: null,
	});
	const enterprises = useSignal<readonly ActingEnterprise[] | null>(null);
	const error = useSignal<string | null>(null);
	// The switch: POST /api/context/switch → re-mint the token → hard navigation.
	const contextSwitch = useContextSwitch();

	// #region Reads
	/** Read the viewer's memberships of one kind, once, through the live roster route. */
	async function loadMemberships(kind: WorkspaceKind): Promise<void> {
		if (memberships.peek()[kind] !== null) return;
		const res = await WorkspaceService.roster(kind);
		if (!res.ok || !res.data) {
			error.value = res.message ??
				`Couldn't load your ${kind === "team" ? "teams" : "businesses"} just now.`;
			return;
		}
		// Archived entities are restorable from the roster, but nobody acts as one.
		const live = res.data.items.filter((item) => item.status !== "archived");
		memberships.value = { ...memberships.peek(), [kind]: live };
	}

	/** Read the enterprises the viewer may act as, once. */
	async function loadEnterprises(): Promise<void> {
		if (enterprises.peek() !== null) return;
		const res = await WorkspaceService.actingEnterprises();
		enterprises.value = res.ok && res.data ? res.data.enterprises : [];
	}

	// A team or business created over this page is one more to switch to: the next opening reads again.
	useSignalEffect(() =>
		onCreated((record) => {
			if (record.entity !== "team" && record.entity !== "business") return;
			memberships.value = { ...memberships.peek(), [record.entity]: null };
		})
	);
	// #endregion

	// #region What there is to switch to
	// The token says whether they hold a team or business seat, so a menu knows whether it has a switcher
	// before any list is read.
	const facts = accountFacts(effCtx);
	const hasTeams = canUseTeams(effCtx) && (facts.belongsToTeam || effCtx.contextType === "team");
	const hasBusinesses = !effCtx.restricted &&
		(facts.belongsToBusiness || effCtx.contextType === "business");
	const enterpriseList = enterprises.value ?? [];
	const hasContexts = effCtx.contextType !== "personal" || hasTeams || hasBusinesses ||
		enterpriseList.length > 0;
	// #endregion

	return {
		memberships: memberships.value,
		enterprises: enterprises.value,
		/** Why a list could not be read, or `null`. */
		error: error.value,
		switching: contextSwitch.switching.value,
		switchError: contextSwitch.error.value,
		hasTeams,
		hasBusinesses,
		/** Whether there is anyone else to be. */
		hasContexts,
		/** Read every list, for the switcher view. */
		loadAll(): void {
			error.value = null;
			void loadMemberships("team");
			void loadMemberships("business");
			void loadEnterprises();
		},
		/** Read only what the viewer is known to hold, for a menu that just opened. */
		loadForMenu(): void {
			if (!hasContexts) return;
			error.value = null;
			if (hasTeams) void loadMemberships("team");
			if (hasBusinesses) void loadMemberships("business");
			void loadEnterprises();
		},
		/**
		 * Act as an entity: the session is re-stamped server-side, the token re-minted, then a hard
		 * navigation lands on its console (an enterprise, which has none, lands on its profile). The
		 * surface stays open while that runs, so the busy state is visible.
		 */
		switchTo(kind: Exclude<ContextType, "personal">, id: string, handle: string): void {
			void contextSwitch.switchTo(kind, id, {
				destination: kind === "enterprise" ? `/${handle}` : workspaceHref(kind, handle),
				handle,
			});
		},
		exitToPersonal(): void {
			void contextSwitch.exitToPersonal();
		},
	};
}

/** What {@link useActingContexts} answers. */
export type ActingContexts = ReturnType<typeof useActingContexts>;
