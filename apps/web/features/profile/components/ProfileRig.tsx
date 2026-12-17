import type { JSX } from "preact";
import { useSignal, useSignalEffect } from "@preact/signals";
import type { RefObject } from "preact";
import { headerCondensed } from "@features/shell/core/migrating-header.ts";
import { Button } from "@projective/ui/fields";
import { ActionCelebration, Popover, Tooltip } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import type { PublicCallOffer } from "@projective/types/scheduling";
import { AddToProjectMenu } from "./hire/AddToProjectMenu.tsx";
import { HireMenu } from "./hire/HireMenu.tsx";
import { ProfileMoreMenu } from "./ProfileMoreMenu.tsx";
import type { ProfileBlockFacts } from "@features/blocks/types/blocks-types.ts";
import { type HireProject, messageReachable, rigFills, rigFor } from "../core/profile-model.ts";
import {
	gate,
	isFollowing as followsNow,
	noteOpener,
	openMessage,
	openWizard,
	pickConsultation,
	pickProject,
	pickService,
	type RigViewer,
	shareProfile,
	toggleFollow,
} from "../core/rig-actions.ts";
import { addMenuOpen, followCelebrating, hireMenuOpen, rigStatus } from "../core/profile-state.ts";
import type { ProfileView, ServiceItem } from "../types/profile-types.ts";

/**
 * ProfileRig — the profile's action rig, rendered in TWO places from one component: the hero, and
 * the sticky header band that takes the rig over once the hero's controls have scrolled away. The
 * two differ only in size (`variant`); what each control DOES lives in `core/rig-actions.ts`, and
 * the flows they open — the service modal, the assignment modal, the consultation and the wizard —
 * are mounted once, by the hero, on the shared signals in `core/profile-state.ts`.
 *
 * Which controls render is `rigFor`'s decision (root CLAUDE.md §8 Decision #108): a SELLER leads
 * with **Hire** and **Add to project** with Message + Follow as icon-only secondaries — a team's
 * Message reaching its owner, and a member who may edit a TEAM seeing **Manage team** (a tier-4 link
 * to its console) in Hire's place (Teams P1); a client or enterprise BUYER sees Message + Follow as
 * text; a BUSINESS (Decision #244) leads with a filled **Message** that reaches its owner, Follow
 * icon-only beside it, and a member who may edit it sees **Manage business** (a link to its console)
 * where Message would be; the OWNER sees Settings + Share. Fills follow the Button Interaction Matrix
 * (DESIGN_SYSTEM §B.8.1 / §D.7.7, Decision #183):
 * Hire and a business's Message are the teal brand pill on its white ink, Add to project the
 * monochrome inverted pill wherever it renders, every other control neutral outlined. Hire renders
 * for a guest (a listing's preview is public) but its PRESS opens the sign-in prompt in place of the
 * listings popover; Add to project is withheld from a guest outright, because its rows are the
 * viewer's own projects.
 *
 * Both conversion controls open a POPOVER at the button — never a scroll to the Services row — and
 * the popover's rows write to the shared flow signals, so a row picked in the band's popover opens
 * exactly the modal a row picked in the hero's would.
 *
 * # An open popover follows the rig that is on screen
 *
 * The open state of each popover is ONE shared signal (`hireMenuOpen` ⁄ `addMenuOpen`), and each
 * rig presents it only while it is the page's active rig — the hero's until the band has revealed
 * (`headerCondensed`), the band's after. A `Popover` re-anchors on every scroll, so left alone the
 * hero's panel would ride its button up under the sticky header and sit there over the content the
 * reader scrolled to; instead the hero's instance closes the moment the band takes over and the
 * band's opens at ITS button, in the same frame the band reveals, and the reverse on the way back.
 * Each rig keeps a local mirror for its own `Popover` (a controlled signal the popover may write)
 * and forwards a user-driven change to the shared one; a change the mirror made itself is not a
 * user's dismissal and is never forwarded.
 */
