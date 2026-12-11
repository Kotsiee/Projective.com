import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { Avatar, StatusDot, TrustAdornments, VerificationStampBadge } from "@projective/ui/display";
import { Toast, Tooltip, useToast } from "@projective/ui/feedback";
import { statusAt, statusSentence } from "@features/shell/core/account-setup.ts";
import { myPresence } from "@features/shell/core/presence-state.ts";
import type { PublicCallOffer } from "@projective/types/scheduling";
import SignInPrompt from "@features/auth/islands/SignInPrompt.island.tsx";
import { MigratingBack } from "@features/shell/components/MigratingBack.tsx";
import { EXPLORE_FALLBACK } from "@features/explore/core/explore-history.ts";
// The service modal's preview renders the `/view` page's own parts and the booking modals reuse its
// date rail + slot picker, so both sheets must ride THIS island's bundle (§C.1 — a sheet reached only
// through a server component never ships). `explore.css` carries the `.ex-status` rules the seller
// line's earned signals render with.
import "@features/explore/styles/explore.css";
import "@features/view/styles/entity-view.css";
import "@features/view/styles/service-booking.css";
import "../styles/profile.css";
import "../styles/profile-hire.css";
import { AvatarLightbox } from "../components/AvatarLightbox.tsx";
import { OwnerAvatarEdit } from "../components/OwnerAvatarEdit.tsx";
import { InlineEditBlock } from "../components/edit/OwnerBlock.tsx";
import { NameEditor } from "../components/edit/NameEditor.tsx";
import { ShowcaseEditor } from "../components/edit/ShowcaseEditor.tsx";
import { canEditBlock, type OwnerEdit } from "../core/owner-edit.ts";
import { liveProfile, ownerModel, refreshOwnerView } from "../core/owner-store.ts";
import { useOwnerAnchor } from "../hooks/useOwnerAnchor.ts";
import { useOwnerModel } from "../hooks/useOwnerModel.ts";
import type { ProfileEditModel, ShowcaseSlot } from "@projective/types/profile";
import { ProfileMetrics } from "../components/ProfileMetrics.tsx";
import { ProfileRig } from "../components/ProfileRig.tsx";
import { ProfileShowcase } from "../components/ProfileShowcase.tsx";
import { ConnectionsDialog } from "../components/ConnectionsDialog.tsx";
import type { FollowDirection } from "@projective/types/profile";
import { ENTITY_META } from "../components/profile-glyphs.tsx";
import { adornmentItems, shownAdornments } from "../core/trust-signals.ts";
import { useTrustSignalOverride } from "../hooks/useTrustSignalOverride.ts";
import { useReliabilityHistoryOverride } from "../hooks/useReliabilityHistoryOverride.ts";
import ConsultationModal from "../components/hire/ConsultationModal.tsx";
import { ProjectCreateModal } from "@features/projects/components/ProjectCreateModal.tsx";
import ProjectAssignModal from "../components/hire/ProjectAssignModal.tsx";
import ServiceDetailModal from "../components/hire/ServiceDetailModal.tsx";
import { type EstimatedSpend, type HireProject, isSellerKind } from "../core/profile-model.ts";
import { announce, NOTE_TTL_MS } from "../core/rig-actions.ts";
import {
	addMenuOpen,
	consultOpen,
	followerCount,
	hireMenuOpen,
	isOwnerEditing,
	pickedProject,
	pickedService,
	wizardOpen,
} from "../core/profile-state.ts";
import { useMigratingHeader } from "@features/shell/hooks/useMigratingHeader.ts";
import { useReducedMotion } from "../hooks/useReducedMotion.ts";
import { useReturnFocus } from "../hooks/useReturnFocus.ts";
import type { ProfileView, ServiceItem } from "../types/profile-types.ts";
import { settingsOf } from "@projective/types/profile";
import ProfileMessagePopover from "./ProfileMessagePopover.island.tsx";
import type { ProfileBlockFacts } from "@features/blocks/types/blocks-types.ts";
import { kindFallbackImage } from "@web/components/UserAvatar.tsx";

