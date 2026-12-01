import type { UserIntent } from "../types/mod.ts";
import type { TagEntry } from "./tag-suggest.ts";

/**
 * Static taxonomies for the onboarding wizard's tag pickers, kept out of the island so the ranking
 * (`core/tag-suggest.ts`) and its tests read the same lists the steps do.
 *
 * The stored keys are the ones sign-up has always written (`hire-talent`, `ui-design`, …); entries
 * added since use the `org.skills` slug where one exists (`design-systems`, `a11y`). `related` pairs
 * entries so a choice ranks its neighbours up; a purpose's `skills` and `for` say what an earlier
 * step points at.
 */

// #region Purpose (step 1.3, individuals)
/** A purpose, plus who it suits and which skills it points the next step at. */
export interface PurposeEntry extends TagEntry {
	/** The intents (step 1.2) this purpose suits; ranked up for them. */
	for?: readonly UserIntent[];
	/** Skills (step 1.4) this purpose points at. */
	skills?: readonly string[];
}

/** "What are you here to do?" — optional purpose tags, at most five. */
export const PURPOSES: readonly PurposeEntry[] = [
	{
		value: "find-work",
		label: "Find freelance work",
		keywords: ["jobs", "gigs", "clients", "earn"],
		related: ["sell-services", "join-team"],
		for: ["freelancer"],
		skills: ["frontend", "ui-design", "copywriting", "backend"],
	},
	{
		value: "hire-talent",
		label: "Hire talent",
		keywords: ["freelancers", "recruit", "staff"],
		related: ["build-team", "manage-projects"],
		for: ["client"],
	},
	{
		value: "build-team",
		label: "Build a team",
		keywords: ["agency", "crew", "squad"],
		related: ["manage-projects", "hire-talent"],
		for: ["client", "freelancer"],
		skills: ["product", "frontend", "backend"],
	},
	{
		value: "sell-services",
		label: "Sell productised services",
		keywords: ["packages", "offers", "catalogue"],
		related: ["sell-assets", "run-sessions", "find-work"],
		for: ["freelancer"],
		skills: ["brand", "ui-design", "copywriting", "content"],
	},
	{
		value: "manage-projects",
		label: "Manage projects & escrow",
		keywords: ["stages", "milestones", "payments"],
		related: ["build-team"],
		for: ["client", "freelancer"],
	},
	{
		value: "explore",
		label: "Just exploring",
		keywords: ["browse", "look around"],
	},
	{
		value: "sell-assets",
		label: "Sell digital products",
		keywords: ["templates", "assets", "files", "marketplace"],
		related: ["sell-services"],
		for: ["freelancer"],
		skills: ["illustration", "3d", "motion", "brand"],
	},
	{
		value: "join-team",
		label: "Join a micro-agency",
		keywords: ["agency", "collaborate", "team"],
		related: ["find-work", "build-team"],
		for: ["freelancer"],
		skills: ["product", "frontend", "ux-research"],
	},
	{
		value: "run-sessions",
		label: "Run sessions & cohorts",
		keywords: ["teach", "mentor", "workshops", "coaching"],
		related: ["sell-services"],
		for: ["freelancer"],
		skills: ["product", "ux-research", "marketing"],
	},
	{
		value: "book-experts",
		label: "Book expert sessions",
		keywords: ["consult", "advice", "calls", "mentor"],
		related: ["hire-talent"],
		for: ["client"],
	},
	{
		value: "buy-assets",
		label: "Buy digital products",
		keywords: ["templates", "assets", "marketplace"],
		related: ["hire-talent"],
		for: ["client"],
	},
];

/**
 * What step 1.2's intent says about the purposes: the ones that suit it rank up, and the ones meant
 * only for the other intent rank last.
 */
export function purposeContext(
	intent: UserIntent | "",
): { boost: string[]; demote: string[] } {
	if (intent === "") return { boost: [], demote: [] };
	return {
		boost: PURPOSES.filter((p) => p.for?.includes(intent)).map((p) => p.value),
		demote: PURPOSES.filter((p) => p.for && !p.for.includes(intent)).map((p) => p.value),
	};
}
// #endregion

