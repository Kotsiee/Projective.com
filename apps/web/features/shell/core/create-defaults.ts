import { signal } from "@preact/signals";
import type { CreatePayer, CreateRequest } from "./create-request.ts";

/**
 * create-defaults — what the page in view presets in a create modal (Decision #792): inside a team's
 * console a new listing starts in that team's catalogue, and inside a business's console a new project
 * starts billed to it. A preset is only a starting point: the modal shows it as a field and the reader
 * can change it there.
 *
 * The page publishes them, because only it knows what the reader may do in that team or business; a
 * preset the server would refuse is never offered. The create host reads them when a modal opens.
 */

// #region Shapes
/** A team whose catalogue a listing can join. */
export interface CreateTeam {
	handle: string;
	name: string;
}

/** What the page presets. */
export interface CreateDefaults {
	/** Present when the reader may list in this team's catalogue. */
	team?: CreateTeam;
	/** Present when the reader may create this business's projects. */
	billedTo?: CreatePayer;
}
// #endregion

// #region Store
const NONE: CreateDefaults = {};
const published = signal<CreateDefaults>(NONE);

/** The presets of the page in view. */
export function pageCreateDefaults(): CreateDefaults {
	return published.peek();
}

/** Publish this page's presets. Returns the withdrawal, for when its publisher unmounts. */
export function publishCreateDefaults(defaults: CreateDefaults): () => void {
	published.value = defaults;
	return () => {
		if (published.peek() === defaults) published.value = NONE;
	};
}
// #endregion

// #region Merge
/**
 * A request with the page's presets filled in where it named nothing itself. A project made for a
 * freelancer or from a ticket keeps its own terms: who pays is decided by where it came from.
 */
export function withCreateDefaults(
	request: CreateRequest,
	defaults: CreateDefaults,
): CreateRequest {
	if (request.entity === "listing") {
		return request.team === undefined && defaults.team
			? { ...request, team: defaults.team.handle }
			: request;
	}
	if (request.entity === "project") {
		if (request.billedTo || request.seller || request.linkPreset || !defaults.billedTo) {
			return request;
		}
		return { ...request, billedTo: defaults.billedTo };
	}
	return request;
}

/** One catalogue a new listing can join: a team's, or the reader's own (`team: null`). */
export interface ListingHome {
	team: CreateTeam | null;
	label: string;
}

/**
 * The catalogues the listing modal offers, the preset one first. A team named by its address alone is
 * called by its handle. Empty when there is nothing to choose or to say: the reader's own catalogue is
 * the only one in play.
 */
export function listingHomes(
	input: { team: string | undefined; defaults: CreateDefaults; ownsCatalogue: boolean },
): ListingHome[] {
	const { team: handle, defaults, ownsCatalogue } = input;
	if (handle === undefined) return [];
	const team = defaults.team?.handle === handle
		? defaults.team
		: { handle, name: `@${handle.replace(/^@+/, "")}` };
	const homes: ListingHome[] = [{ team, label: `${team.name}'s catalogue` }];
	if (ownsCatalogue) homes.push({ team: null, label: "Your own catalogue" });
	return homes;
}
// #endregion
