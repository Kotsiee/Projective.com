import type { JSX } from "preact";
import { useComputed, useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
// Reuse the project channel-header chrome (`.chan-*`) verbatim for a byte-identical look; the island
// import bundles it onto `/messages` routes (where the projects ChannelHeader island isn't mounted).
import "@web/features/projects/styles/channel-header.css";
import "../styles/conversation.css";
import { Avatar } from "@projective/ui/display";
import { Toast, Tooltip, useToast } from "@projective/ui/feedback";
import { MediaCropPicker } from "@web/features/files/components/media-crop/MediaCropPicker.tsx";
import { NARROW_PAGE_QUERY, TabStrip, useMediaQuery } from "@projective/ui/navigation";
import { MessagingIcon } from "../components/messaging-glyphs.tsx";
import {
	CONVERSATION_TABS,
	conversationFallbackImage,
	GROUP_PHOTO_FAILED_NOTICE,
} from "../core/conversation-model.ts";
import { MessagingService } from "../core/MessagingService.ts";
import { openPopout } from "../core/popout-state.ts";
import { openAddMembers } from "../core/messaging-state.ts";
import {
	CONTEXT_PANEL_INFLOW_QUERY,
	contextDrawerOpen,
	contextPanelDocked,
	toggleContextPanel,
} from "@web/features/shell/core/context-panel-state.ts";
import { muteOverrides, setConversationMuted } from "../core/conversation-overlays.ts";
import { toggleSaved } from "@features/saved/core/saved-state.ts";
import { ChatFindButton } from "@web/features/projects/components/ChatFindButton.tsx";
import { ChannelActionMenu } from "@web/features/projects/components/ChannelActionMenu.tsx";
import { ChannelHeaderActions } from "@web/features/projects/components/ChannelHeaderActions.tsx";
import type { ConversationDetail, GroupPhotoInput } from "../types/messaging-types.ts";

/**
 * ConversationHeader — the contextual header for a `/messages/[conversationId]` view, mounted into the
 * middle-nav frame's header band (the messaging counterpart of the project `ChannelHeader`; it shares
 * the `.chan-header` chrome for a byte-identical look). It STRICTLY MIRRORS the channel layout but with
 * ONLY the Chat · Files · Members tabs (task §2C). Its right-side actions (task §1 / §2): Star · a
 * **Pop Out Chat** button (opens the floating draggable popover) · a kebab (Mute · Add members ·
 * Copy link). On a one-to-one conversation's Chat tab a Details toggle opens the context panel.
 * On a phone the top bar names the conversation and holds its actions (§D.3), so the band is the tabs.
 * Dumb island: the star (the saved system, Decision #180) and the mute (`comms.set_dm_muted`, ruling
 * N3 (d)) are server state, drawn at once and rolled back with the server's reason when refused; the mute
 * reads the same overlay the inbox rows do (`conversation-overlays`), so the two never disagree.
 */

// #region Tab icons
const TAB_ICON: Record<string, JSX.Element> = {
	chat: <MessagingIcon name="chat" />,
	files: <MessagingIcon name="files" />,
	members: <MessagingIcon name="members" />,
};
// #endregion

export interface ConversationHeaderProps {
	detail: ConversationDetail;
	/** The conversation base path — `/messages/{conversationId}`. Tab hrefs hang off this. */
	base: string;
	/** The active view tab key. */
	activeTab: string;
}

export default function ConversationHeader(props: ConversationHeaderProps): JSX.Element {
	const { detail, base, activeTab } = props;
	const isStarred = useSignal(detail.starred);
	const isMuted = useComputed(() => muteOverrides.value[detail.id] ?? detail.muted);
	const copied = useSignal(false);
	const photoOpen = useSignal(false);
	const toastMounted = useSignal(false);
	const toast = useToast();
	const noticeSaid = useRef(false);
	const isGroup = detail.kind === "group";
	const hasDetails = detail.kind !== "group" && activeTab === "chat";
	const docked = useMediaQuery(CONTEXT_PANEL_INFLOW_QUERY);
	const narrow = useMediaQuery(NARROW_PAGE_QUERY);
	const detailsOpen = docked ? contextPanelDocked.value : contextDrawerOpen.value;

	// The one-shot `?notice=group-photo-failed` a just-created group opens with: say it once, then strip
	// it (`fClientNav: false`, so Back stays an ordinary navigation — the ProjectNoticeHost rule).
	useEffect(() => {
		if (noticeSaid.current) return;
		const params = new URLSearchParams(location.search);
		if (params.get("notice") !== GROUP_PHOTO_FAILED_NOTICE) return;
		noticeSaid.current = true;
		params.delete("notice");
		const query = params.toString();
		const state = history.state && typeof history.state === "object" ? history.state : {};
		history.replaceState(
			{ ...state, fClientNav: false },
			"",
			`${location.pathname}${query ? `?${query}` : ""}${location.hash}`,
		);
		if (!document.querySelector(".ui-toast")) toastMounted.value = true;
		toast.show({
			severity: "warning",
			summary: "Your group was created, but its photo couldn't be set.",
			detail: "Use Change group photo in the menu to try again.",
			life: 6000,
		});
	}, []);

	/** Apply a group photo (or clear it). A full reload re-renders the lane row and this header. */
	async function savePhoto(photo: GroupPhotoInput | null): Promise<string | null> {
		const res = await MessagingService.setGroupPhoto(detail.id, photo);
		if (!res.ok) return res.message ?? "The group photo couldn't be changed. Try again.";
		globalThis.location.reload();
		return null;
	}

	/** Star or unstar the conversation through the saved system, optimistic with rollback. */
	async function toggleStar(): Promise<void> {
		const out = await toggleSaved("conversation", detail.id, !isStarred.value, (v) => (isStarred.value = v));
		if (!out.message) return;
		if (!document.querySelector(".ui-toast")) toastMounted.value = true;
		toast.show({ severity: out.ok ? "success" : "danger", summary: out.message, life: out.ok ? 3000 : 6000 });
	}
	/** Mute or unmute for the viewer on every device, optimistic with rollback. */
	async function toggleMute(): Promise<void> {
		const out = await setConversationMuted(detail.id, !isMuted.value);
		if (!document.querySelector(".ui-toast")) toastMounted.value = true;
		toast.show({
			severity: out.ok ? "success" : "danger",
			summary: out.message,
			life: out.ok ? 3000 : 6000,
		});
	}
	function copyLink(): void {
		try {
			const url = typeof location !== "undefined" ? `${location.origin}${base}` : base;
			navigator.clipboard?.writeText(url);
			copied.value = true;
			setTimeout(() => (copied.value = false), 1600);
		} catch { /* clipboard blocked — non-fatal */ }
	}
	function popOut(): void {
		openPopout({
			scope: "conversation",
			projectId: detail.id,
			channelId: detail.id,
			conversationId: detail.id,
			title: detail.title,
			href: base,
		});
	}

	return (
		<header class="chan-header chan-header--in-bar">
			{/* Left — conversation identity. */}
			<div class="chan-header__meta">
				<span class="chan-header__avatar" aria-hidden="true">
					<Avatar
						image={detail.avatar ?? undefined}
						fallbackImage={conversationFallbackImage(detail.kind)}
						label={detail.title}
						size={30}
						shape={detail.kind === "group" ? "square" : "circle"}
					/>
				</span>
				<div class="chan-header__idblock">
					<h1 class="chan-header__title">{detail.title}</h1>
					<p class="chan-header__sub">{detail.sub}</p>
				</div>
			</div>

			{/* Centre — underlined view tabs (Chat · Files · Members only). */}
			<TabStrip
				label="Conversation views"
				activeKey={activeTab}
				items={CONVERSATION_TABS.map((tab) => ({
					key: tab.key,
					label: tab.label,
					href: tab.seg ? `${base}/${tab.seg}` : base,
					icon: TAB_ICON[tab.key],
				}))}
			/>

			{/* Right — icon-only actions (star · pop-out · kebab). */}
			<ChannelHeaderActions>
				<button
					type="button"
					class="chan-action chan-action--star chan-action--desktop"
					data-on={isStarred.value ? "true" : undefined}
					aria-pressed={isStarred.value}
					aria-label={isStarred.value ? "Unstar conversation" : "Star conversation"}
					onClick={toggleStar}
				>
					<MessagingIcon name="star" />
				</button>

				{activeTab === "chat" && <ChatFindButton />}

				{hasDetails && (
					<Tooltip content="Details" placement="bottom">
						<button
							type="button"
							class="chan-action"
							data-on={detailsOpen ? "true" : undefined}
							aria-label="Conversation details"
							aria-expanded={detailsOpen}
							aria-controls={docked ? "msg-ctx-panel" : undefined}
							onClick={toggleContextPanel}
						>
							<MessagingIcon name="details" />
						</button>
					</Tooltip>
				)}

				{/* No pop-out on a phone: the host draws none there (ChatPopoutHost), so the control would do nothing (§3.11). Nor in one pane of a book, which has no room under it. */}
				{!narrow && (
					<Tooltip content="Pop out chat" placement="bottom">
						<button
							type="button"
							class="chan-action"
							aria-label="Pop out chat"
							onClick={popOut}
						>
							<MessagingIcon name="popout" />
						</button>
					</Tooltip>
				)}

				<ChannelActionMenu
					label="Conversation actions"
					glyph={<MessagingIcon name="kebab" />}
					model={[
						// Below `--bp-md` the star's own button leaves the tray and its row stands here instead.
						...(narrow
							? [{
								key: "star",
								label: isStarred.value ? "Unstar conversation" : "Star conversation",
								glyph: <MessagingIcon name="star" />,
								command: () => void toggleStar(),
							}]
							: []),
						{
							key: "mute",
							label: isMuted.value ? "Unmute conversation" : "Mute conversation",
							glyph: <MessagingIcon name="mute" />,
							command: () => void toggleMute(),
						},
						...(isGroup
							? [{
								key: "photo",
								label: detail.avatar ? "Change group photo" : "Add group photo",
								icon: "image",
								command: () => {
									photoOpen.value = true;
								},
							}]
							: []),
						...(isGroup && detail.avatar
							? [{
								key: "remove-photo",
								label: "Remove group photo",
								glyph: <MessagingIcon name="trash" />,
								command: () => {
									void savePhoto(null).then((message) => {
										if (!message) return;
										if (!document.querySelector(".ui-toast")) toastMounted.value = true;
										toast.show({ severity: "danger", summary: message, life: 5000 });
									});
								},
							}]
							: []),
						...(detail.canAddMembers
							? [{
								key: "add-members",
								label: "Add members",
								glyph: <MessagingIcon name="addMember" />,
								command: () => openAddMembers(detail.id, detail.participants.map((p) => p.id)),
							}]
							: []),
						{
							key: "copy",
							label: copied.value ? "Link copied" : "Copy link",
							glyph: <MessagingIcon name="chat" />,
							command: copyLink,
						},
					]}
				/>
			</ChannelHeaderActions>
			{isGroup && (
				<MediaCropPicker
					open={photoOpen}
					requesterId="messaging-group-photo"
					target="avatar"
					title="Group photo"
					saveLabel="Save photo"
					onSave={([choice]) =>
						choice
							? savePhoto({ sourceAssetId: choice.sourceAssetId, crop: choice.crop })
							: Promise.resolve(null)}
				/>
			)}
			{toastMounted.value ? <Toast position="bottom-center" /> : null}
		</header>
	);
}