/**
 * ProfileHero — the split hero of the `/[handle]` profile: the identity column (the contextual Back
 * control · 72px avatar · name + trust crest · `@handle` and entity kind · the action rig · the
 * inline metrics strip) beside the showcase frame, which is simply absent — no placeholder — when
 * the profile has no showreel or cover.
 *
 * # The rig (root CLAUDE.md §8 Decision #108) is shared, and the flows are mounted HERE
 *
 * The controls are the {@link ProfileRig} — the same component the sticky header band renders once
 * the hero has scrolled away — and what they do lives in `core/rig-actions.ts`. This island is
 * where the flows those controls open are MOUNTED, exactly once: the {@link ServiceDetailModal}, the
 * {@link ProjectAssignModal}, the {@link ConsultationModal} and the {@link ProjectCreateModal} all
 * open on the shared signals in `core/profile-state.ts`, so a Hire row picked in the band's popover
 * opens the same modal a row picked here does, with no second copy of the buyer's inputs.
 *
 * # The scroll probe lives on the rig
 *
 * The shell's shared `useMigratingHeader` watches the action row: the moment its bottom edge scrolls
 * under the line the header band pins to, the band reveals with the same identity and the same rig —
 * so the controls the reader just lost come back where they went, and the two copies of the filled
 * Hire are never on screen together (§B.8.2, mutually exclusive by render condition). The same write
 * withdraws the hero's Back control as the band's copy enters (`MigratingBack`), so there is one way
 * out at every scroll position — the rule the entity view runs on its hero.
 *
 * # A guest is intercepted, not bounced
 *
 * Hire, Follow, Message and every modal primary are claims on the reader's own account. For a
 * signed-out visitor they open the {@link SignInPrompt} — the standard `/login` ⁄ `/join` flow
 * with a `redirectTo` back to this profile — rather than navigating away from the page they were
 * reading. Hire itself still RENDERS for a guest (a control that only appears after signing in is
 * one a guest never learns exists), but its press opens the prompt in place of the listings
 * popover; the modals a member reaches through that popover gate their own primaries the same way.
 *
 * # The owner has two modes (Decision #689)
 *
 * **Edit mode** (the owner's default) is the page with its blocks editable where they stand
 * (Decision #439) and WITHOUT the visitor's rig — Hire, Add to project, Message and Follow are a
 * visitor's controls, and an owner editing their page has no use for them: the photo is
 * {@link OwnerAvatarEdit}, whose hover overlay opens the File Picker in avatar mode; the name's pencil
 * swaps it for the {@link NameEditor}; the showcase column IS the {@link ShowcaseEditor}'s six-slot
 * grid, standing ready with no pencil to press first (Decision #688). **Visitor preview** (the owner bar's eye
 * toggle, `?preview=1`) is the page exactly as a visitor reads it: no pencils, no stubs, and the rig
 * back, its presses explaining what they do rather than acting on the owner's own account
 * (`preview`, `core/rig-actions.ts`). The mode is `isOwnerEditing` (`core/profile-state.ts`).
 *
 * The owner's way back is the owner bar's, above the page, so this column carries no Back of its own
 * for them.
 *
 * # The full-size photo is the owner's to offer
 *
 * When the owner has allowed it (`settings.allowAvatarExpand`), the avatar is a button that opens
 * the {@link AvatarLightbox} at the photo's large rendition; otherwise it is a plain image — no
 * dead control implying a larger picture exists.
 */
