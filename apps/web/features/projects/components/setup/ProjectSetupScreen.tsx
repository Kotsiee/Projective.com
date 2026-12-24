import type { JSX } from "preact";
import ProjectSetupForm from "../../islands/ProjectSetupForm.island.tsx";
import ProjectPageStyleAnchor from "../../islands/ProjectPageStyleAnchor.island.tsx";
import SetupSectionNav from "../../islands/SetupSectionNav.island.tsx";
import type { ProjectSetup } from "../../types/projects-types.ts";
import type { OwnMatch } from "./setup-format.ts";
import {
	PROJECT_READ_FAILED_TITLE,
	type ProjectReadFailureView,
} from "../../core/project-read-failure.ts";

/**
 * ProjectSetupScreen — the body of `/projects/[slug]/details`, the owner's configuration of the
 * engagement, and the two-column shell the Stage-2 workspace lays out in.
 *
 * It used to be the body of the engagement's ROOT for its owner. Since Decision #144 the root is the
 * engagement's Overview (`ProjectOverviewScreen`) for the owner and every participant, and this lives
 * at its own address: a configuration answers "is this engagement ready to hire against", which is
 * the owner's question while setting it up — not the first thing anybody should land on once it runs.
 *
 * The shell is a grid of two columns: the sticky section rail, and the form. The rail is deliberately
 * OUTSIDE the form's reading measure — a form field wider than ~44rem stops being scannable, but the
 * rail is not prose and confining it to that measure would take the width out of the column that
 * needs it. Below the tablet cusp the grid collapses to one column and the rail lays itself out
 * horizontally; it is never removed, because there is no other route between the sections on this
 * surface for the duty to transfer to.
 *
 * The progress bar and the Details ⁄ Preview switch are NOT here — they live in the middle-nav header
 * band, resolved per-URL by `projectHeaderFor`, and the action rig lives in the footer band. That
 * split is the shell's region contract (DESIGN_SYSTEM.md Part D): the lane navigates, the header band
 * carries identity and range, the footer band owns every action, and the body only views and edits.
 * Four hydration roots share one store (`core/setup-state.ts`), so the bar in the band moves as the
 * owner types in the body.
 *
 * A reference that resolved to nothing renders a calm not-found with the one route back. It does NOT
 * quote what was asked for: every `/projects` address is now a uuid, and reading a uuid back at
 * somebody tells them nothing they can act on while making a plain miss look like a system fault.
 */

// #region Props
/** Props for {@link ProjectSetupScreen}. */
export interface ProjectSetupScreenProps {
	/** The server-resolved configuration, or `null` when the reference matched nothing the viewer owns. */
	setup: ProjectSetup | null;
	/** The routed reference — a uuid, or the readable slug. Not rendered; kept for the route's contract. */
	slug: string;
	/**
	 * Why the configuration could not be READ — a refused session or an unreachable database — with
	 * the way forward. Set, the page says so; it is never drawn as "Project not found" (PRD-B8).
	 */
	failure?: ProjectReadFailureView | null;
	/** The viewer's own country and language, which the Terms section suggests first (Decision #778). */
	own?: OwnMatch;
}
// #endregion

/** The owner's Stage-2 workspace for one engagement, a failed read said plainly, or a calm miss. */
export function ProjectSetupScreen(
	{ setup, failure = null, own }: ProjectSetupScreenProps,
): JSX.Element {
	if (!setup && failure) {
		return (
			<div class="psu" role="alert">
				<ProjectPageStyleAnchor />
				<div class="psu__head">
					<h1 class="psu__title">{PROJECT_READ_FAILED_TITLE}</h1>
					<p class="psu__lede">{failure.message}</p>
				</div>
				<p class="psu-note">
					<a class="ui-hit-line" href={failure.action.href}>{failure.action.label}</a>
				</p>
			</div>
		);
	}
	if (!setup) {
		return (
			<div class="psu">
				<ProjectPageStyleAnchor />
				<div class="psu__head">
					<h1 class="psu__title">Project not found</h1>
					<p class="psu__lede">
						This project either doesn’t exist or isn’t one you can configure.
					</p>
				</div>
				<p class="psu-note">
					<a class="ui-hit-line" href="/projects">Back to all projects</a>
				</p>
			</div>
		);
	}

	return (
		/*
		 * Both children are DIRECT grid items, with no wrapper of their own. The rail's stylesheet is
		 * written for exactly that — it opts out of the stretch itself so it can be sticky — and a
		 * wrapper would put a block box between it and the grid area its sticky offset resolves against.
		 * The frame around the shell is the size container both of them read (Decision #776): the
		 * shell folds to one column, and the rail to its docking strip, at the same 52rem the listing
		 * editor folds at.
		 */
		<div class="psu-frame">
			<div class="psu-shell">
				<SetupSectionNav setup={setup} />
				<ProjectSetupForm setup={setup} own={own} />
			</div>
		</div>
	);
}
