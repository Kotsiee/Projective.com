import type { JSX } from "preact";
import type { WorkPiece } from "@projective/types/profile";
import "../styles/profile.css";
import { WorkGrid } from "../components/work/WorkGrid.tsx";
import type { WorkAuthor } from "../core/work-grid.ts";

/**
 * WorkGrid island — Selected work as a VISITOR sees it on `/[handle]` (Decision #688): the live grid
 * and its inspector. The owner's page mounts `OwnerPortfolio` instead, which draws the same grid with
 * its own controls (and, in Visitor preview, exactly this one).
 */
export interface WorkGridIslandProps {
	pieces: WorkPiece[];
	author: WorkAuthor;
	authed: boolean;
}

export default function WorkGridIsland(props: WorkGridIslandProps): JSX.Element | null {
	return (
		<WorkGrid pieces={props.pieces} author={props.author} authed={props.authed} mode="visitor" />
	);
}
