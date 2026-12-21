import type { MenuItem } from "@ui/types/mod.ts";
import { composeMenu, linkActionItems, linkOpenItem } from "@ui/navigation/core/link-actions.ts";
import { menuActions } from "@ui/navigation/core/menu-actions.ts";
import {
	canArchiveEngagement,
	canCancelEngagement,
	canCopyOrDeleteEngagement,
	deleteReplacesArchive,
	type ProjectSummary,
} from "@projective/types/projects";

/**
 * project-menu — the one menu a project has, on its lane card and on its row in the `/projects`
 * index, from the kebab and from a right-click alike. Pure: the caller hands in the row and what each
 * action does, and this decides which rows exist and in what order. A row the viewer's role or the
 * project's state rules out is absent (root CLAUDE.md §3 gate 11).
 *
 * Publish and Unpublish are absent on purpose. A draft is published from its details, where the
 * checklist says what is missing, and a service row here is one client's engagement: the listing that
 * can be published or paused is in Catalogue (`listing-menu.ts`).
 */

/** An action the host confirms and writes. Opening, editing, copying and sharing resolve in the row. */
export type ProjectMenuAction = "duplicate" | "cancel" | "archive" | "delete";

/** The fields of a project its menu reads. */
export type ProjectMenuSubject = Pick<
	ProjectSummary,
	"slug" | "title" | "kind" | "status" | "viewerRole"
>;

/** What the menu's rows do. */
export interface ProjectMenuActions {
	run: (action: ProjectMenuAction) => void;
	share: () => void;
	/** Told whether Copy link reached the clipboard. */
	copied?: (ok: boolean) => void;
}

/** A project's own page. */
export function projectMenuHref(slug: string): string {
	return `/projects/${encodeURIComponent(slug)}`;
}

/** The rows of a project's menu, for one viewer. */
export function projectMenu(item: ProjectMenuSubject, act: ProjectMenuActions): MenuItem[] {
	const { kind, status, viewerRole, title } = item;
	const href = projectMenuHref(item.slug);
	const owns = canCopyOrDeleteEngagement(kind, viewerRole);
	// A deletable draft offers Delete alone; its dialog hands over to Cancel or Archive if it is kept.
	const deletesInstead = deleteReplacesArchive(kind, viewerRole, status);

	const change: MenuItem[] = owns
		? [
			menuActions.edit({ href: `${href}/details` }),
			menuActions.duplicate({ onSelect: () => act.run("duplicate") }),
		]
		: [];

	const end: MenuItem[] = [];
	if (!deletesInstead && canCancelEngagement(kind, viewerRole, status)) {
		end.push({
			key: "cancel",
			label: kind === "service" ? "Cancel service" : "Cancel project",
			icon: "close",
			danger: true,
			command: () => act.run("cancel"),
		});
	}
	if (!deletesInstead && canArchiveEngagement(kind, viewerRole)) {
		end.push(menuActions.archive({ onSelect: () => act.run("archive") }));
	}
	if (owns) end.push(menuActions.delete({ onSelect: () => act.run("delete") }));

	return composeMenu(
		[linkOpenItem({ href, label: "Open", copy: false })],
		change,
		linkActionItems({
			href,
			title,
			include: ["copy-link", "share"],
			onShare: act.share,
			onCopied: act.copied,
		}),
		end,
	);
}
