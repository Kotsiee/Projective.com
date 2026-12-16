import { page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { ProfileTab } from "@projective/types/profile";
import { type ProfilePanels as Panels, resolveProfilePanels } from "@features/profile/core/profile-ssr.ts";
import { ProfilePanels } from "@features/profile/components/ProfilePanels.tsx";
import { ownerOf } from "@features/profile/core/owner-ssr.ts";
import { readActor } from "@web/utils/api-session.ts";
import {
	legacyTabTarget,
	parseReviewStance,
	type ReviewStance,
	TAB_LABEL,
	tabHref,
	tabsFor,
} from "@features/profile/core/profile-model.ts";

/**
 * `/[handle]/[tab]` — the single dynamic route that serves the three non-index profile sections
 * (`experience` · `reviews` · `posts`; Work is the index). It validates the segment against the
 * profile's kind matrix (a team has no Experience) and SSR-resolves the section payloads from the fat
 * service — every section's, the named one shown and the rest hidden, because the tab bar switches
 * sections in place (Decision #689). Static sibling routes (`availability`, `view/[item]`, `index`) win over this dynamic
 * segment.
 *
 * **Legacy addresses redirect, they do not 404.** The eleven retired tab segments (`services`,
 * `portfolio`, `projects`, `products`, `education`, `articles`, `teams`, `businesses`, `members`,
 * `departments`, `about`) and the non-canonical `work` all answer **308** into their consolidated
 * section (root CLAUDE.md §8 Decision #96), so a bookmark or a link in a message keeps working. 308
 * rather than 301 because the method is preserved and the mapping is permanent; nothing POSTs here.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const profile = ctx.state.profile;
		const segment = ctx.params.tab;

		const legacy = legacyTabTarget(segment);
		if (legacy && !ProfileTab.safeParse(segment).success) {
			const handle = profile?.handle ?? ctx.params.handle;
			return new Response(null, {
				status: 308,
				headers: { location: tabHref(handle, legacy) },
			});
		}
		// `work` is a real section but its address is the bare index — canonicalise it.
		if (segment === "work") {
			const handle = profile?.handle ?? ctx.params.handle;
			return new Response(null, { status: 308, headers: { location: `/${handle}` } });
		}

		const parsed = ProfileTab.safeParse(segment);
		const tab = parsed.success ? parsed.data : null;
		const valid = !!profile && !!tab && tabsFor(profile.kind).includes(tab);
		if (!profile || !valid || !tab) {
			// A missing profile is a not-found handle (the layout paints "Profile not found"); a valid
			// profile with an off-matrix section is a missing section — keep the <title> honest to each.
			ctx.state.title = profile ? "Section not found · Projective" : "Profile not found · Projective";
			// The middleware already stamps 404 on a missing profile; an off-matrix section on a real
			// profile is a missing page too, and must not answer 200 with a "not found" body.
			return page({ tab: null, panels: null }, { status: 404 });
		}
		const panels = await resolveProfilePanels(
			profile.handle,
			tabsFor(profile.kind),
			readActor(ctx),
			profile.rating,
		);
		ctx.state.title = `${TAB_LABEL[tab]} · ${profile.name} · Projective`;
		// Reviews carries its stance filter in `?as=` so a filtered view is shareable; SSR honours it.
		const reviewStance = parseReviewStance(ctx.url.searchParams.get("as"));
		return page({ tab, panels, reviewStance });
	},
});

export default define.page<typeof handler>(function ProfileTabPage(ctx) {
	const profile = ctx.state.profile;
	const { tab, panels, reviewStance } = ctx.data as {
		tab: ProfileTab | null;
		panels: Panels | null;
		reviewStance?: ReviewStance;
	};
	if (!profile || !tab || !panels?.[tab]) {
		return <p class="pf-empty__note">This section isn’t available for this profile.</p>;
	}
	return (
		<ProfilePanels
			profile={profile}
			active={tab}
			panels={panels}
			authed={!!ctx.state.isAuthenticated}
			reviewStance={reviewStance}
			owner={ownerOf(ctx)}
		/>
	);
});