export interface ProfileHeroProps {
	profile: ProfileView;
	/**
	 * The OWNER is previewing their own profile: the page renders as a visitor's, and the visitor's
	 * controls explain themselves instead of acting.
	 */
	preview: boolean;
	/** Whether the viewer is signed in — a guest's account-bound presses open the sign-in prompt. */
	authed: boolean;
	/**
	 * Whether the sign-in prompt offers Enterprise SSO, resolved by the layout (`isSsoEnabled`;
	 * Decision #336, ruling S7 (b)). Absent: hidden.
	 */
	ssoEnabled?: boolean;
	/**
	 * The viewer is a restricted (13–17) account (Decision #192): Hire and Add-to-project are left
	 * out, because both lead only to buying.
	 */
	/**
	 * The person and the viewer's own block on them, for the rig's overflow menu (Report · Block,
	 * Decision #749); `null` where it renders none: a guest, the owner, a team's or business's page.
	 */
	block?: ProfileBlockFacts | null;
	restricted?: boolean;
	/** The seller's active listings — the Hire popover's rows. */
	services: ServiceItem[];
	/** The seller's public call offer, or `null` when they take no calls — the popover's footer row. */
	consultation: PublicCallOffer | null;
	/** The estimated spend floor across those listings, for the metrics strip. */
	spend: EstimatedSpend | null;
	/** The VIEWER's open projects — the Add-to-project popover's rows. `[]` for a guest. */
	hireProjects: HireProject[];
	/** The viewer's resolved money context — what a project created here is seeded in. */
	defaultCurrency: string;
	/** The viewer's active workspace id → a created project's `scopeId`. */
	scopeId: string;
	/** What the owner may edit here (`core/owner-edit.ts`); `null` for a visitor. */
	ownerEdit?: OwnerEdit | null;
	/** The owner's stored edit model; `null` for a visitor. */
	ownerModel?: ProfileEditModel | null;
	/**
	 * Where the hero is mounted (ruling R1 of Decision #713). `page`, the default, is the `/[handle]`
	 * hero. `console` is the team ⁄ business console's Profile tab (`ConsoleProfileHost`), which hosts
	 * the owner's block editors and nothing else — the mark, the name and the showcase — with no
	 * handle line, trust marks, rig, metrics or connections list, and no scroll probe (the console
	 * registers no sticky band for it to reveal). The name is a second-level heading there, under the
	 * console's own.
	 */
	host?: "page" | "console";
}

