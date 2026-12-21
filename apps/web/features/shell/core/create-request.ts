import {
	type CatalogueKind,
	consoleHref,
	parseCataloguePath,
	parseConsoleUrl,
	type ServiceType,
} from "@projective/types/catalogue";
import type { ProjectTypeChoice } from "@projective/types/projects";
import type { CreateModalSeller } from "@web/features/projects/components/ProjectCreateModal.tsx";

/**
 * create-request — what the global create host is asked to open (Decision #788), and the one mapping
 * between that and an address.
 *
 * Every create has an address of its own (`/projects?create=1`, `/teams/create`,
 * `/businesses/create`, a catalogue's `?create=`), so a create control stays a real link: it opens in
 * a new tab, works before the page hydrates and survives a sign-in. {@link createRequestOf} reads such
 * an address, which is how the host takes a plain press on one and opens the modal over the page the
 * reader is on, and how it opens the modal for a reader who arrived at the address itself.
 */

// #region Requests
/** Open the New project modal. */
export interface ProjectCreateRequest {
	entity: "project";
	/** The delivery model it opens on. */
	type?: ProjectTypeChoice;
	/** `stepped` asks for the delivery model on a screen of its own, with nothing chosen. */
	flow?: "single" | "stepped";
	/** The freelancer it is for: they are invited once the draft exists. */
	seller?: CreateModalSeller;
	/** The business it is billed to. */
	billedTo?: { id: string; name: string };
	/** The currency it starts in, when that is not the viewer's own. */
	currency?: string;
	/** The ticket it is created from. */
	linkPreset?: { ticket: string };
}

/** Open the New listing modal. */
export interface ListingCreateRequest {
	entity: "listing";
	kind?: CatalogueKind;
	model?: ServiceType;
	/** The team whose catalogue it joins; absent, the viewer's own. */
	team?: string;
}

/** Open the New team or New business modal. */
export interface WorkspaceCreateRequest {
	entity: "team" | "business";
}

/** One create the host can open. */
export type CreateRequest = ProjectCreateRequest | ListingCreateRequest | WorkspaceCreateRequest;
// #endregion

// #region Addresses
/** Where a project is created: the projects feed, with the modal open. */
export const PROJECT_CREATE_HREF = "/projects?create=1";
/** Where a team is created: the teams roster, with the modal open. */
export const TEAM_CREATE_HREF = "/teams/create";
/** Where a business is created: the businesses roster, with the modal open. */
export const BUSINESS_CREATE_HREF = "/businesses/create";

const ORIGIN = "https://create.invalid";

/** The create an address opens, or `null` for any other address. */
export function createRequestOf(href: string): CreateRequest | null {
	let url: URL;
	try {
		url = new URL(href, ORIGIN);
	} catch {
		return null;
	}
	const path = url.pathname.replace(/\/+$/, "");
	if (path === TEAM_CREATE_HREF) return { entity: "team" };
	if (path === BUSINESS_CREATE_HREF) return { entity: "business" };
	if (path === "/projects") {
		return url.searchParams.get("create") === "1" ? { entity: "project" } : null;
	}
	if (parseCataloguePath(path)?.rest.length !== 0) return null;
	const state = parseConsoleUrl(url);
	if (!state.createOpen) return null;
	return {
		entity: "listing",
		...(state.createKind ? { kind: state.createKind } : {}),
		...(state.createModel ? { model: state.createModel } : {}),
		...(state.team ? { team: state.team } : {}),
	};
}

/** The address that opens a create: where a press goes when no host is on the page to take it. */
export function createHref(request: CreateRequest): string {
	switch (request.entity) {
		case "project":
			return PROJECT_CREATE_HREF;
		case "team":
			return TEAM_CREATE_HREF;
		case "business":
			return BUSINESS_CREATE_HREF;
		case "listing":
			return consoleHref({
				team: request.team,
				createOpen: true,
				createKind: request.kind,
				createModel: request.model,
			});
	}
}

/**
 * A path and query without its `?create=`. The parameter is an instruction, not page state: left in
 * the address it would reopen the modal on every reload and every Back.
 */
export function withoutCreateParam(href: string): string {
	const url = new URL(href, ORIGIN);
	if (!url.searchParams.has("create")) return href;
	url.searchParams.delete("create");
	return `${url.pathname}${url.search}${url.hash}`;
}
// #endregion

// #region Clicks
/** The facts of a click on a link that decide whether the host takes it. */
export interface CreateClickFacts {
	/** The link's resolved address. */
	href: string;
	/** The page's origin. */
	origin: string;
	/** The link's `target`, empty when unset. */
	target: string;
	/** Whether the link downloads. */
	download: boolean;
	/** `0` is the primary button. */
	button: number;
	/** Any of Ctrl, Cmd, Shift or Alt held. */
	modified: boolean;
	/** Whether something has already handled the click. */
	defaultPrevented: boolean;
}

/**
 * The create a click on a link asks for, or `null` to leave the click to the browser. Only a plain
 * press on this site's own create address is taken, so a modified press still opens a tab.
 */
export function createClickRequest(click: CreateClickFacts): CreateRequest | null {
	if (click.defaultPrevented || click.button !== 0 || click.modified || click.download) return null;
	if (click.target !== "" && click.target !== "_self") return null;
	if (!URL.canParse(click.href) || new URL(click.href).origin !== click.origin) return null;
	return createRequestOf(click.href);
}
// #endregion