export interface ProfileRigProps {
	profile: ProfileView;
	/** Whether the viewer owns this profile (swaps the rig for Settings + Share). */
	canEdit: boolean;
	/**
	 * The owner PREVIEWING their own profile: the visitor's rig renders, and a press explains what it
	 * does for visitors instead of acting (`core/rig-actions.ts` `gate`).
	 */
	preview?: boolean;
	/** Whether the viewer is signed in — a guest's account-bound presses open the sign-in prompt. */
	authed: boolean;
	/**
	 * The viewer is a restricted (13–17) account (Decision #192): Hire and Add-to-project are left
	 * out, because both lead only to buying.
	 */
	restricted?: boolean;
	/** The seller's active listings — the Hire popover's rows. */
	services: ServiceItem[];
	/** The seller's LIVE call offer, or `null` when they take no calls — the popover's footer row. */
	consultation: PublicCallOffer | null;
	/** The VIEWER's open projects — the Add-to-project popover's rows. `[]` for a guest. */
	hireProjects: HireProject[];
	/**
	 * The person and the viewer's own block on them, for the rig's overflow menu (Report · Block,
	 * Decision #749); `null` where it renders none: a guest, the owner, a team's or business's page.
	 */
	block?: ProfileBlockFacts | null;
	/** `hero` — the full-size rig with the live region; `band` — the condensed header's compact rig. */
	variant: "hero" | "band";
	/** Extra class on the rig's root (the hero's `pf-hero__actions`, the band's `pf-band__actions`). */
	class?: string;
}

/** The modifier a team's Manage team link carries, so the band can fold it to its glyph. */
const FOLD_CLASS = " pf-rig__cta--manage";

