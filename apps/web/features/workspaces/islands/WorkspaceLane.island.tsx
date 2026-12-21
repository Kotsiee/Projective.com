import type { JSX } from "preact";
import "../styles/workspace.css";
import type { WorkspaceDetail, WorkspaceKind, WorkspaceRoster } from "@projective/types/workspace";
import type { ModuleKey } from "../core/module-registry.tsx";
import { activeModuleOf, type RosterTab } from "../core/workspace-model.ts";
import type { LaneListingsRead } from "../core/lane-model.ts";
import { liveDetail } from "../core/workspace-state.ts";
import { ConsoleLane } from "../components/lane/ConsoleLane.tsx";
import { RosterLane } from "../components/lane/RosterLane.tsx";

/**
 * WorkspaceLane — the middle-nav lane for the whole workspace surface: {@link RosterLane} on `/teams`
 * and `/businesses`, {@link ConsoleLane} inside one entity. Both are the shared `MiddleLane` (Decisions
 * #782, #789), so their four width states, header order and footer are every lane's; what each holds is
 * `core/lane-model.ts`.
 *
 * A role change rewrites `viewerCapabilities`, which decides the console lane's views and its footer.
 * The lane is not in the body's tree, so it reads the {@link liveDetail} relay, and only while the
 * published detail is this entity's.
 */

// #region Props
export interface WorkspaceLaneProps {
	kind: WorkspaceKind;
	/** Live pathname — drives the active hub row and the active entity row. */
	path: string;

	// --- Roster index ---
	/** The roster. Supplied on `/teams` and `/businesses`; omitted inside an entity. */
	roster?: WorkspaceRoster;
	/** The selected roster partition, resolved from `?view=` server-side so SSR and hydration agree. */
	tab?: RosterTab;

	// --- Console ---
	/** The console projection. Supplied on `/teams/[teamHandle]…`; its presence selects the console lane. */
	workspace?: WorkspaceDetail;
	/** The module being rendered, already corrected server-side. Falls back to the path. */
	activeModule?: ModuleKey | null;
	/** The channel being rendered (its name) on a `channels` route. */
	channel?: string | null;
	/** The listing being rendered (its slug) on a team `catalogue` route. */
	listing?: string | null;
	/** The Catalogue section's listings, read server-side on a team `catalogue` route only. */
	listings?: LaneListingsRead | null;
}
// #endregion

// #region Island
export default function WorkspaceLane(props: WorkspaceLaneProps): JSX.Element {
	const { kind, path, workspace } = props;
	if (!workspace) {
		return <RosterLane kind={kind} roster={props.roster} tab={props.tab ?? "all"} path={path} />;
	}
	const published = liveDetail.value;
	return (
		<ConsoleLane
			kind={kind}
			detail={published?.id === workspace.id ? published : workspace}
			activeModule={props.activeModule ?? activeModuleOf(path)}
			channel={props.channel ?? null}
			listing={props.listing ?? null}
			listings={props.listings ?? null}
		/>
	);
}
// #endregion
