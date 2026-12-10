import { TEAM_PROPOSAL_MIN_MEMBERS } from "@projective/types/finance";
import {
	kindCopy,
	type PublishBlocker,
	type WorkspaceCapability,
	type WorkspaceKind,
	type WorkspaceStatus,
	type WorkspaceVisibility,
} from "@projective/types/workspace";

/**
 * publish-model — who is offered Publish, what pressing it does, and what its confirm says (Decisions
 * #719, #720). A draft team or business offers it in three places that read this one rule: the console
 * lane's header, the command center's hero (under the facts line) and Settings' own head
 * (`settingsModel`'s commit). Only a `draft` is published — an archived entity is restored, never
 * published — and only by a `manage_settings` holder, the capability the server's own status write
 * checks.
 *
 * Pressing it never publishes at once: while the draft's profile has a part left
 * (`WorkspaceDetail.publishBlocker`, `org.fn_publish_blocker`), it opens that part's editor; once
 * nothing is left, it asks to confirm. `usePublishFlow` runs the moves; the server refuses a publish
 * the read missed (`publish_incomplete`).
 *
 * Pure: no signals, no DOM.
 */

// #region Rule
/** The Publish control a viewer is offered. */
export interface PublishAction {
	/** `Publish team`. */
	label: string;
}

/** Publish for a draft and a `manage_settings` holder, else `null`. */
export function publishAction(input: {
	kind: WorkspaceKind;
	status: WorkspaceStatus;
	capabilities: readonly WorkspaceCapability[];
}): PublishAction | null {
	if (input.status !== "draft" || !input.capabilities.includes("manage_settings")) return null;
	return { label: `Publish ${kindCopy(input.kind).noun}` };
}
// #endregion

// #region What pressing it does
/** What the entity's fresh read says Publish does now. */
export type PublishStep =
	/** Published already (from another tab or member): the page re-reads. */
	| { kind: "live" }
	/** A profile part is left: open its editor. */
	| { kind: "finish"; next: PublishBlocker }
	/** Nothing is left: ask to confirm. */
	| { kind: "confirm"; confirm: PublishConfirm };

/** The read {@link publishStep} decides from — a `WorkspaceDetail`'s own fields. */
export interface PublishReadInput {
	kind: WorkspaceKind;
	name: string;
	handle: string;
	status: WorkspaceStatus;
	visibility: WorkspaceVisibility;
	/** Active members — a team applies only from {@link TEAM_PROPOSAL_MIN_MEMBERS}. */
	memberCount: number;
	publishBlocker: PublishBlocker | null;
}

/** Live, a part to finish, or the confirm. */
export function publishStep(input: PublishReadInput): PublishStep {
	if (input.status !== "draft") return { kind: "live" };
	if (input.publishBlocker) return { kind: "finish", next: input.publishBlocker };
	return { kind: "confirm", confirm: publishConfirm(input) };
}
// #endregion

// #region The confirm
/** The confirm Publish asks before the write. */
export interface PublishConfirm {
	header: string;
	message: string;
	accept: string;
	reject: string;
}

/**
 * What publishing does, before it is done: what the page does under its visibility (a draft is
 * created invite-only, so publishing alone neither opens nor lists it), what being live lets it do,
 * and that it never returns to draft.
 */
export function publishConfirm(
	input: Omit<PublishReadInput, "status" | "publishBlocker">,
): PublishConfirm {
	const copy = kindCopy(input.kind);
	const page = input.visibility === "public"
		? `Its page at /@${input.handle} opens to everyone and is listed in the directory.`
		: input.visibility === "unlisted"
		? `Its page at /@${input.handle} opens to anyone with the link, kept out of the directory.`
		: `Its page at /@${input.handle} stays members-only while it is invite only.`;
	const work = input.kind === "business"
		? "It can start projects and spend."
		: input.memberCount >= TEAM_PROPOSAL_MIN_MEMBERS
		? "It can apply for work."
		: `It can apply for work once it has ${TEAM_PROPOSAL_MIN_MEMBERS} members.`;
	return {
		header: `Publish ${input.name}?`,
		message:
			`${page} ${work} A published ${copy.noun} never returns to draft; you can archive it later.`,
		accept: `Publish ${copy.noun}`,
		reject: "Not yet",
	};
}
// #endregion