export function ProfileRig(props: ProfileRigProps): JSX.Element {
	const { profile, canEdit, authed, services, consultation, hireProjects, variant } = props;
	const viewer: RigViewer = {
		authed,
		name: profile.name,
		handle: profile.handle,
		preview: props.preview,
		follows: profile.viewer?.follows,
	};
	const compact = variant === "band";
	const size = compact ? "sm" : "md";
	/**
	 * The two popovers' open states, as THIS rig's `Popover`s see them: the shared fact, gated on
	 * this rig being the active one. Controlled, so picking a row can close them.
	 */
	const hireOpen = useSignal(false);
	const addOpen = useSignal(false);
	useSignalEffect(() => {
		const mine = (headerCondensed.value ? "band" : "hero") === variant;
		hireOpen.value = hireMenuOpen.value && mine;
		addOpen.value = addMenuOpen.value && mine;
	});
	/** A user's open ⁄ dismiss on this rig's popover becomes the shared fact. */
	function forward(shared: { value: boolean }): (open: boolean) => void {
		return (open) => {
			const mine = (headerCondensed.peek() ? "band" : "hero") === variant;
			if (mine) shared.value = open;
		};
	}

	const rig = rigFor(profile.kind, {
		hasServices: services.length > 0,
		offersConsultation: consultation !== null,
		authed,
		restricted: props.restricted,
		manages: !!profile.workspace?.consoleHref,
		messageable: messageReachable(profile),
	});
	/**
	 * The filled controls this rig draws — Hire, Add to project, a business's Message — and ONLY these:
	 * every fill below is gated on this set, so the one-fill rule `rigFills` is tested against is the
	 * one the page renders (Button matrix §B.8.1, Decision #183 flag (a)).
	 */
	const fills = new Set(rigFills(rig));
	const isFollowing = followsNow(viewer);
	const celebrating = followCelebrating.value;
	const followLabel = isFollowing ? `Following ${profile.name}` : `Follow ${profile.name}`;
	const followText = isFollowing ? "Following" : "Follow";
	const filled =
		`ui-button ui-button--primary ui-button--filled ui-button--size-${size} ui-button--rounded`;
	const outlined =
		`ui-button ui-button--neutral ui-button--outlined ui-button--size-${size} ui-button--rounded`;

	/** Who a Message reaches when it is not the profile itself — a team's or business's owner. */
	const recipient = profile.messageTo;

	/**
	 * The icon-only Message — the seller rig's compact secondary. On a team it opens the DM with the
	 * team's owner (`messageTo`), and it is withheld when the read names none (`rig.message`).
	 */
	const messageIcon = rig.message && (
		<Tooltip content="Message" placement="bottom">
			<Button
				rounded
				iconOnly
				size={size}
				severity="neutral"
				variant="outlined"
				class="pf-rig__cta pf-rig__cta--neutral pf-rig__cta--icon"
				aria-label={recipient
					? `Message ${recipient.name} at ${profile.name}`
					: `Message ${profile.name}`}
				icon={<Icon name="message" size="sm" />}
				onClick={() => openMessage(viewer)}
			/>
		</Tooltip>
	);

	/** The icon-only Follow — the seller's and the business's tier-4 secondary. */
	const followIcon = (
		<ActionCelebration active={celebrating} tone="neutral">
			<Tooltip content={followText} placement="bottom">
				<Button
					rounded
					iconOnly
					size={size}
					severity="neutral"
					variant="outlined"
					class="pf-rig__cta pf-rig__cta--neutral pf-rig__cta--icon pf-rig__cta--follow"
					aria-label={followLabel}
					aria-pressed={isFollowing}
					icon={<Icon name={isFollowing ? "check" : "user-plus"} size="sm" />}
					onClick={() => toggleFollow(viewer)}
				/>
			</Tooltip>
		</ActionCelebration>
	);

	/**
	 * The console link for a workspace's editor — "Manage business" in a business's Message slot,
	 * "Manage team" in a team's Hire slot (Teams P1). Tier 4: a utility link, never a fill.
	 *
	 * A team's link (`fold`) shares its row with Add to project and the icon pair, and is twice Hire's
	 * width, so below the phone cusp one control in each rig gives up its words: the band folds Manage
	 * team to its glyph (profile-band.css), the hero folds Add to project (profile-hero.css, keyed on
	 * the root's `data-lead`) and keeps "Manage team" — the words the owner header's preview note
	 * names. The glyph is drawn in the band only, and the label it may lose is restated as the
	 * accessible name.
	 */
	const consoleHref = profile.workspace?.consoleHref ?? null;
	const manageLink = (label: string, fold = false) =>
		consoleHref
			? (
				<a
					class={`${outlined} pf-rig__cta pf-rig__cta--neutral${fold ? FOLD_CLASS : ""}`}
					href={consoleHref}
					aria-label={fold && compact ? label : undefined}
				>
					{fold && compact && (
						<span class="ui-button__icon">
							<Icon name="settings" size="sm" aria-hidden />
						</span>
					)}
					<span class="ui-button__label">{label}</span>
				</a>
			)
			: null;

	/**
	 * The business rig's lead (BP1): Message as the one filled control — Hire's tier-3 teal pill,
	 * because it is the only way in — or, for a member who may edit the business, a tier-4 link to
	 * its console in Message's place. Nothing at all when the read names no owner for Message to
	 * reach (`primary: "none"`): Follow then stands alone.
	 */
	const businessLead = rig.primary === "manage" && consoleHref
		? manageLink("Manage business")
		: fills.has("message") && recipient
		? (
			<Button
				rounded
				size={size}
				severity="primary"
				variant="filled"
				class="pf-rig__cta pf-rig__cta--message"
				aria-label={`Message ${recipient.name} at ${profile.name}`}
				onClick={() => openMessage(viewer)}
			>
				Message
			</Button>
		)
		: null;

	/** Picking a row closes the popover it was picked in — for BOTH rigs — then opens the flow. */
	function pick<A extends unknown[]>(
		shared: { value: boolean },
		act: (...args: A) => void,
	): (...args: A) => void {
		return (...args) => {
			shared.value = false;
			act(...args);
		};
	}

	return (
		<div
			class={`pf-rig pf-rig--${variant}${props.class ? ` ${props.class}` : ""}`}
			data-rig={canEdit ? "owner" : rig.layout}
			data-lead={canEdit ? undefined : rig.primary}
		>
			{canEdit
				? (
					<>
						<a class={`${outlined} pf-rig__cta pf-rig__cta--neutral`} href="/settings">
							<span class="ui-button__label">Settings</span>
						</a>
						<Button
							rounded
							size={size}
							severity="neutral"
							variant="outlined"
							class="pf-rig__cta pf-rig__cta--neutral"
							onClick={() => shareProfile(profile)}
						>
							Share
						</Button>
					</>
				)
				: rig.layout === "seller"
				? (
					<>
						{rig.primary === "manage" && manageLink("Manage team", true)}
						{fills.has("hire") && (
							<Popover
								open={hireOpen}
								onOpenChange={forward(hireMenuOpen)}
								placement="bottom-start"
								class="pf-hiremenu-pop"
								label={`Hire ${profile.name}`}
								trigger={(api) => (
									// A native element: `Button` is a plain function component, so a `ref` on it
									// never reaches the DOM node the popover has to measure.
									<button
										type="button"
										ref={api.ref as RefObject<HTMLButtonElement | null>}
										class={`${filled} pf-rig__cta pf-rig__cta--hire`}
										aria-haspopup="dialog"
										aria-expanded={api.expanded ? "true" : "false"}
										aria-controls={api.panelId}
										onClick={(e) => {
											if (gate(viewer, "hire")) return;
											noteOpener(e.currentTarget);
											api.toggle();
										}}
									>
										<span class="ui-button__label">Hire</span>
									</button>
								)}
							>
								<HireMenu
									services={services}
									consultation={consultation}
									sellerName={profile.name}
									onPickService={pick(hireMenuOpen, pickService)}
									onPickConsultation={pick(hireMenuOpen, pickConsultation)}
								/>
							</Popover>
						)}
						{fills.has("add") && (
							<Popover
								open={addOpen}
								onOpenChange={forward(addMenuOpen)}
								placement="bottom-start"
								class="pf-addmenu-pop"
								label={`Add ${profile.name} to a project`}
								trigger={(api) => (
									<button
										type="button"
										ref={api.ref as RefObject<HTMLButtonElement | null>}
										class={`${filled} pf-rig__cta pf-rig__cta--mono pf-rig__cta--add`}
										// The visible label, restated: the band folds this control to its glyph on a
										// phone, and the name must survive the fold.
										aria-label="Add to project"
										aria-haspopup="dialog"
										aria-expanded={api.expanded ? "true" : "false"}
										aria-controls={api.panelId}
										onClick={(e) => {
											if (gate(viewer, "hire")) return;
											noteOpener(e.currentTarget);
											api.toggle();
										}}
									>
										<span class="ui-button__icon">
											<Icon name="plus" size="sm" aria-hidden />
										</span>
										<span class="ui-button__label">Add to project</span>
									</button>
								)}
							>
								<AddToProjectMenu
									projects={hireProjects}
									sellerName={profile.name}
									onPickProject={pick(addMenuOpen, pickProject)}
									onCreate={pick(addMenuOpen, () => openWizard(viewer))}
								/>
							</Popover>
						)}
						{messageIcon}
						{followIcon}
					</>
				)
				: rig.layout === "business"
				? (
					<>
						{businessLead}
						{followIcon}
					</>
				)
				: (
					<>
						<Button
							rounded
							size={size}
							severity="neutral"
							variant="outlined"
							class="pf-rig__cta pf-rig__cta--neutral"
							onClick={() => openMessage(viewer)}
						>
							Message
						</Button>
						<ActionCelebration active={celebrating} tone="neutral">
							<Button
								rounded
								size={size}
								severity="neutral"
								variant="outlined"
								class="pf-rig__cta pf-rig__cta--neutral pf-rig__cta--follow"
								aria-pressed={isFollowing}
								aria-label={followLabel}
								icon={isFollowing ? <Icon name="check" size="sm" /> : undefined}
								onClick={() => toggleFollow(viewer)}
							>
								{followText}
							</Button>
						</ActionCelebration>
					</>
				)}
			{!canEdit && !props.preview && props.block && profile.userId && (
				<ProfileMoreMenu block={props.block} userId={profile.userId} size={size} />
			)}
			{
				/* ONE live region for both rigs — the hero's. A second `role="status"` in the band
				   would read every acknowledgement twice. */
			}
			{variant === "hero" && (
				<p
					class={rigStatus.value ? "pf-rig__status" : "pf-rig__status ui-visually-hidden"}
					role="status"
					aria-live="polite"
				>
					{rigStatus.value}
				</p>
			)}
		</div>
	);
}
