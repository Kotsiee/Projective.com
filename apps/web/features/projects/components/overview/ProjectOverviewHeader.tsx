import type { JSX } from "preact";
import { Icon } from "@projective/ui/icons";
import { MetaLine } from "@projective/ui/display";
import { projectDetailsHref, projectHref } from "../../core/project-access.ts";
import { provenanceHref, provenanceItems } from "../../types/projects-types.ts";
import type { ProjectProvenance } from "../../types/projects-types.ts";

/**
 * The Overview's middle-nav HEADER band (Decision #144): the engagement's name, and — for the owner —
 * the way to its configuration and preview.
 *
 * The lifecycle status is NOT repeated here. The page's hero already carries it as the surface's one
 * filled mark (DESIGN_SYSTEM §B.11, the dashboard sheet's own rule), and two identical pills one band
 * apart are one fact said twice.
 *
 * Details and Preview are plain links, not the Details ⇄ Preview tab pair `/details` carries: the
 * Overview is not one of those two modes, so drawing it as a tab strip would mark neither as current
 * and imply the page is a third tab of a configuration it is not part of. Preview is drawn only when
 * the engagement may preview (`previewAllowed`); a locked control that does nothing is worse than its
 * absence (root CLAUDE.md §3 gate 11), and `/details` already says what is missing.
 *
 * Star stays in the lane header, where it already lives: an action gets one home. Cancel lives there
 * too, and the shell does not render the lane below `--bp-md`, so below it Cancel MOVES into this band
 * (never both at once, Decision #467): a plain button the lane island — still mounted, only hidden —
 * answers by opening its one Cancel confirmation (`data-project-cancel`, ProjectSidebar).
 *
 * A linked project (Decision #678) carries its origin beside its name — "Spawned from {Pipeline} ·
 * {Ticket}" or "Linked to {Pipeline}" — as a meta-register back-link, never a tag. It is drawn only for
 * a viewer who may read the pipeline (`ProjectBackendService.provenance`), so the linked project's
 * own freelancers learn nothing about it.
 *
 * A server component (links only). Its styles ride the page's style anchor, which every route that
 * mounts this band also mounts.
 */
export interface ProjectOverviewHeaderProps {
	slug: string;
	title: string;
	/**
	 * Whether the viewer configures the engagement — only they reach Details and Preview. On a
	 * service that is its seller, never its client (Decision #427).
	 */
	owner: boolean;
	/** Whether Preview is open to the owner right now. */
	canPreview: boolean;
	/**
	 * Cancel's label ("Cancel project" · "Cancel service") when the viewer is the client side of an
	 * engagement that has not ended, else `null`. Rendered below `--bp-md` only, where the lane is not.
	 */
	cancelLabel?: string | null;
	/**
	 * Complete's label when the server says the viewer may complete the engagement now, and Reopen's on
	 * a completed one (EX1, Decision #546), else `null`. Below `--bp-md` only, like Cancel; the lane
	 * island opens their confirmations (`data-project-complete`, `data-project-reopen`).
	 */
	completeLabel?: string | null;
	reopenLabel?: string | null;
	/** Where a linked project came from, when the viewer may read it (Decision #678); else absent. */
	provenance?: ProjectProvenance | null;
}

export function ProjectOverviewHeader(props: ProjectOverviewHeaderProps): JSX.Element {
	const {
		slug,
		title,
		owner,
		canPreview,
		cancelLabel = null,
		completeLabel = null,
		reopenLabel = null,
		provenance = null,
	} = props;
	return (
		<header class="pjd-head">
			<div class="pjd-head__id">
				<span class="pjd-head__title">{title || "Untitled project"}</span>
				{provenance && (
					<a class="pjd-head__origin" href={provenanceHref(provenance)}>
						<Icon name="link" size="2xs" />
						<MetaLine as="span" size="xs" items={provenanceItems(provenance)} />
					</a>
				)}
			</div>
			<div class="pjd-head__end">
				{completeLabel && (
					<button
						type="button"
						class="pjd-head__link pjd-head__moved"
						data-project-complete=""
						aria-haspopup="dialog"
					>
						<span class="pjd-head__icon" aria-hidden="true">
							<Icon name="check" size="sm" />
						</span>
						<span>{completeLabel}</span>
					</button>
				)}
				{reopenLabel && (
					<button
						type="button"
						class="pjd-head__link pjd-head__moved"
						data-project-reopen=""
						aria-haspopup="dialog"
					>
						<span class="pjd-head__icon" aria-hidden="true">
							<Icon name="rotate-ccw" size="sm" />
						</span>
						<span>{reopenLabel}</span>
					</button>
				)}
				{cancelLabel && (
					<button
						type="button"
						class="pjd-head__link pjd-head__cancel"
						data-project-cancel=""
						aria-haspopup="dialog"
					>
						<span class="pjd-head__icon" aria-hidden="true">
							<Icon name="close" size="sm" />
						</span>
						<span>{cancelLabel}</span>
					</button>
				)}
				{owner && (
					<nav class="pjd-head__links" aria-label="Project configuration">
						<a class="pjd-head__link" href={projectDetailsHref(slug)}>
							<span class="pjd-head__icon" aria-hidden="true">
								<Icon name="square-pen" size="sm" />
							</span>
							<span>Details</span>
						</a>
						{canPreview && (
							<a class="pjd-head__link" href={projectHref(slug, "preview")}>
								<span class="pjd-head__icon" aria-hidden="true">
									<Icon name="eye" size="sm" />
								</span>
								<span>Preview</span>
							</a>
						)}
					</nav>
				)}
			</div>
		</header>
	);
}
