import { page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { type ProfilePanels as Panels, resolveProfilePanels } from "@features/profile/core/profile-ssr.ts";
import { ProfilePanels } from "@features/profile/components/ProfilePanels.tsx";
import { parseReviewStance, type ReviewStance, tabsFor } from "@features/profile/core/profile-model.ts";
import { readActor } from "@web/utils/api-session.ts";
import { recordViewInBackground } from "@features/explore/core/record-view.ts";
import { ownerOf } from "@features/profile/core/owner-ssr.ts";

/**
 * `/[handle]` — the profile index, which IS the Work section (root CLAUDE.md §8 Decision #96). The
 * hero, the context bar and the tab bar are layout chrome (rendered by `[handle]/_layout.tsx`); this
 * route supplies the Work body below them: the client-proof strip, services, completed projects, the
 * portfolio masonry and — for a multi-member entity — the roster. `/[handle]/work` canonicalises here
 * (a 308 in `[tab].tsx`) so one section has one address. The profile is resolved by
 * `[handle]/_middleware.ts` onto `ctx.state.profile`.
 *
 * Every OTHER section is rendered too, hidden (Decision #689): the tab bar switches sections in place,
 * so the page carries all of its panels from the first byte (`resolveProfilePanels`).
 */
export const handler = define.handlers({
	async GET(ctx) {
		const profile = ctx.state.profile;
		ctx.state.title = profile
			? `${profile.name} (${profile.handle}) · Projective`
			: "Profile · Projective";
		if (profile) {
			ctx.state.description = profile.headline;
			recordViewInBackground(ctx, profile.handle.replace(/^@/, ""));
		}
		const panels = profile
			? await resolveProfilePanels(
				profile.handle,
				tabsFor(profile.kind),
				readActor(ctx),
				profile.rating,
			)
			: null;
		return page({ panels, reviewStance: parseReviewStance(ctx.url.searchParams.get("as")) });
	},
});

export default define.page<typeof handler>(function ProfileHomePage(ctx) {
	const profile = ctx.state.profile;
	const { panels, reviewStance } = ctx.data as {
		panels: Panels | null;
		reviewStance?: ReviewStance;
	};
	if (!profile || !panels?.work) return null; // the layout renders the not-found chrome
	return (
		<ProfilePanels
			profile={profile}
			active="work"
			panels={panels}
			authed={!!ctx.state.isAuthenticated}
			reviewStance={reviewStance}
			owner={ownerOf(ctx)}
		/>
	);
});
