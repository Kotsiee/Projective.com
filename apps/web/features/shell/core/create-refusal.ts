import { RESTRICTED_REFUSAL, type UserContext } from "@projective/types/auth";
import { TEAM_PERSONA_REFUSAL } from "@projective/types/workspace";
import type { SettingsSectionKey } from "@projective/types/settings";
import { createOffered } from "./actions-model.ts";
import type { CreateRequest } from "./create-request.ts";

/**
 * create-refusal — why an account is not offered a create, and what it can do about it (Decision
 * #792). The create host says this over the page the reader is on, instead of sending them to a page
 * that turns them away. It speaks only for what the shell already knows; every other rule (the earning
 * gate, a taken handle, a plan limit reached meanwhile) is the modal's to report when the server
 * refuses.
 */

/** The step that would let the reader create it. */
export type CreateRefusalFix =
	| { kind: "link"; label: string; href: string }
	| { kind: "settings"; label: string; section: SettingsSectionKey; anchor: string };

/** One withheld create, in the words the prompt shows. */
export interface CreateRefusal {
	title: string;
	message: string;
	/** Absent when nothing on this page can change the answer. */
	fix?: CreateRefusalFix;
}

const BECOME_FREELANCER: CreateRefusalFix = {
	kind: "link",
	label: "Become a freelancer",
	href: "/become-partner",
};

/** What the request would have made, in the prompt's title. */
function nounOf(request: CreateRequest): string {
	return request.entity === "listing" ? request.kind ?? "listing" : request.entity;
}

/** Why this context may not create what was asked for, or `null` when it may. */
export function createRefusal(context: UserContext, request: CreateRequest): CreateRefusal | null {
	if (createOffered(context, request)) return null;
	const noun = nounOf(request);
	const title = `You can't create a ${noun} here`;
	if (context.restricted) return { title, message: RESTRICTED_REFUSAL };

	const buyerEntity = context.contextType === "business" || context.contextType === "enterprise";
	if (context.contextType === "enterprise" || (buyerEntity && request.entity !== "business")) {
		return {
			title,
			message: `You're acting as ${
				context.contextType === "enterprise" ? "an enterprise" : "a business"
			}. Switch to your personal account from the profile menu, then try again.`,
		};
	}
	if (request.entity === "business") {
		return {
			title: "Your plan has no room for another business",
			message: "Move to a larger plan, or archive a business you no longer use.",
			fix: { kind: "settings", label: "See plans", section: "billing", anchor: "plan" },
		};
	}
	if (request.entity === "team") {
		return context.isOperator
			? { title, message: TEAM_PERSONA_REFUSAL }
			: { title, message: TEAM_PERSONA_REFUSAL, fix: BECOME_FREELANCER };
	}
	return {
		title,
		message: "Products and services are sold from a freelancer account.",
		fix: BECOME_FREELANCER,
	};
}
