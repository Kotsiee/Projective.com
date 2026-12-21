import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import { Toast, useToast } from "@projective/ui/feedback";
import { invalidateCache } from "@web/utils/query-cache.ts";
import { logger } from "@web/utils/logger.ts";
import { requestShare } from "@web/features/share/core/share-request.ts";
import { canCancelEngagement, type ProjectSummary } from "../types/projects-types.ts";
import { ProjectSidebarService } from "../core/ProjectSidebarService.ts";
import { PROJECTS_CACHE_PREFIX } from "../core/feed-cache.ts";
import { isSettleFirstRefusal } from "../core/project-cancel-model.ts";
import {
	type ProjectMenuAction,
	type ProjectMenuActions,
	projectMenuHref,
} from "../core/project-menu.ts";
import { ArchiveProjectDialog } from "../components/ArchiveProjectDialog.tsx";
import { CancelProjectDialog } from "../components/CancelProjectDialog.tsx";
import { DeleteProjectDialog } from "../components/DeleteProjectDialog.tsx";

/** What a confirmed action did to a project. */
export type ProjectChange = "archived" | "cancelled" | "deleted";

/** Options for {@link useProjectActions}. */
export interface ProjectActionsOptions {
	/**
	 * A write landed. The host re-reads its own list, and says so with `message` (the server's words)
	 * through {@link ProjectActionsApi.notify} if it stays on the page.
	 */
	onChanged: (project: ProjectSummary, change: ProjectChange, message: string) => void;
}

/** What {@link useProjectActions} gives its host. */
export interface ProjectActionsApi {
	/** The commands `projectMenu` runs for one project. */
	actionsFor: (project: ProjectSummary) => ProjectMenuActions;
	notify: (severity: "success" | "danger", summary: string) => void;
	/** The confirmations and the toast host. Render it once, anywhere in the host. */
	dialogs: JSX.Element;
}

const SAID: Record<ProjectChange, string> = {
	archived: "Project archived.",
	cancelled: "Cancelled.",
	deleted: "Project deleted.",
};

/**
 * useProjectActions — the writes behind a project's menu, and the confirmations they ask for, held once
 * so the lane's cards and the index's rows run the same ones: Duplicate opens the copy's setup, and
 * Cancel, Archive and Delete each confirm first. An archive the server refuses because money is held
 * opens Cancel, which settles it (Decision #467); a delete it refuses hands over to whichever of the
 * two fits (Decision #779).
 */
export function useProjectActions(options: ProjectActionsOptions): ProjectActionsApi {
	const target = useSignal<ProjectSummary | null>(null);
	const archiveOpen = useSignal(false);
	const cancelOpen = useSignal(false);
	const deleteOpen = useSignal(false);
	/** Mounted only when no other island has already put a stack up (they share one signal). */
	const toastMounted = useSignal(false);
	const toast = useToast();
	/** One write at a time, so a double press makes one copy. */
	const writing = useRef(false);

	function notify(severity: "success" | "danger", summary: string): void {
		if (!document.querySelector(".ui-toast")) toastMounted.value = true;
		toast.show({ severity, summary, life: severity === "danger" ? 6000 : 3000 });
	}

	function changed(project: ProjectSummary, change: ProjectChange, message: string | null): void {
		invalidateCache(PROJECTS_CACHE_PREFIX);
		options.onChanged(project, change, message ?? SAID[change]);
	}

	function ask(project: ProjectSummary, action: Exclude<ProjectMenuAction, "duplicate">): void {
		target.value = project;
		const dialog = { archive: archiveOpen, cancel: cancelOpen, delete: deleteOpen }[action];
		dialog.value = true;
	}

	async function duplicate(project: ProjectSummary): Promise<void> {
		if (writing.current) return;
		writing.current = true;
		const res = await ProjectSidebarService.duplicate(project.slug);
		writing.current = false;
		if (!res.ok || !res.data) {
			notify("danger", res.message ?? "That did not duplicate. Please try again.");
			return;
		}
		invalidateCache(PROJECTS_CACHE_PREFIX);
		if (res.data.slug === project.slug) {
			notify("success", res.message ?? "Project duplicated.");
			return;
		}
		globalThis.location.assign(projectMenuHref(res.data.slug));
	}

	async function archive(): Promise<void> {
		const project = target.peek();
		if (!project || writing.current) return;
		writing.current = true;
		const res = await ProjectSidebarService.archive(project.slug);
		writing.current = false;
		if (res.ok) {
			changed(project, "archived", res.message ?? null);
			return;
		}
		if (isSettleFirstRefusal(res.errors)) {
			notify(
				"danger",
				res.message ?? "This project still holds escrow. Cancel it, which settles it first.",
			);
			ask(project, "cancel");
			return;
		}
		logger.error("Project archive failed", { slug: project.slug, message: res.message });
		notify("danger", res.message ?? "That did not archive. Please try again.");
	}

	const project = target.value;
	return {
		notify,
		actionsFor: (item) => ({
			run: (action) => {
				if (action === "duplicate") void duplicate(item);
				else ask(item, action);
			},
			share: () =>
				requestShare({ href: projectMenuHref(item.slug), title: item.title, noun: "project" }),
			copied: (ok) =>
				notify(ok ? "success" : "danger", ok ? "Link copied" : "Couldn't copy the link"),
		}),
		dialogs: (
			<>
				<ArchiveProjectDialog
					visible={archiveOpen}
					title={project?.title ?? null}
					onAccept={() => void archive()}
				/>
				<DeleteProjectDialog
					open={deleteOpen}
					slug={project?.slug ?? null}
					title={project?.title ?? null}
					canCancel={project
						? canCancelEngagement(project.kind, project.viewerRole, project.status)
						: false}
					onDeleted={(_slug, message) => project && changed(project, "deleted", message)}
					onFallback={(action) => project && ask(project, action)}
				/>
				{project && (
					<CancelProjectDialog
						open={cancelOpen}
						projectId={project.slug}
						title={project.title}
						kind={project.kind}
						onCancelled={(_result, message) => changed(project, "cancelled", message)}
					/>
				)}
				{toastMounted.value && <Toast position="bottom-center" />}
			</>
		),
	};
}
