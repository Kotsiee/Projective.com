import type { UserContext } from "@projective/types/auth";
import type { ProfileEditModel, ProfileView } from "@projective/types/profile";
import type { State } from "@web/utils/state.ts";
import { isRestrictedRequest } from "@web/utils/age-gate.ts";
import { opensInPreview, type OwnerEdit, ownerEditFor } from "./owner-edit.ts";
import { activeTabOf, defaultTabFor } from "./profile-model.ts";

/** The owner's rights and stored model, as the page's in-place editors take them. */
export interface OwnerContext {
	edit: OwnerEdit;
	model: ProfileEditModel;
}

/**
 * The owner context for a profile read AS THE VIEWER, given their stored edit model — the one rule
 * both hosts of the owner's editors share (Decision #439; ruling R1 of Decision #713): the
 * `/[handle]` page ({@link ownerOf}) and the team ⁄ business console's Profile tab
 * (`console-profile-ssr.ts`). `null` unless the database says the viewer owns the profile. An
 * under-18 owner's rights carry no availability block (Decision #208); `preview` is the mode the
 * host opens in (Decision #689).
 */
export function ownerContextFor(
	profile: ProfileView,
	model: ProfileEditModel,
	request: { req: Request; userContext?: UserContext | null; preview: boolean },
): OwnerContext | null {
	const edit = ownerEditFor(profile, {
		scheduling: !isRestrictedRequest(request.req, request.userContext),
		preview: request.preview,
	});
	return edit ? { edit, model } : null;
}

/**
 * The owner context for a `/[handle]` request (Decision #439): present only when the database says
 * the viewer owns the profile AND their edit model could be read (`ctx.state.profileEdit`, resolved
 * by the namespace middleware). An under-18 owner's rights carry no availability block (Decision #208).
 * Whether the page opens in Edit mode or Visitor preview is read from the address (Decision #689):
 * `?preview=1`, or a section only Visitor preview shows.
 */
export function ownerOf(
	ctx: { req: Request; state: Pick<State, "profile" | "profileEdit" | "userContext"> },
): OwnerContext | null {
	const { profile, profileEdit } = ctx.state;
	if (!profile || !profileEdit) return null;
	const url = new URL(ctx.req.url);
	const active = activeTabOf(url.pathname) ?? defaultTabFor(profile.kind);
	return ownerContextFor(profile, profileEdit, {
		req: ctx.req,
		userContext: ctx.state.userContext,
		preview: opensInPreview(url, active),
	});
}
