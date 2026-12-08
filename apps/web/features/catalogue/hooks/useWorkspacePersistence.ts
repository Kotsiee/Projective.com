import { useEffect } from "preact/hooks";
import type { ListingDetail, WorkspaceUrlState } from "../types/catalogue-types.ts";
import {
	flushBeacon,
	holdsUnsavedEdits,
	hydrateAutoSave,
	hydrateWorkspace,
	markBodyPage,
	resume,
	startWorkspaceSync,
} from "../core/workspace-store.ts";
import { catalogueApiPath } from "../core/api-scope.ts";
import type { ListingPage } from "../core/listing-nav.ts";

function sendBeacon(url: string, body: string): boolean {
	const blob = new Blob([body], { type: "application/json" });
	return navigator.sendBeacon?.(catalogueApiPath(url), blob) ?? false;
}

/**
 * Hydrate the workspace store from the SSR read and own the page's persistence: under auto-save,
 * unsaved edits are flushed through a beacon when the page is hidden or left; with it off, leaving
 * with unsaved edits asks first. `page` names the body: the workspace (the default) or one of the
 * listing's Edit sub-pages (Decision #525), whose workspace moves are navigations. Mount once per
 * body, in its canvas island; a partial swap (Decision #704) unmounts one body and mounts the next
 * under the same store, which carries the draft across.
 */
export function useWorkspacePersistence(
	initial: ListingDetail,
	url: WorkspaceUrlState,
	options: { page?: ListingPage } = {},
): void {
	useEffect(() => {
		markBodyPage(options.page ?? "workspace");
		hydrateWorkspace(initial, url);
		hydrateAutoSave();
		startWorkspaceSync();
		const onHide = () => void flushBeacon(sendBeacon);
		const onBeforeUnload = (e: BeforeUnloadEvent) => {
			if (!holdsUnsavedEdits()) return;
			e.preventDefault();
			e.returnValue = "";
		};
		const onVisibility = () => {
			if (document.visibilityState === "hidden") onHide();
			else resume();
		};
		globalThis.addEventListener("pagehide", onHide);
		globalThis.addEventListener("beforeunload", onBeforeUnload);
		document.addEventListener("visibilitychange", onVisibility);
		return () => {
			globalThis.removeEventListener("pagehide", onHide);
			globalThis.removeEventListener("beforeunload", onBeforeUnload);
			document.removeEventListener("visibilitychange", onVisibility);
		};
	}, []);
}
