import type { ProfileView } from "@projective/types/profile";
import { firstWeekdayOf } from "@projective/types/org";
import type { ReadActor } from "@server/services/read-actor.ts";
import { readActor, type SessionContext } from "@web/utils/api-session.ts";
import { type OwnScore, readOwnScore } from "@features/discovery/core/score-ssr.ts";
import type { ProductItem, ProfileTab, ServiceItem } from "../types/profile-types.ts";
import { PREVIEW_PARAM } from "./owner-edit.ts";
import { type OwnerContext, ownerContextFor } from "./owner-ssr.ts";
import { defaultTabFor, hostedTabOf, tabsFor } from "./profile-model.ts";
import {
	type ProfilePanels,
	resolveEditModel,
	resolveProfile,
	resolveProfilePanels,
	resolveProfileProducts,
	resolveProfileServices,
} from "./profile-ssr.ts";

/**
 * console-profile-ssr — a team's or business's console Profile, resolved on the server (Decision
 * #715, amending #713's R1). The Profile is its own lane row, and it is `/@handle`'s owner page itself,
 * hosted in the console: the same owner bar (the way back, the score's split pill, View as a visitor
 * and Settings), the same hero, context bar, services, products and sections, each on the page's own
 * save path. One implementation per block, two hosts (#439 (B)).
 *
 * So it resolves the entity's profile the way the `/[handle]` namespace does — read AS THE VIEWER
 * (`resolveProfile`), the stored edit model read only when the database says the viewer manages the
 * profile (`resolveEditModel`), the owner's rights from the one shared rule (`ownerContextFor`) — with
 * every block the page gives its owner, and Visitor preview from the same `?preview=1` flag.
 *
 * The Dev Context Switcher's team ⁄ business page states (`pj.dev.team-page`, `pj.dev.business-page`)
 * are not laid over the read: they simulate how an OUTSIDER or a member meets the public page, and
 * only a member reaches the console.
 */

// #region Resolver
/** The entity's profile and its owner's rights, as `/@handle` gives them to its owner. */
export interface ConsoleProfile {
	/** The entity's profile, read as the viewer. */
	profile: ProfileView;
	/** The viewer's rights (every owner block, Edit or Visitor preview) and their stored edit model. */
	owner: OwnerContext;
	/** The public page, `/@handle` — what a visitor reads. */
	publicHref: string;
	/** The weekday the viewer's week starts on, 0 = Sunday (their locale), for the context bar. */
	weekStartsOn: number;
}

/**
 * Resolve the console Profile's owner context for the entity at `handle` (bare or `@`-prefixed).
 * `null` when the viewer may not edit the profile — the database does not say they manage it
 * (`edit_profile` for a team or business seat, Decision #250 (b)) — and also when the profile or its
 * edit model could not be read at all (an unknown handle, or the database is down); the caller renders
 * its own fallback.
 *
 * `ctx` is the request context (`req` + `state`); the `(dashboard)` guard has already renewed the
 * session, and the reads run under it (`readActor`).
 */
export async function resolveConsoleProfile(
	ctx: SessionContext,
	handle: string,
): Promise<ConsoleProfile | null> {
	const bare = handle.replace(/^@+/, "");
	if (!bare) return null;
	const actor = readActor(ctx);
	const { profile } = await resolveProfile(`@${bare}`, actor);
	if (!profile || profile.viewer?.isOwner !== true) return null;
	const { model } = await resolveEditModel(profile.handle, actor);
	if (!model) return null;
	const preview = new URL(ctx.req.url).searchParams.get(PREVIEW_PARAM) === "1";
	const owner = ownerContextFor(profile, model, {
		req: ctx.req,
		userContext: ctx.state.userContext,
		preview,
	});
	if (!owner) return null;
	return {
		profile,
		owner,
		publicHref: `/@${profile.handle.replace(/^@+/, "")}`,
		weekStartsOn: firstWeekdayOf(ctx.state.userContext?.locale),
	};
}
// #endregion

// #region The page's other reads
/** Everything else `/@handle`'s owner page draws: its listings, its sections and the team's score. */
export interface ConsoleProfilePage {
	services: ServiceItem[];
	products: ProductItem[];
	/** Every section's payload — the tab bar switches them in place (Decision #689). */
	panels: ProfilePanels;
	/** The section the address names (`?tab=`), else the kind's default. */
	active: ProfileTab;
	/** A team's Discovery Score for the owner bar's pill; `null` for a business (its pill is Readiness). */
	score: OwnScore | null;
}

/**
 * The owner page's remaining reads, in one wave — the same resolvers `/[handle]` uses. A team's
 * score is read through the door that refuses a member who may not edit its profile.
 */
export async function resolveConsoleProfilePage(
	data: ConsoleProfile,
	entity: { kind: "team" | "business"; id: string },
	url: URL,
	actor: ReadActor,
): Promise<ConsoleProfilePage> {
	const { profile } = data;
	const business = profile.kind === "business";
	const tabs = tabsFor(profile.kind);
	const asked = hostedTabOf(url.search);
	const [services, products, panels, score] = await Promise.all([
		business ? Promise.resolve([] as ServiceItem[]) : resolveProfileServices(profile.handle),
		business ? Promise.resolve([] as ProductItem[]) : resolveProfileProducts(profile.handle),
		resolveProfilePanels(profile.handle, tabs, actor, profile.rating),
		entity.kind === "team"
			? readOwnScore(actor, { type: "team", teamId: entity.id })
			: Promise.resolve(null),
	]);
	return {
		services,
		products,
		panels,
		active: asked && tabs.includes(asked) ? asked : defaultTabFor(profile.kind),
		score,
	};
}
// #endregion
