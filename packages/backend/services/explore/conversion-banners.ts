import { type CtaPromo, displayPrice } from "@projective/types/explore";

/**
 * The Explore Home's three conversion banners (Decision #669) — product COPY, not data: what the
 * platform invites a visitor to do is decided by the platform, not derived from any row.
 *
 * Each addresses one reader and sits after the rail that reader has just scrolled through:
 *
 * | Slot             | Format  | After         | Reader                                  |
 * | :--------------- | :------ | :------------ | :-------------------------------------- |
 * | `cta-business`   | `proof` | `services`    | a buyer or a business                   |
 * | `cta-freelancer` | `photo` | `freelancers` | someone who could sell (never a seller) |
 * | `cta-fork`       | `split` | `articles`    | everyone, as the fork before the footer |
 *
 * `cta-freelancer` keeps its id from the borderless slot it replaces, so a device that dismissed that
 * invitation keeps it dismissed; the fork is a new invitation (it adds the business track), so it
 * takes a new id rather than inherit the old team slot's dismissals.
 *
 * Every claim here is checked against `business/finance-model.md`: the service fee is a flat 5% of
 * each stage, charged when its escrow releases (§1.1), and it never tapers; only a digital product
 * sale pays the 8% commission that tapers with Standing (§1.2), so a banner about services never
 * quotes it. "Keep 95% of every stage" is that same 5% from the seller's side, and it holds because
 * nothing else comes out of a stage: Projective absorbs Stripe's processing costs (Decision #531
 * (A)) and any tax on its fee sits inside the 5% (Decision #626).
 */

// #region Destinations
/**
 * Where "Post a project" and "Brief a project" go: the projects portfolio's Quick-Init modal
 * (`POST_PROJECT_HREF`), through `/join` for a guest so the new account lands on it.
 */
const POST_PROJECT = {
	href: `/join?intent=client&redirectTo=${encodeURIComponent("/projects?create=1")}`,
	memberHref: "/projects?create=1",
} as const;

/** Where "Launch a team" goes: the team create flow, through `/join` for a guest. */
const CREATE_TEAM = {
	href: `/join?intent=freelancer&redirectTo=${encodeURIComponent("/teams/create")}`,
	memberHref: "/teams/create",
} as const;
// #endregion

// #region Banners
/** For buyers and businesses, after the services rail: the stage-by-stage escrow, pictured. */
export const CTA_BUSINESS: CtaPromo = {
	variant: "cta",
	format: "proof",
	id: "cta-business",
	after: "services",
	eyebrow: "For businesses & teams",
	title: "Hire ready-made teams with stage-by-stage protection.",
	points: ["Zero setup to post", "Upfront escrow holds", "Fair Exit guarantee"],
	action: { label: "Post a project", ...POST_PROJECT },
	secondary: { label: "Explore micro-agencies", href: "/explore?category=teams" },
	proof: {
		caption: "Website rebuild · 3 stages",
		stages: [
			{
				label: "Stage 1",
				name: "Discovery",
				state: "held",
				note: `${displayPrice(180_000, "USD")} held in escrow`,
			},
			{ label: "Stage 2", name: "Core build", state: "next", note: "Next" },
			{ label: "Stage 3", name: "Handoff", state: "later" },
		],
	},
	audience: "everyone",
	dismissible: true,
};

/**
 * For someone who could sell, after the freelancers rail. `media` is unset until a licensed studio
 * photograph is published under `platform/marketing/` (Decision #669 flag (b)); the panel draws the
 * khatam lattice in its place meanwhile.
 */
export const CTA_FREELANCER: CtaPromo = {
	variant: "cta",
	format: "photo",
	id: "cta-freelancer",
	after: "freelancers",
	eyebrow: "Offer your skills",
	title: "Turn your craft into predictable income.",
	body: "Set up fixed-scope services, get hired fast, and get paid safely at every milestone.",
	points: ["Keep 95% of every stage", "Verified Stripe payouts"],
	action: {
		label: "Start freelancing",
		href: "/join?intent=freelancer",
		memberHref: "/become-partner",
	},
	audience: "non_freelancers",
	dismissible: true,
};

/** The fork before the footer: form a micro-agency, or brief one. */
export const CTA_FORK: CtaPromo = {
	variant: "cta",
	format: "split",
	id: "cta-fork",
	after: "articles",
	title: "Two ways to build on Projective",
	tracks: [
		{
			id: "team",
			tone: "tonal",
			eyebrow: "Build together",
			title: "Launch a Team",
			body:
				"Pool your skills into a micro-agency, win larger scoped pipelines, and split stage payouts automatically.",
			action: { label: "Launch a team", ...CREATE_TEAM },
			roster: [
				{ name: "Maya", role: "Design", avatar: "/test_images/profile_3.jpg" },
				{ name: "Theo", role: "Frontend", avatar: "/test_images/profile_4.jpg" },
				{ name: "Ines", role: "PM", avatar: "/test_images/profile_5.jpg" },
			],
		},
		{
			id: "business",
			tone: "ink",
			eyebrow: "Scale delivery",
			title: "Scope a Pipeline",
			body:
				"Brief a multi-stage build once, compare pre-formed teams, and release funds only as each stage delivers.",
			action: { label: "Brief a project", ...POST_PROJECT },
		},
	],
	audience: "everyone",
	dismissible: true,
};
// #endregion