// #region Skills (step 1.4, freelancers)
/** Skills & interests — shown only when the person is onboarding as a freelancer; at most five. */
export const SKILLS: readonly TagEntry[] = [
	{
		value: "ui-design",
		label: "UI Design",
		keywords: ["interface", "figma", "visual", "web design"],
		related: ["design-systems", "prototyping", "ux-research", "frontend"],
	},
	{
		value: "frontend",
		label: "Frontend Engineering",
		keywords: ["web", "react", "preact", "typescript", "javascript", "css"],
		related: ["backend", "design-systems", "a11y", "ui-design"],
	},
	{
		value: "brand",
		label: "Brand & Identity",
		keywords: ["branding", "logo", "identity"],
		related: ["typography", "illustration", "copywriting", "motion"],
	},
	{
		value: "copywriting",
		label: "Copywriting",
		keywords: ["copy", "writing", "words"],
		related: ["content", "ux-writing", "marketing", "brand"],
	},
	{
		value: "backend",
		label: "Backend Engineering",
		keywords: ["api", "server", "node", "deno", "postgres", "database"],
		related: ["frontend", "devops", "data"],
	},
	{
		value: "ux-research",
		label: "UX Research",
		keywords: ["ux", "research", "usability", "interviews"],
		related: ["ui-design", "product", "ux-writing"],
	},
	{
		value: "illustration",
		label: "Illustration",
		keywords: ["drawing", "art", "procreate"],
		related: ["brand", "motion", "3d"],
	},
	{
		value: "motion",
		label: "Motion & Animation",
		keywords: ["animation", "after effects", "lottie"],
		related: ["video", "illustration", "3d", "brand"],
	},
	{
		value: "mobile",
		label: "Mobile Development",
		keywords: ["ios", "android", "swift", "kotlin", "react native", "app"],
		related: ["frontend", "backend", "ui-design"],
	},
	{
		value: "product",
		label: "Product Management",
		keywords: ["pm", "roadmap", "strategy", "discovery"],
		related: ["ux-research", "marketing", "data"],
	},
	{
		value: "data",
		label: "Data & ML",
		keywords: ["machine learning", "ai", "analytics", "python"],
		related: ["backend", "devops"],
	},
	{
		value: "devops",
		label: "DevOps & Cloud",
		keywords: ["cloud", "aws", "infrastructure", "ci", "kubernetes"],
		related: ["backend", "data"],
	},
	{
		value: "content",
		label: "Content & SEO",
		keywords: ["seo", "blog", "editorial"],
		related: ["copywriting", "marketing"],
	},
	{
		value: "marketing",
		label: "Growth Marketing",
		keywords: ["growth", "ads", "social", "email"],
		related: ["content", "copywriting", "data"],
	},
	{
		value: "video",
		label: "Video & Audio",
		keywords: ["film", "editing", "audio", "podcast"],
		related: ["motion", "content"],
	},
	{
		value: "3d",
		label: "3D & Game Art",
		keywords: ["blender", "game", "modelling", "webgl"],
		related: ["motion", "illustration"],
	},
	{
		value: "design-systems",
		label: "Design Systems",
		keywords: ["components", "tokens", "library"],
		related: ["ui-design", "frontend", "a11y"],
	},
	{
		value: "prototyping",
		label: "Prototyping",
		keywords: ["prototype", "figma", "wireframes"],
		related: ["ui-design", "ux-research"],
	},
	{
		value: "ux-writing",
		label: "UX Writing",
		keywords: ["microcopy", "content design"],
		related: ["copywriting", "ux-research"],
	},
	{
		value: "typography",
		label: "Typography",
		keywords: ["type", "fonts", "lettering"],
		related: ["brand", "ui-design"],
	},
	{
		value: "a11y",
		label: "Accessibility",
		keywords: ["a11y", "wcag", "inclusive"],
		related: ["frontend", "ui-design", "design-systems"],
	},
];

/** The skills the chosen purposes point at, in the order the purposes name them. */
export function skillBoost(purposes: readonly string[]): string[] {
	const out: string[] = [];
	for (const value of purposes) {
		for (const skill of PURPOSES.find((p) => p.value === value)?.skills ?? []) {
			if (!out.includes(skill)) out.push(skill);
		}
	}
	return out;
}
// #endregion

// #region Departments (enterprise step 1.4)
/** An enterprise's initial departments: presets, plus any team name typed in; at most twelve. */
export const DEPARTMENTS: readonly TagEntry[] = [
	{ value: "Engineering", label: "Engineering", keywords: ["tech", "development"] },
	{ value: "Design", label: "Design", keywords: ["creative", "ux"] },
	{ value: "Product", label: "Product" },
	{ value: "Marketing", label: "Marketing", keywords: ["growth", "brand"] },
	{ value: "Sales", label: "Sales", keywords: ["business development"] },
	{ value: "Finance", label: "Finance", keywords: ["accounting"] },
	{ value: "People / HR", label: "People / HR", keywords: ["hr", "talent", "recruiting"] },
	{ value: "Operations", label: "Operations", keywords: ["ops"] },
	{ value: "Legal", label: "Legal", keywords: ["compliance"] },
	{ value: "Support", label: "Support", keywords: ["customer success", "service"] },
];
// #endregion
