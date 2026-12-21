import type { JSX } from "preact";
import { type Signal, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { Toast, useToast } from "@projective/ui/feedback";
import { linkActionItems, linkOpenItem, type MenuItem } from "@projective/ui/navigation";
import type { Severity } from "@projective/ui/fields";
import { walletHrefFor, type WorkspaceSummary } from "@projective/types/workspace";
import { pageCatalogueTeam } from "@web/features/catalogue/core/api-scope.ts";
import { listingHref } from "@web/features/catalogue/core/catalogue-model.ts";
import type { ListingAction } from "@web/features/catalogue/core/console-actions.ts";
import { listingMenu } from "@web/features/catalogue/core/listing-menu.ts";
import { useListingActions } from "@web/features/catalogue/hooks/useListingActions.tsx";
import type { ListingSummary } from "@web/features/catalogue/types/catalogue-types.ts";
import { projectMenu } from "@web/features/projects/core/project-menu.ts";
import { useProjectActions } from "@web/features/projects/hooks/useProjectActions.tsx";
import { restoredNotice } from "@web/features/workspaces/core/settings-model.ts";
import { useContextSwitch } from "@web/features/workspaces/core/useContextSwitch.ts";
import {
	type WorkspaceCardAction,
	workspaceMenu,
} from "@web/features/workspaces/core/workspace-menu.ts";
import { WorkspaceService } from "@web/features/workspaces/core/WorkspaceService.ts";
import type { NavEntity, NavReadSection } from "../core/nav-sections.ts";
import { isActive } from "../core/nav-model.ts";

/** Builds the menu of the record behind a rail row. */
export type NavEntityMenu = (entity: NavEntity, href: string) => MenuItem[];

/** Props for {@link NavEntityActions}. */
export interface NavEntityActionsProps {
	/** Set to the menu builder once this host is mounted. */
	menu: Signal<NavEntityMenu | null>;
	/** A write landed, so the section's rows are out of date. */
	onChanged: (section: NavReadSection) => void;
}

/** Where each section's own list lives. */
const INDEX: Readonly<Record<NavReadSection, string>> = {
	projects: "/projects",
	catalogue: "/catalogue",
	teams: "/teams",
	business: "/businesses",
};

/** What a listing's write did. Its other actions leave the page or speak for themselves. */
const LISTING_SAID: Partial<Record<ListingAction, string>> = {
	publish: "Listing published.",
	pause: "Listing paused.",
	archive: "Listing archived.",
	restore: "Listing restored to draft.",
};

/**
 * NavEntityActions — the menus of the rail's project, listing, team and business rows. They are the
 * menus those records have everywhere else (`projectMenu`, `listingMenu`, `workspaceMenu`), run by the
 * same hooks, so a row here cannot offer something its card does not. It draws only the confirmations
 * and what an action said.
 */
export function NavEntityActions({ menu, onChanged }: NavEntityActionsProps): JSX.Element {
	const toast = useToast();
	const toastMounted = useSignal(false);

	function say(severity: Severity, summary: string): void {
		if (!document.querySelector(".ui-toast")) toastMounted.value = true;
		toast.show({ severity, summary, life: severity === "danger" ? 6000 : 3000 });
	}
	const copied = (ok: boolean) =>
		say(ok ? "success" : "danger", ok ? "Link copied" : "Couldn't copy the link");

	/**
	 * After a write: a page about this record, or the list that shows it, is drawn again by the server;
	 * anywhere else only the rail's rows are read again. `gone` leaves a page whose record was deleted.
	 */
	function settle(
		section: NavReadSection,
		href: string,
		message: string | null,
		gone = false,
	): void {
		const here = globalThis.location.pathname;
		if (isActive(here, href)) {
			if (gone) globalThis.location.assign(INDEX[section]);
			else globalThis.location.reload();
			return;
		}
		if (here === INDEX[section] && section !== "catalogue") {
			globalThis.location.reload();
			return;
		}
		if (message) say("success", message);
		onChanged(section);
	}

	// #region Projects
	const projects = useProjectActions({
		onChanged: (project, change, message) =>
			settle("projects", `/projects/${project.slug}`, message, change === "deleted"),
	});
	// #endregion

	// #region Listings
	const lastListing = useRef<{ action: ListingAction; href: string } | null>(null);
	const listings = useListingActions(() => {
		const last = lastListing.current;
		if (!last) return;
		const gone = last.action === "delete";
		// A notice is a refusal, except after Delete, whose outcome it always states.
		if (listings.notice.peek() && !gone) return;
		const said = LISTING_SAID[last.action] ?? null;
		if (said || gone) settle("catalogue", last.href, said, gone);
	});
	useSignalEffect(() => {
		if (listings.notice.value) say("info", listings.notice.value);
	});

	function listingRows(listing: ListingSummary, href: string): MenuItem[] {
		// A team's catalogue page speaks for the team in every listing write it makes, and this row is the
		// acting seller's, so there it only opens.
		if (pageCatalogueTeam()) {
			return [
				linkOpenItem({ href, label: "Open", copy: false }),
				...linkActionItems({
					href,
					title: listing.title,
					include: ["copy-link"],
					onCopied: copied,
				}),
			];
		}
		return listingMenu(listing, {
			run: (action, item) => {
				lastListing.current = { action, href: listingHref(item.id) };
				listings.menu.run(action, item);
			},
			copied,
		}, href);
	}
	// #endregion

	// #region Teams and businesses
	const context = useContextSwitch();
	useSignalEffect(() => {
		if (context.error.value) say("danger", context.error.value);
	});

	async function setArchived(workspace: WorkspaceSummary, archive: boolean): Promise<void> {
		const { kind, id, name } = workspace;
		const status = archive ? "archived" : "restore";
		const res = await WorkspaceService.update({ kind, id, status });
		if (!res.ok) {
			const verb = archive ? "archive" : "restore";
			say("danger", res.message ?? `Couldn't ${verb} ${name}. Nothing was changed.`);
			return;
		}
		settle(
			kind === "team" ? "teams" : "business",
			`${INDEX[kind === "team" ? "teams" : "business"]}/${workspace.handle}`,
			archive ? `${name} is archived.` : restoredNotice(kind, name, res.data?.status),
		);
	}

	function runWorkspace(
		action: WorkspaceCardAction,
		workspace: WorkspaceSummary,
		href: string,
	): void {
		switch (action) {
			case "act":
				void context.switchTo(workspace.kind, workspace.id, {
					destination: href,
					handle: workspace.handle,
				});
				return;
			case "exit":
				void context.exitToPersonal();
				return;
			case "profile":
				globalThis.location.assign(`/@${workspace.handle}`);
				return;
			case "wallet":
				globalThis.location.assign(walletHrefFor(workspace.kind, workspace.id));
				return;
			case "archive":
			case "restore":
				void setArchived(workspace, action === "archive");
				return;
		}
	}
	// #endregion

	const build: NavEntityMenu = (entity, href) => {
		switch (entity.section) {
			case "projects":
				return projectMenu(entity.project, projects.actionsFor(entity.project));
			case "catalogue":
				return listingRows(entity.listing, href);
			default:
				return workspaceMenu(entity.workspace, {
					run: (action, workspace) => runWorkspace(action, workspace, href),
					copied,
					busy: context.switching.value,
				});
		}
	};
	const latest = useRef(build);
	latest.current = build;
	useEffect(() => {
		menu.value = (entity, href) => latest.current(entity, href);
		return () => {
			menu.value = null;
		};
	}, []);

	return (
		<>
			{projects.dialogs}
			{listings.dialog}
			{toastMounted.value && <Toast position="bottom-center" />}
		</>
	);
}
