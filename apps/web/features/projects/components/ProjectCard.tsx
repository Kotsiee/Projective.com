import type { JSX, RefObject } from "preact";
import { useRef } from "preact/hooks";
import { Avatar } from "@projective/ui/display";
import { Tooltip } from "@projective/ui/feedback";
import { ActionMenu } from "@projective/ui/navigation";
import { StatusIcon } from "./StatusIcon.tsx";
import { BookmarkIcon, KebabIcon, OwnerRoleIcon, WorkerRoleIcon } from "./glyphs.tsx";
import { projectMenu, type ProjectMenuActions, projectMenuHref } from "../core/project-menu.ts";
import { isOwnerRole } from "../types/projects-types.ts";
import type { ProjectStatus, ProjectSummary } from "../types/projects-types.ts";
import { UserAvatar } from "@web/components/UserAvatar.tsx";

/**
 * ProjectCard — one streamlined engagement card in the `/projects` lane, laid out in three strict
 * rows:
 *   Row 1 (header): the counterparty avatar (left), the title + a status dot when live/unread with the
 *     project owner's name beneath (centre), and the hover-only Save + kebab menu (right; a saved card keeps its bookmark at rest).
 *   Row 2 (metadata, conditional): a one-off deliverable shows a run-to-completion progress bar; a
 *     session-based engagement shows its next scheduled session; pipelines show nothing.
 *   Row 3 (footer): the owning team/business mark (left, shared workspaces only — hidden for
 *     individual freelancer work) and a single icon-only {@link StatusIcon} for the viewer's current
 *     involvement state (right, label on hover).
 *
 * A compact lane folds the card to its title in CSS (`projects-lane.css`, "Density"); `folded` then has
 * the link say the rest in a tooltip.
 *
 * Uses the stretched-link pattern so the whole card navigates while the star and kebab stay
 * independently clickable (§B.4: a hover/active tint + focus ring is allowed on interactive rows).
 */

// #region Status vocabulary
/** Human title for the status dot / link aria (no visible pill — the label rides `title`/aria). */
const STATUS_TITLE: Record<ProjectStatus, string> = {
	draft: "Draft",
	active: "Active",
	on_hold: "On hold",
	completed: "Completed",
	cancelled: "Cancelled",
	archived: "Archived",
};

/** Statuses that read as "rested" — the card dims to a low-contrast state (opacity shift, no pill). */
const RESTED = new Set<ProjectStatus>(["completed", "cancelled", "archived"]);
// #endregion

// #region Kebab menu
/**
 * Higher-level layout zone the kebab menu must never slide under. A `bottom-end` menu triggered near
 * the far edge of the narrow middle-nav lane would otherwise clamp only to the viewport and overlap
 * the primary site sidebar (re-measured live, so a collapsed/expanded rail stays honoured).
 */
const SHELL_AVOID = [".ui-app-shell__sidebar"] as const;
// #endregion

// #region Geometry
/** The counterparty face's diameter (px). The lane's placeholder cards draw their face at this size. */
export const CARD_FACE_PX = 40;

/** The owning team's mark in the footer (px). The placeholder footers draw theirs at this size. */
export const TEAM_MARK_PX = 18;
// #endregion

export interface ProjectCardProps {
	item: ProjectSummary;
	/** Whether this card is the focused engagement (drives the active surface + `aria-current`). */
	active?: boolean;
	/** The lane is compact, so the card shows its title alone. */
	folded?: boolean;
	/** Toggle the star (optimistic; real persistence lands with the live backend). */
	onToggleStar: (id: string) => void;
	/** What its kebab and its right-click run (`useProjectActions`); the rows are `core/project-menu.ts`. */
	actions: ProjectMenuActions;
}

