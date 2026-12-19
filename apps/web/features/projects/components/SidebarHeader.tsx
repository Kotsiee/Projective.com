import { cloneElement, type JSX, type RefObject, type VNode } from "preact";
import { requestShare } from "@web/features/share/core/share-request.ts";
import { ActionMenu, LaneBackLink, type MenuItem } from "@projective/ui/navigation";
import {
	ArchiveIcon,
	BookmarkIcon,
	CheckIcon,
	CloseIcon,
	CopyIcon,
	ExternalLinkIcon,
	KebabIcon,
	RevisionIcon,
	ShareIcon,
	TrashIcon,
} from "./glyphs.tsx";

/**
 * SidebarHeader — the top row of the Project Details sidebar: a Back arrow that returns to the
 * `/projects` feed, and, right-aligned inline with it, a Star toggle + a kebab (`…`) menu carrying the
 * SAME actions as the feed cards (Open in new tab · Share · Cancel · Archive project): Cancel for the
 * client side of an engagement that has not ended — a brief's owner or a bought service's client
 * (Decisions #456, #467). The lane adds Complete, when the server says the engagement may complete
 * now, and Reopen on a completed one (EX1, Decision #546). Kept dumb — the island owns the star state and routes the archive and the
 * cancellation; open/share resolve client-side here.
 */

/** The kebab menu actions — the feed card's `CardMenuAction` vocabulary. */
export type SidebarMenuAction =
	| "open"
	| "share"
	| "duplicate"
	| "complete"
	| "reopen"
	| "archive"
	| "cancel"
	| "delete";

interface SidebarMenuRow {
	action: SidebarMenuAction;
	label: string;
	icon: VNode;
	danger?: boolean;
}

/**
 * Only actions that DO something (root CLAUDE.md §3.11). Report and Leave are absent rather than
 * inert: neither has a backend or a product rule yet. Cancel and Archive render only when the island
 * says this viewer may take them; Cancel's label names the engagement's kind.
 */
const MENU_ITEMS: readonly SidebarMenuRow[] = [
	{ action: "open", label: "Open in new tab", icon: ExternalLinkIcon },
	{ action: "share", label: "Share", icon: ShareIcon },
	{ action: "duplicate", label: "Duplicate project", icon: CopyIcon },
	{ action: "complete", label: "Complete project", icon: CheckIcon },
	{ action: "reopen", label: "Reopen project", icon: RevisionIcon },
	{ action: "cancel", label: "Cancel project", icon: CloseIcon, danger: true },
	{ action: "archive", label: "Archive project", icon: ArchiveIcon, danger: true },
	{ action: "delete", label: "Delete project", icon: TrashIcon, danger: true },
];

/** The primary site sidebar the `bottom-end` kebab menu must never slide under (edge-detection). */
const SHELL_AVOID = [".ui-app-shell__sidebar"] as const;

export interface SidebarHeaderProps {
	/** Route slug — the Back link + the open/share targets resolve against `/projects/{slug}`. */
	slug: string;
	title: string;
	starred: boolean;
	onToggleStar: () => void;
	/** Whether the viewer holds an authority role and so is offered Archive project. */
	canArchive: boolean;
	/** Whether the viewer is the client side of an engagement that has not ended, and so may cancel it. */
	canCancel?: boolean;
	/** Cancel's label — "Cancel project" on a brief, "Cancel service" on a bought service. */
	cancelLabel?: string;
	/**
	 * Whether the viewer owns a brief and so is offered Duplicate and Delete (Decision #779); Delete
	 * then asks the server whether the project may go outright.
	 */
	canCopyOrDelete?: boolean;
	/** Whether the server says this viewer may complete the engagement now (`viewerCanComplete`). */
	canComplete?: boolean;
	/** Whether the viewer is the client side of a completed engagement, and so may reopen it. */
	canReopen?: boolean;
	/** Complete's and Reopen's labels, worded for the engagement's kind. */
	completeLabel?: string;
	reopenLabel?: string;
	/** Archive and Cancel are routed to the island, which confirms and writes. */
	onMenuAction?: (action: SidebarMenuAction) => void;
}

export function SidebarHeader(
	{
		slug,
		title,
		starred,
		onToggleStar,
		canArchive,
		canCancel = false,
		canCopyOrDelete = false,
		cancelLabel,
		canComplete = false,
		canReopen = false,
		completeLabel,
		reopenLabel,
		onMenuAction,
	}: SidebarHeaderProps,
): JSX.Element {
	const href = `/projects/${slug}`;
	const offered = MENU_ITEMS
		.filter((mi) => {
			if (mi.action === "archive") return canArchive;
			if (mi.action === "cancel") return canCancel;
			if (mi.action === "duplicate" || mi.action === "delete") return canCopyOrDelete;
			if (mi.action === "complete") return canComplete;
			if (mi.action === "reopen") return canReopen;
			return true;
		})
		.map((mi) => {
			const label = mi.action === "cancel"
				? cancelLabel
				: mi.action === "complete"
				? completeLabel
				: mi.action === "reopen"
				? reopenLabel
				: undefined;
			return label ? { ...mi, label } : mi;
		});

	/** Open in new tab is a link row; every other action routes here. */
	function handleMenu(action: SidebarMenuAction): void {
		if (action === "share") {
			requestShare({ href, title, noun: "project" });
			return;
		}
		onMenuAction?.(action);
	}

	return (
		<div class="proj-detail__header">
			<LaneBackLink href="/projects" label="Back to all projects" />

			<div class="proj-detail__header-actions">
				<button
					type="button"
					class="proj-detail__star"
					data-on={starred ? "true" : undefined}
					aria-pressed={starred}
					aria-label={starred ? "Remove project from saved" : "Save project"}
					onClick={onToggleStar}
				>
					{BookmarkIcon}
				</button>

				<ActionMenu
					model={offered.map((mi): MenuItem =>
						mi.action === "open"
							? {
								key: mi.action,
								label: mi.label,
								glyph: cloneElement(mi.icon),
								url: href,
								target: "_blank",
							}
							: {
								key: mi.action,
								label: mi.label,
								glyph: cloneElement(mi.icon),
								danger: mi.danger,
								command: () => handleMenu(mi.action),
							}
					)}
					aria-label={`Actions for ${title}`}
					placement="bottom-end"
					avoid={SHELL_AVOID}
					trigger={(api) => (
						<button
							type="button"
							ref={api.ref as RefObject<HTMLButtonElement | null>}
							class="proj-detail__kebab"
							data-open={api.expanded ? "true" : undefined}
							aria-label="More actions"
							aria-haspopup="menu"
							aria-expanded={api.expanded}
							aria-controls={api.panelId}
							onClick={api.toggle}
						>
							{KebabIcon}
						</button>
					)}
				/>
			</div>
		</div>
	);
}