export default function ProfileHero(props: ProfileHeroProps): JSX.Element {
	const { preview, authed, services, spend, hireProjects, defaultCurrency, scopeId } = props;
	/** The console's Profile tab: the owner's editors only (ruling R1 of Decision #713). */
	const consoleHost = props.host === "console";
	/** The name is the page's heading on `/[handle]`, and a section's under the console's own. */
	const NameTag = consoleHost ? "h2" : "h1";
	/** The owner's page redraws from the re-read projection after an edit; a visitor's never changes. */
	const profile = props.profile.viewer?.isOwner === true ? liveProfile(props.profile) : props.profile;
	const avatar = profile.avatar;
	const showcase = profile.showcase;
	const bareHandle = profile.handle.replace(/^@+/, "");
	/** The full-size photo, when the owner offers it and there is one to show. */
	const expandable = settingsOf(profile).allowAvatarExpand && !!profile.avatarFull && !!avatar;
	/** The database's verdict, never the chrome token: only the owner gets the photo's edit control. */
	const owner = profile.viewer?.isOwner === true;
	const lightboxOpen = useSignal(false);
	/**
	 * The person's status on their avatar (Decision #701): only when the read carries it — the owner
	 * always, a visitor only while it is shown (the read omits a hidden one, and a minor's). The owner's
	 * page follows the shared store, so a change made in the header redraws here too.
	 */
	const presenceDoc = owner
		? (myPresence.value ?? profile.presence ?? null)
		: (profile.presence ?? null);
	const status = presenceDoc ? statusAt(profile.hours ?? null, presenceDoc, Date.now()) : null;
	const statusText = status ? statusSentence(status) : null;
	/** The followers / following list, opened from the counts on the meta line. */
	const connectionsOpen = useSignal(false);
	const connections = useSignal<FollowDirection>("followers");
	const followers = followerCount.value ?? profile.followers;
	/** Only a person follows, so only a person's profile has a following list. */
	const person = profile.kind === "freelancer" || profile.kind === "client";
	function showConnections(direction: FollowDirection): void {
		connections.value = direction;
		connectionsOpen.value = true;
	}
	/**
	 * The toast stack the assignment flow reports into. Mounted lazily and only when no other island
	 * has put one up: every `<Toast>` renders the SAME module-level list, so a second stack at another
	 * anchor would draw every toast twice (the `ProjectNoticeHost` precedent).
	 */
	const toastMounted = useSignal(false);
	const toast = useToast();
	const consultation = props.consultation;
	const rigHost = useRef<HTMLDivElement>(null);
	const model = useOwnerModel(props.ownerModel ?? null);
	const editHandle = props.ownerEdit?.handle ?? profile.handle;
	/** Edit mode (Decision #689): the owner's controls show; Visitor preview hides every one. */
	const editMode = isOwnerEditing(props.ownerEdit);
	const canName = editMode && !!model && canEditBlock(props.ownerEdit, "basics");
	const canShowcase = editMode && !!model && canEditBlock(props.ownerEdit, "showcase");
	const nameEditing = useSignal(false);
	useOwnerAnchor("basics", () => (nameEditing.value = true), canName);
	// The showcase editor already stands in Edit mode; the anchor only brings it into view.
	useOwnerAnchor("showcase", () => undefined, canShowcase);

	/** A showcase write landed: keep the stored model current and re-read the hero's showcase. */
	function onShowcaseChanged(slots: ShowcaseSlot[]): void {
		const stored = ownerModel.peek();
		if (stored) ownerModel.value = { ...stored, showcase: slots };
		void refreshOwnerView(editHandle);
	}

	/**
	 * Focus RETURN for the four flows: when the one in progress closes and focus has fallen to
	 * `<body>`, hand it back to the rig control — in the hero or in the band — that opened the
	 * popover it started from.
	 */
	const hireFlowOpen = pickedService.value !== null || consultOpen.value;
	const addFlowOpen = pickedProject.value !== null || wizardOpen.value;
	useReturnFocus(hireFlowOpen);
	useReturnFocus(addFlowOpen);

	// The band's probe watches the action row itself.
	useMigratingHeader(rigHost);

	const reduced = useReducedMotion();

	// The shared flow signals are module-level; leaving the page must not strand a modal open for
	// the next profile this tab renders.
	useEffect(() => () => {
		pickedService.value = null;
		pickedProject.value = null;
		consultOpen.value = false;
		wizardOpen.value = false;
		hireMenuOpen.value = false;
		addMenuOpen.value = false;
	}, []);

	// `?add=1` — a business bench's Add to project (the Talent module, Decision #241) lands here with
	// this popover open: the re-hire is this page's own picker, not a second one. An instruction, not
	// page state, so it is stripped on read and a reload or Back does not reopen it. Opened only where
	// the rig renders Add to project for this viewer (`rigFor`), and never for the owner's preview.
	useEffect(() => {
		try {
			const url = new URL(globalThis.location.href);
			if (url.searchParams.get("add") !== "1") return;
			url.searchParams.delete("add");
			globalThis.history?.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
			if (isSellerKind(profile.kind) && authed && !props.restricted && !owner && !preview) {
				addMenuOpen.value = true;
			}
		} catch { /* no `location` — non-fatal, the page simply opens without the popover */ }
	}, []);

	/**
	 * A minted draft — leave for its Stage-2 workspace by **slug**, the only address that routes
	 * (Decision #88). A full navigation rather than a client-side push: the destination is a different
	 * shell with a different lane, and nothing on this page survives the move.
	 */
	function openCreatedProject(slug: string): void {
		wizardOpen.value = false;
		try {
			globalThis.location.assign(`/projects/${slug}`);
		} catch { /* no `location` — non-fatal, the modal simply closes */ }
	}

	function ensureToastStack(): void {
		if (!toastMounted.value && !document.querySelector(".ui-toast")) toastMounted.value = true;
	}

	/*
	 * The assignment's outcome is a TOAST, not the rig's status line: the modal has already closed,
	 * so the reader's eye is nowhere in particular, and a toast row carries its own `role="status"`
	 * — saying it on the rig's live region as well would announce it twice.
	 */
	function onAssigned(project: HireProject, placeholder: boolean): void {
		ensureToastStack();
		toast.show({
			severity: "success",
			summary: placeholder ? "Assignment staged" : "Invitation sent successfully",
			detail: placeholder
				? `${profile.name} is staged on ${project.title} — priced when you publish.`
				: `${profile.name} has been invited to ${project.title}.`,
			life: 5000,
		});
	}

	function onAssignFailed(message: string): void {
		ensureToastStack();
		toast.show({
			severity: "danger",
			summary: "Invitation not sent",
			detail: message,
			life: 7000,
		});
	}

	const seller = !preview && isSellerKind(profile.kind);
	const trustOverride = useTrustSignalOverride();
	const reliabilityHistory = useReliabilityHistoryOverride();
	const stamp = trustOverride.stamp === "auto" ? profile.verificationStamp : trustOverride.stamp;
	const adornments = isSellerKind(profile.kind)
		? adornmentItems(shownAdornments(profile.adornments, trustOverride.adornments))
		: [];
	const nameHeading = (
		<NameTag class="pf-hero__name">
			<span class="pf-hero__nametext">{profile.name}</span>
			<VerificationStampBadge stamp={stamp} size="md" class="pf-hero__crest" />
		</NameTag>
	);
	const showcaseColumn = canShowcase || !!showcase;

	return (
		<>
			<header class="pf-hero" data-showcase={showcaseColumn ? "true" : "false"}>
				<div class="pf-hero__id">
					{
						/* The breadcrumb position: the way back into the Explore tree, above the
					    identity. A real anchor to `/explore` until hydration, then to the exact page
					    the visitor came from (their search, filters intact). */
					}
					{!owner && (
						<MigratingBack
							placement="page"
							fallback={EXPLORE_FALLBACK}
							fallbackLabel="Back to Explore"
							class="pf-hero__back"
						/>
					)}

					<div class="pf-hero__avatarwrap">
						{owner && editMode
							? (
								<OwnerAvatarEdit
									handle={bareHandle}
									name={profile.name}
									image={avatar || undefined}
									placeholder={profile.avatarPlaceholder}
									fallbackImage={kindFallbackImage(profile.kind)}
									avatarUserId={profile.owner?.type === "user" ? profile.userId : null}
									size={72}
									class="pf-hero__avatar"
								/>
							)
							: expandable
							? (
								<button
									type="button"
									class="pf-hero__avatarbtn pf-hero__avatarbtn--expand"
									aria-label={`View ${profile.name}'s profile photo`}
									aria-haspopup="dialog"
									aria-expanded={lightboxOpen.value ? "true" : "false"}
									onClick={() => (lightboxOpen.value = true)}
								>
									<Avatar
										image={avatar}
										fallbackImage={kindFallbackImage(profile.kind)}
										placeholder={profile.avatarPlaceholder}
										label={profile.name}
										size={72}
										shape="circle"
										class="pf-hero__avatar"
									/>
								</button>
							)
							: (
								<Avatar
									image={avatar}
									fallbackImage={kindFallbackImage(profile.kind)}
									placeholder={profile.avatarPlaceholder}
									label={profile.name}
									size={72}
									shape="circle"
									class="pf-hero__avatar"
								/>
							)}
						{status && statusText
							? (
								<span class="pf-hero__status">
									<Tooltip content={statusText} placement="bottom-start" density="compact">
										<StatusDot
											status={status.tone}
											size="md"
											cutout
											label={`Status: ${statusText}`}
										/>
									</Tooltip>
								</span>
							)
							: null}
					</div>

					{canName && model
						? (
							<InlineEditBlock
								anchor="basics"
								class="pf-hero__namerow"
								label="your name"
								editing={nameEditing}
								view={nameHeading}
								stub=""
								editor={() => (
									<>
										<NameTag class="ui-visually-hidden">{profile.name}</NameTag>
										<NameEditor
											handle={editHandle}
											profile={profile}
											model={model}
											close={() => (nameEditing.value = false)}
										/>
									</>
								)}
							/>
						)
						: nameHeading}

					{
						/* The console hosts the editors only: the reader's line, the trust marks, the
					    rig and the metrics are the page's (ruling R1 of Decision #713). Leaving the rig's
					    slot unrendered there also leaves the band's scroll probe with nothing to watch. */
					}
					{!consoleHost && (
						<>
							<p class="pf-hero__meta">
								<span class="pf-hero__handle">{profile.handle}</span>
								<span class="pf-hero__dot" aria-hidden="true">·</span>
								<span>{ENTITY_META[profile.kind].label}</span>
								<span class="pf-hero__dot" aria-hidden="true">·</span>
								<button
									type="button"
									class="pf-hero__count"
									onClick={() => showConnections("followers")}
								>
									{followers} {followers === 1 ? "follower" : "followers"}
								</button>
								{person && (
									<>
										<span class="pf-hero__dot" aria-hidden="true">·</span>
										<button
											type="button"
											class="pf-hero__count"
											onClick={() => showConnections("following")}
										>
											{profile.following} following
										</button>
									</>
								)}
							</p>

							<TrustAdornments items={adornments} class="pf-hero__trust" />

							{
								/* The probe's subject is the wrapper, not the rig: the rig renders its own root and
							    a ref on a function component never reaches a DOM node. */
							}
							<div ref={rigHost} class="pf-hero__rigslot">
								{
									/* The visitor's controls — absent while the owner edits (Decision #689). */
								}
								{!editMode && (
									<ProfileRig
										profile={profile}
										canEdit={false}
										preview={preview}
										authed={authed}
										restricted={props.restricted}
										services={services}
										block={props.block ?? null}
										consultation={consultation}
										hireProjects={hireProjects}
										variant="hero"
										class="pf-hero__actions"
									/>
								)}
							</div>

							<ProfileMetrics profile={profile} spend={spend} history={reliabilityHistory} />
						</>
					)}
				</div>

				{canShowcase && model
					? (
						<div id="showcase" class="pf-hero__showcase pf-hero__showcase--editing">
							<ShowcaseEditor
								handle={editHandle}
								initial={model.showcase}
								onChanged={onShowcaseChanged}
							/>
						</div>
					)
					: showcase && (
						<div class="pf-hero__showcase">
							<ProfileShowcase showcase={showcase} name={profile.name} reduced={reduced} />
						</div>
					)}
			</header>

			{!consoleHost && (
				<ConnectionsDialog
					open={connectionsOpen}
					direction={connections.value}
					handle={profile.handle}
					name={profile.name}
				/>
			)}
			{!preview && authed && <ProfileMessagePopover profile={profile} />}
			{seller && (
				<>
					<ServiceDetailModal
						service={pickedService}
						handle={profile.handle}
						sellerName={profile.name}
						authed={authed}
						onNotice={(text) => announce(text, NOTE_TTL_MS)}
					/>
					<ProjectAssignModal
						project={pickedProject}
						seller={{ name: profile.name, handle: profile.handle }}
						intake={profile.hireIntake ?? []}
						onAssigned={onAssigned}
						onFailed={onAssignFailed}
					/>
					{toastMounted.value && <Toast position="bottom-center" />}
					{consultation && (
						<ConsultationModal
							open={consultOpen}
							handle={bareHandle}
							sellerName={profile.name}
							offer={consultation}
							authed={authed}
							onNotice={(text) => announce(text, NOTE_TTL_MS)}
						/>
					)}
					{authed && (
						/*
						 * The SAME modal `/projects` mints from — one component, one payload, one set of
						 * refusals — paced as TWO STEPS here and one screen there.
						 *
						 * The pacing is not a style choice. The lane opens this from a create menu that has
						 * already named a type, so its reader arrives with that decision made; a reader on a
						 * seller's page has made no such decision, and which of the three kinds of engagement
						 * this is changes what the name, the brief and every later setting mean. So the type
						 * gets a screen of its own, with room for the sentence that distinguishes it, and the
						 * details follow.
						 *
						 * What it must NOT be is a second implementation. That is what shipped before, and the
						 * two surfaces drifted into disagreeing about what a Task is: the profile wizard had
						 * one and the lane did not, so the same product arrived in two shapes depending on
						 * which page the client happened to start from.
						 *
						 * The seller is SENT, not just shown (Decision #195): once the draft exists the
						 * service invites them through the same hire path as Add-to-project, staged until
						 * the client publishes. A refused invite keeps the draft and the modal says why.
						 */
						<ProjectCreateModal
							open={wizardOpen.value}
							flow="stepped"
							// Read only as the Back-focus fallback: `stepped` opens with nothing chosen.
							initialType="pipeline"
							defaultCurrency={defaultCurrency}
							scopeId={scopeId}
							seller={{
								name: profile.name,
								handle: profile.handle,
								avatar: profile.avatar,
							}}
							onClose={() => (wizardOpen.value = false)}
							onCreated={openCreatedProject}
						/>
					)}
				</>
			)}
			{!authed && <SignInPrompt ssoEnabled={props.ssoEnabled ?? false} />}
			{expandable && profile.avatarFull && (
				<AvatarLightbox
					open={lightboxOpen}
					src={profile.avatarFull}
					placeholder={profile.avatarPlaceholder}
					name={profile.name}
				/>
			)}
		</>
	);
}
