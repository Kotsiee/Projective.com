import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import "../styles/conversation-context.css";
import { Drawer, useSkeletonGate } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { useMediaQuery } from "@projective/ui/navigation";
import { RequestService } from "@web/features/projects/core/RequestService.ts";
import { ConversationContextDrawer } from "../components/ConversationContextDrawer.tsx";
import { ConversationContextSkeleton } from "../components/ConversationContextSkeleton.tsx";
import { MessagingService } from "../core/MessagingService.ts";
import { moveConversation } from "../core/folder-moves.ts";
import { ensureClientTrustConsent } from "@features/reviews/core/client-trust.ts";
import { ClientTrustDialog } from "@features/reviews/components/ClientTrustDialog.tsx";
import {
	CONTEXT_PANEL_INFLOW_QUERY,
	contextDrawerOpen,
} from "@web/features/shell/core/context-panel-state.ts";
import type {
	ContextAction,
	ContextActionKind,
	ConversationContext,
	InboxFolder,
} from "../types/messaging-types.ts";

/**
 * ConversationContextPanel — the right edge of a DM thread (`/messages/[conversationId]`). The layout
 * registers it as the middle-nav frame's PANEL (`conversationPanelFor`), so from 1280px it docks at full
 * frame height beside the header, thread and composer — resizable, and opened/closed from the header's
 * Details toggle through the shell's shared panel state; below that it is a slide-over {@link Drawer}.
 * Both present the same {@link ConversationContextDrawer}.
 *
 * Runs the rig's actions: answering an invitation also files the thread (Accept → Primary, Decline →
 * Archived); accepting one on a warned client's project asks for the Informed Consent first (Decision
 * #486 (C)), with the slide-over closed so one dialog shows; confirming an applicant's seat lands the
 * client where the seat is funded. Every write
 * goes through the thin services; the context is re-read after an answer so the rig reflects what
 * the server now allows.
 */

// #region Props
export interface ConversationContextPanelProps {
	conversationId: string;
	/** The SSR read, or null when it failed. */
	initial: ConversationContext | null;
	/** The viewer's folder for this conversation. */
	folder: InboxFolder;
}
// #endregion

const PANEL_ID = "msg-ctx-panel";

export default function ConversationContextPanel(
	props: ConversationContextPanelProps,
): JSX.Element {
	const context = useSignal<ConversationContext | null>(props.initial);
	const folder = useSignal<InboxFolder>(props.folder);
	const busy = useSignal<ContextActionKind | null>(null);
	const error = useSignal<string | null>(null);
	const errorDetails = useSignal<unknown>(null);
	/** A context read is in flight (a retry after a failed SSR read, or a re-read after an answer). */
	const reading = useSignal(false);
	const inflow = useMediaQuery(CONTEXT_PANEL_INFLOW_QUERY);
	/** A read with no details on screen, past the gate: the placeholder stands in the panel. */
	const placeholder = useSkeletonGate({ pending: () => reading.value && !context.value });

	async function reload(): Promise<void> {
		reading.value = true;
		try {
			const res = await MessagingService.context(props.conversationId);
			if (res.ok && res.data) context.value = res.data.context;
		} finally {
			reading.value = false;
		}
	}

	async function fileTo(to: InboxFolder): Promise<string | null> {
		if (folder.value === to) return null;
		const refused = await moveConversation(props.conversationId, folder.value, to);
		if (!refused) folder.value = to;
		return refused;
	}

	async function run(action: ContextAction): Promise<void> {
		busy.value = action.kind;
		error.value = null;
		errorDetails.value = null;
		try {
			if (action.kind === "accept_invitation" || action.kind === "decline_invitation") {
				const accept = action.kind === "accept_invitation";
				const project = context.value?.engagements.find((e) => action.engagementIds.includes(e.id))
					?.projectSlug;
				if (accept && project) {
					if (!inflow) contextDrawerOpen.value = false;
					if (!(await ensureClientTrustConsent(project))) return;
				}
				const res = await RequestService.respond(action.engagementIds, accept);
				if (!res.ok) {
					error.value = res.message ?? "That answer didn't go through. Try again.";
					errorDetails.value = res.details ?? null;
					return;
				}
				error.value = await fileTo(accept ? "primary" : "archived");
				await reload();
				return;
			}
			if (action.kind === "confirm_seat") {
				const res = await RequestService.acceptApplication(action.engagementIds[0]);
				if (!res.ok || !res.data) {
					error.value = res.message ?? "The seat couldn't be confirmed. Try again.";
					errorDetails.value = res.details ?? null;
					return;
				}
				await fileTo("primary");
				globalThis.location.assign(res.data.fundHref);
			}
		} finally {
			busy.value = null;
		}
	}

	const body = () => (
		<>
			{/* Mounted with the panel, so the placeholder's arrival is announced (`SkeletonRegion`). */}
			<p class="ui-visually-hidden" role="status">
				{placeholder.visible.value ? "Loading this conversation's details…" : ""}
			</p>
			{context.value
				? (
					<ConversationContextDrawer
						context={context.value}
						busy={busy.value}
						error={error.value}
						errorDetails={errorDetails.value}
						onAction={(a) => void run(a)}
					/>
				)
				: placeholder.visible.value
				? <ConversationContextSkeleton />
				: (
					<div class="msg-ctx msg-ctx--failed">
						<p class="msg-ctx__empty" role="alert">
							This conversation's details couldn't be loaded.
						</p>
						<Button
							label="Try again"
							variant="text"
							severity="secondary"
							size="sm"
							onClick={() => void reload()}
						/>
					</div>
				)}
		</>
	);

	return (
		<>
			<aside id={PANEL_ID} class="msg-ctx-panel" aria-label="Conversation details">
				{body()}
			</aside>
			{!inflow && (
				<Drawer
					visible={contextDrawerOpen}
					position="right"
					header="Details"
					size="min(24rem, 100vw)"
					class="msg-ctx-drawer"
				>
					{body()}
				</Drawer>
			)}
			<ClientTrustDialog />
		</>
	);
}
