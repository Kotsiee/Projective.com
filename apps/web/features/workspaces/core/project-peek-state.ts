import { batch, signal } from "@preact/signals";
import type { ProposalAllowanceStatus } from "@projective/types/finance";
import type { EntityProjectsRead } from "@projective/types/workspace";
import {
	contextPanelInflow,
	selectionPanelOpen,
} from "@web/features/shell/core/context-panel-state.ts";
import { projectSearch } from "./entity-projects-model.ts";

/**
 * project-peek-state — the bridge between the console's Projects body (table, cards) and the project
 * peek in the middle-nav panel, two hydration roots (Decision #724), and the facts the header band and
 * the footer rig share with that body. The member inspector's bridge, for projects
 * (`member-inspector-state.ts`, Decision #322).
 *
 * {@link selectedProject} is the one selection: a pick docks the peek from 1280px
 * (`selectionPanelOpen`) or slides it over below that ({@link projectSheetOpen}); every close — the
 * peek's own Close, Escape, the sheet's dismissal, dragging the docked panel shut — clears it. The
 * address mirrors it as `?project=prj-…` with `replaceState`, as the module's `?view=` is.
 */

// #region State
/** The slug of the project the peek shows, or `null` while nothing is selected. */
export const selectedProject = signal<string | null>(null);

/** The slide-over peek is open (below 1280px). */
export const projectSheetOpen = signal(false);

/**
 * The module's read as the body holds it, published so the peek (another root) reads the same rows
 * rather than a second copy in its own props. `null` until the body mounts.
 */
export const liveProjects = signal<{ handle: string; read: EntityProjectsRead } | null>(null);

/**
 * A team's proposal allowance as the body last read it — re-read after a withdrawal returns a unit —
 * so the header band's compact meter moves with the body's. `null` until the body publishes one; the
 * band reads the console detail's until then.
 */
export const projectsAllowance = signal<ProposalAllowanceStatus | null>(null);

/** A pulse: the footer rig's Create project asks the body, which knows whom it is billed to, to open it. */
export const projectCreateRequested = signal(0);

/** Ask the body to open the create modal. */
export function requestProjectCreate(): void {
	projectCreateRequested.value = projectCreateRequested.peek() + 1;
}

let opener: { element: HTMLElement | null; slug: string } | null = null;
// #endregion

// #region Address
function writeAddress(slug: string | null): void {
	const location = globalThis.location;
	const history = globalThis.history;
	if (!location || !history) return;
	try {
		history.replaceState(
			history.state,
			"",
			`${location.pathname}${projectSearch(location.search, slug)}${location.hash}`,
		);
	} catch { /* an address that cannot be rewritten still leaves the peek on the selection */ }
}
// #endregion

// #region Select and clear
function show(): void {
	if (contextPanelInflow()) selectionPanelOpen.value = true;
	else projectSheetOpen.value = true;
}

/**
 * Select a project: the peek opens on it in whichever form the viewport presents it, and what had focus
 * is remembered so a close can hand it back.
 */
export function selectProject(slug: string): void {
	const active = globalThis.document?.activeElement;
	const element = active instanceof HTMLElement && active !== globalThis.document.body
		? active
		: null;
	if (!opener || !element?.closest(".wsp-peek")) opener = { element, slug };
	batch(() => {
		selectedProject.value = slug;
		show();
	});
	writeAddress(slug);
}

/** Adopt the project the server resolved from the address, without rewriting it. */
export function adoptAddressedProject(slug: string): void {
	batch(() => {
		selectedProject.value = slug;
		show();
	});
}

/** Close the peek in every form, drop `?project=`, and return focus to what opened it. */
export function clearSelectedProject(refocus = true): void {
	const had = selectedProject.peek() !== null;
	batch(() => {
		selectedProject.value = null;
		selectionPanelOpen.value = false;
		projectSheetOpen.value = false;
	});
	writeAddress(null);
	if (had && refocus) setTimeout(refocusProjectOpener, 0);
}

/** Re-present the open selection after the viewport crosses 1280px. */
export function representProjectSelection(inflow: boolean): void {
	if (selectedProject.peek() === null) return;
	batch(() => {
		selectionPanelOpen.value = inflow;
		projectSheetOpen.value = !inflow;
	});
}

/**
 * Focus what opened the peek — the element focused at the pick, else the project's table row or card
 * (a menu item that opened it is gone by now).
 */
export function refocusProjectOpener(): void {
	const was = opener;
	opener = null;
	if (!was) return;
	if (was.element?.isConnected) {
		was.element.focus({ preventScroll: true });
		return;
	}
	const slug = CSS.escape(was.slug);
	globalThis.document?.querySelector<HTMLElement>(
		`.wsp-projects [data-key="${slug}"], .wsp-projects [data-project="${slug}"]`,
	)?.focus({ preventScroll: true });
}
// #endregion