export function ProjectCard(
	{ item, active, folded, onToggleStar, actions }: ProjectCardProps,
): JSX.Element {
	const cardRef = useRef<HTMLDivElement>(null);

	// The counterparty is the meaningful "other side" of the engagement (the client to a freelancer,
	// the provider to a client) — the card's primary identity; fall back to the owner when absent.
	const face = item.counterparty ?? item.owner;
	const href = projectMenuHref(item.slug);

	// A single status dot beside the title signals liveness: an unread accent takes priority, else an
	// active-engagement dot; nothing at rest.
	const showDot = item.unread || item.status === "active";
	const dotTone = item.unread ? "unread" : "active";

	// A very subtle Owner-vs-Worker marker: an authority role (owner/client/admin) owns the engagement;
	// everyone else contributes work to it. A muted icon on the secondary line, labelled on hover — it
	// informs without competing with the title (§B.6 icon-first, keep the header uncluttered).
	const isOwner = isOwnerRole(item.viewerRole);
	// A service is its seller's, so its client is told they bought it and its seller that they
	// deliver it, rather than either being told they own it (Decision #427).
	const serviceLabel = item.viewerRole === "client"
		? "You're the client of this service"
		: "You deliver this service";
	const ownLabel = isOwner ? "You own this project" : "You contribute to this project";
	const roleLabel = item.kind === "service" ? serviceLabel : ownLabel;

	// Row 2 metadata is format-driven: one-off → a finite progress bar; session → the next session.
	const isOneOff = item.format === "one_off";
	const isSession = item.format === "session";
	const hasProgress = isOneOff && item.totalStages !== null && item.totalStages > 0;
	const fraction = hasProgress
		? Math.max(0, Math.min(1, (item.completedStages ?? 0) / (item.totalStages as number)))
		: 0;

	// Row 3: a shared workspace (team/business/enterprise) surfaces its owning mark; individual freelancer
	// (personal) work hides it. The footer renders when there's a mark or an involvement state to show.
	const isShared = item.scopeType !== "personal";
	const hasFooter = isShared || Boolean(item.activity);
	const status = item.personal && item.status === "draft" ? "Personal" : STATUS_TITLE[item.status];

	return (
		<div
			ref={cardRef}
			class="proj-card"
			data-active={active ? "true" : undefined}
			data-status={item.status}
			data-rested={RESTED.has(item.status) ? "true" : undefined}
		>
			<div class="proj-card__hit">
				<Tooltip
					content={folded ? `${item.title} · ${face.name} · ${status}` : ""}
					placement="right"
					describes={false}
				>
					<a
						class="proj-card__link"
						href={href}
						aria-current={active ? "page" : undefined}
						aria-label={`${item.title} — ${face.name} · ${status}`}
					>
					</a>
				</Tooltip>
			</div>

			{/* Row 1 — header */}
			<div class="proj-card__head">
				<span class="proj-card__lead">
					<UserAvatar image={face.avatar} label={face.name} size={CARD_FACE_PX} shape="circle" />
				</span>

				<div class="proj-card__ident">
					<div class="proj-card__title-row">
						<span class="proj-card__title">{item.title}</span>
						{showDot && (
							<span
								class="proj-card__dot"
								data-tone={dotTone}
								role="status"
								aria-label={item.unread ? "Unread updates" : "Active"}
							/>
						)}
					</div>
					<span class="proj-card__owner">
						<Tooltip content={roleLabel} placement="bottom">
							<span
								class="proj-card__role"
								data-role={isOwner ? "owner" : "worker"}
								aria-label={roleLabel}
							>
								{isOwner ? OwnerRoleIcon : WorkerRoleIcon}
							</span>
						</Tooltip>
						<span class="proj-card__owner-name">{face.name}</span>
					</span>
				</div>

				<div class="proj-card__actions" data-saved={item.starred ? "true" : undefined}>
					<button
						type="button"
						class="proj-card__star"
						data-on={item.starred ? "true" : undefined}
						aria-pressed={item.starred}
						aria-label={item.starred ? "Remove from saved" : "Save"}
						onClick={() => onToggleStar(item.id)}
					>
						{BookmarkIcon}
					</button>

					<ActionMenu
						model={() => projectMenu(item, actions)}
						surface={cardRef}
						placement="bottom-end"
						avoid={SHELL_AVOID}
						aria-label={`Actions for ${item.title}`}
						trigger={(api) => (
							<button
								type="button"
								ref={api.ref as RefObject<HTMLButtonElement | null>}
								class="proj-card__menu"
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

			{/* Row 2 — conditional metadata */}
			{hasProgress && (
				<span
					class="proj-card__track"
					role="progressbar"
					aria-valuemin={0}
					aria-valuemax={item.totalStages as number}
					aria-valuenow={item.completedStages ?? 0}
					aria-label="Delivery progress"
				>
					<span
						class="proj-card__track-fill"
						style={`--fill:${Math.round(fraction * 100)}%`}
					/>
				</span>
			)}
			{isSession && item.nextSessionLabel && (
				<p class="proj-card__session">
					<span class="proj-card__session-label">Next session</span>
					<span class="proj-card__session-value">{item.nextSessionLabel}</span>
				</p>
			)}

			{/* Row 3 — footer context */}
			{hasFooter && (
				<div class="proj-card__footer">
					{isShared && (
						<span class="proj-card__team">
							<Avatar
								label={item.scopeLabel}
								size={TEAM_MARK_PX}
								shape="circle"
								class="proj-card__team-avatar"
							/>
							<span class="proj-card__team-name">{item.scopeLabel}</span>
						</span>
					)}
					{item.activity && (
						<span class="proj-card__statuswrap">
							<StatusIcon activity={item.activity} />
						</span>
					)}
				</div>
			)}
		</div>
	);
}
