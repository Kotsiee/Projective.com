import type { JSX } from "preact";
import { useSignal, useSignalEffect } from "@preact/signals";
import { useEffect } from "preact/hooks";
// The ticket modal's stylesheets ride an ISLAND bundle (Decision #39). On a board or timeline page
// their island carries them; on any other page this lazily-loaded chunk is the carrier, which is
// the whole reason the sheets are imported here and not in the host — the host mounts on every
// page and must not ship the ticket surface's CSS and code to a page that never opens a ticket.
import "../../styles/board.css";
import "../../styles/ticket-pipeline.css";
import "../../styles/ticket-view.css";
import "../../styles/file-explorer.css";
import "../../styles/submission-explorer.css";
import "../../styles/submission-card.css";
import "../../styles/file-card.css";
import type { BoardCard, BoardPage } from "../../types/projects-types.ts";
import { TicketView } from "./TicketView.tsx";
import { BoardService } from "../../core/BoardService.ts";
import { reconcileCard, ticketCommitPayload } from "../../core/ticket-model.ts";
import {
	boardHasBoard,
	boardHasTimeline,
	stageSubmissionsHref,
	ticketSubmissionHref,
} from "../../core/ticket-view.ts";
import {
	type BoardAccess,
	readDevSeam,
	resolveBoardAccess,
	watchDevSeam,
} from "../../core/board-access.ts";
import { resolveSessionKind } from "../../core/session-model.ts";
import { withStageStarts } from "../../core/stage-opening.ts";
import { claimOfferOf, providerSeatIds } from "../../core/ticket-claim.ts";
import { effectiveWorkload, ensureWorkload } from "../../core/workload-state.ts";
import { useTicketClaim } from "../../hooks/useTicketClaim.tsx";
import type { DevStageStart } from "@web/utils/dev-seam.ts";

export { TicketFileFrame } from "./TicketFileFrame.tsx";
export { TicketPickerFrame } from "./TicketPickerFrame.tsx";

/**
 * TicketStandalone — the View Ticket modal rendered from a FETCHED board rather than a page's own.
 *
 * The deep-link host mounts this on a page that holds no board of its own (the inbox, a profile,
 * the wallet): it carries the page the `/api/projects/ticket` read returned, resolves the viewer's
 * capabilities through the SAME `board-access.ts` the board uses (so a persona flip in the Dev
 * Context Switcher moves this modal exactly as it moves the board's), and commits an edit through
 * the SAME endpoint. It is deliberately `view`-only: composing a ticket needs a board to land on.
 *
 * A provider is offered Claim and Start work here as on the board (`useTicketClaim`), so a ticket
 * reached by its link — a bought One-Off's master ticket from its Overview or a notification, which
 * no board shows (Decision #751 flag (c)) — can be taken up where it is read.
 *
 * Submission actions hand over to their canonical addresses rather than mounting a second review
 * workspace here — the timeline island makes the same call, for the same reason. A file opened from
 * one of its tabs is a `file` frame on the same chain, and "From library" a `picker` frame; both
 * renderers ship in this chunk, so either replaces the ticket without a second load.
 */
export interface TicketStandaloneProps {
	uid: number;
	page: BoardPage;
	card: BoardCard;
	onClose: () => void;
	/** The card as the server saw it after a save, for the host's copy. */
	onSaved: (page: BoardPage, card: BoardCard) => void;
	/** A save was refused; the host reports it. */
	onRefused: (message: string) => void;
	/** A Fair Exit or its contest landed; the host states the server's notice. */
	onNotice?: (message: string) => void;
}

export function TicketStandalone(props: TicketStandaloneProps): JSX.Element {
	const { uid, page, card, onClose, onSaved, onRefused } = props;

	/** A Fair Exit or its contest moved the ticket's money: say so, and re-read the card. */
	async function settled(moved: BoardCard, message: string | null): Promise<void> {
		if (message) props.onNotice?.(message);
		if (!moved.slug) return;
		const res = await BoardService.ticket(moved.slug);
		if (res.ok && res.data) onSaved(res.data.page, res.data.card);
	}

	const baseline = {
		viewerIsClient: page.viewerIsClient,
		sessionKind: resolveSessionKind(page.format, null),
		engagementKind: page.engagementKind,
		viewerSeated: page.viewerStageIds.length > 0,
	};
	const access = useSignal<BoardAccess>(resolveBoardAccess(baseline, null));
	/** The Dev Context Switcher's forced stage opening (PM-D7b), which the claim offer reads. */
	const forcedStageStart = useSignal<DevStageStart | undefined>(undefined);
	useEffect(() => {
		const apply = () => {
			const seam = readDevSeam();
			access.value = resolveBoardAccess(baseline, seam);
			forcedStageStart.value = seam?.stageStart;
		};
		apply();
		return watchDevSeam(apply);
	}, [baseline.viewerIsClient, baseline.sessionKind]);

	// The provider side's own load, read once, so a Claim the server withholds for a cap can still be
	// offered with the cap's sentence rather than vanishing (the board's rule, PROJECTS ST4).
	useSignalEffect(() => {
		if (!access.value.isClient) ensureWorkload();
	});
	const pickup = useTicketClaim({
		projectId: page.projectId,
		onCard: (saved) =>
			onSaved({ ...page, cards: page.cards.map((c) => (c.id === saved.id ? saved : c)) }, saved),
		onReread: (moved) => void settled(moved, null),
		toast: (message, tone) => (tone === "success" ? props.onNotice?.(message) : onRefused(message)),
	});
	const claimStages = withStageStarts(page.stages, forcedStageStart.value);
	const claimOffered = claimOfferOf(card, {
		...access.value,
		stages: claimStages,
		seatedStageIds: providerSeatIds(access.value, claimStages, page.viewerStageIds),
		workload: effectiveWorkload.value,
	}).offered;

	async function commit(next: BoardCard): Promise<void> {
		const working = reconcileCard({ ...next, updatedAt: new Date().toISOString() }, page.stages);
		const res = await BoardService.commit(
			ticketCommitPayload(page.projectId, card.id, working, card),
		);
		if (res.ok && res.data) {
			const saved = res.data.card;
			onSaved(
				{ ...page, cards: page.cards.map((c) => (c.id === saved.id ? saved : c)) },
				saved,
			);
			return;
		}
		onRefused(res.message ?? "That ticket could not be saved.");
	}

	return (
		<>
			<TicketView
				key={uid}
				uid={uid}
				mode="view"
				card={card}
				stages={page.stages}
				cards={page.cards}
				canEdit={access.value.canEditTicket}
				isClient={access.value.isClient}
				isFreelancer={access.value.isFreelancer}
				workspaceKind={page.workspaceKind}
				workspaceLabel={page.workspaceLabel}
				clientMembers={page.clientMembers}
				projectId={page.projectId}
				hasTimeline={boardHasTimeline(page)}
				hasBoard={boardHasBoard(page)}
				onClose={onClose}
				onSubmit={(next) => void commit(next)}
				onOpenSubmission={(path) => {
					globalThis.location.href = ticketSubmissionHref(page.projectId, path, { review: true });
				}}
				onCreateSubmission={(stageId) => {
					globalThis.location.href = stageSubmissionsHref(page.projectId, stageId, page.stages);
				}}
				onSettled={(moved, message) => void settled(moved, message)}
				onStartWork={(c) => void pickup.start(c)}
				fundingBusy={pickup.starting.value}
				onClaim={claimOffered ? (c) => pickup.request(c) : undefined}
				claimBusy={pickup.claimingId.value === card.id}
			/>
			{pickup.dialogs()}
		</>
	);
}
