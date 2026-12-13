import type { JSX } from "preact";
import { type ReadonlySignal, useSignal } from "@preact/signals";
import { PAYOUT_SETUP_ACTION } from "@projective/types/finance";
import type { LegalAcceptanceRequired, LegalCommitStamp } from "@projective/types/legal";
import { CommitAcceptanceDialog } from "@web/features/legal/components/CommitAcceptanceDialog.tsx";
import { ClaimTicketDialog } from "../components/ClaimTicketDialog.tsx";
import { BoardService } from "../core/BoardService.ts";
import { readClaimOutcome } from "../core/ticket-claim.ts";
import { ticketStack } from "../core/ticket-view.ts";
import { refreshWorkload } from "../core/workload-state.ts";
import type { BoardCard } from "../types/projects-types.ts";

/**
 * useTicketClaim — a provider's two steps from an open, funded ticket, for any surface that opens
 * one: Claim (`claim_ticket`, through the claim dialog and, on a first paid claim, the IP Transfer
 * Deed), then Start work (`move_ticket` into In Progress). The Kanban board, the Timeline and the
 * `?tkv=` standalone ticket all mount it, so a ticket no board shows — a bought One-Off's master
 * ticket (Decision #751 flag (c)) — is claimed and started exactly as a board card is.
 *
 * Not optimistic: the claim takes an escrow hold, so the host's card changes only when the server's
 * claimed card comes back ({@link UseTicketClaimOptions.onCard}). A refusal is said in the server's
 * words, beside the dialog's control while it is open. The earning gate's sentence keeps its fix
 * link on screen: on the host's own banner ({@link TicketClaim.gate}) when it has one, else beside
 * the dialog's control. A needs-funding answer re-reads the card, whose funding the refused hold
 * just changed.
 */
export interface UseTicketClaimOptions {
	/** The engagement's `prj-…` slug or id, as the claim endpoint takes it. */
	projectId: string;
	/** The server's card after a claim or a start: replace the host's copy with it. */
	onCard: (card: BoardCard) => void;
	/** A refused hold moved the card's funding: read it again. */
	onReread: (card: BoardCard) => void;
	/** Say a sentence (the host's toast): news of a claim, or a refusal. */
	toast: (message: string, tone: "success" | "warning") => void;
	/**
	 * Whether the host draws {@link TicketClaim.gate} as its own banner (the board does). Without one,
	 * the earning gate stays in the claim dialog with its fix link.
	 */
	gateBanner?: boolean;
}

/** What {@link useTicketClaim} hands its host. */
export interface TicketClaim {
	/** The ticket a claim is in flight for — its control shows the spinner, the others wait. */
	claimingId: ReadonlySignal<string | null>;
	/** A Start work write is in flight. */
	starting: ReadonlySignal<boolean>;
	/** The earning gate's refusal, for a host with a banner: the sentence and the fix link. */
	gate: ReadonlySignal<{ message: string; href: string } | null>;
	/** Open the claim dialog for this card (every Claim asks for the optional estimate first). */
	request: (card: BoardCard) => void;
	/** Start work on a claimed, funded ticket. */
	start: (card: BoardCard) => Promise<void>;
	/** The claim dialog and the deed dialog, mounted once by the host. */
	dialogs: () => JSX.Element;
}

export function useTicketClaim(options: UseTicketClaimOptions): TicketClaim {
	const claimingId = useSignal<string | null>(null);
	const starting = useSignal(false);
	const gate = useSignal<{ message: string; href: string } | null>(null);
	/** A gate shown in the dialog (no host banner): its fix link stands beside the error. */
	const dialogGate = useSignal<string | null>(null);
	const deedAsk = useSignal<LegalAcceptanceRequired | null>(null);
	const deedCard = useSignal<BoardCard | null>(null);
	const open = useSignal(false);
	const target = useSignal<BoardCard | null>(null);
	const estimate = useSignal<string | undefined>(undefined);
	const error = useSignal<string | null>(null);

	async function claim(
		card: BoardCard,
		legalAcceptance?: LegalCommitStamp,
		estimatedDeliveryAt?: string,
	): Promise<void> {
		if (claimingId.peek()) return;
		claimingId.value = card.id;
		gate.value = null;
		dialogGate.value = null;
		error.value = null;
		estimate.value = estimatedDeliveryAt;
		const outcome = readClaimOutcome(
			await BoardService.claim({
				projectId: options.projectId,
				ticketId: card.id,
				legalAcceptance,
				estimatedDeliveryAt,
			}),
		);
		claimingId.value = null;
		switch (outcome.kind) {
			case "claimed":
				open.value = false;
				options.onCard(outcome.card);
				void refreshWorkload();
				options.toast(outcome.message, "success");
				return;
			case "deed":
				open.value = false;
				deedCard.value = card;
				deedAsk.value = outcome.ask;
				return;
			case "payout_gate":
				if (options.gateBanner) {
					// The gate's sentence and fix link are the host's banner, so the dialog steps aside.
					open.value = false;
					gate.value = { message: outcome.message, href: outcome.href };
					if (ticketStack.top.peek()) options.toast(outcome.message, "warning");
					return;
				}
				open.value = true;
				target.value = card;
				error.value = outcome.message;
				dialogGate.value = outcome.href;
				return;
			case "refused":
				if (outcome.needsFunding) options.onReread(card);
				if (open.peek()) {
					error.value = outcome.message;
					return;
				}
				options.toast(outcome.message, "warning");
		}
	}

	function request(card: BoardCard): void {
		target.value = card;
		error.value = null;
		dialogGate.value = null;
		open.value = true;
	}

	async function start(card: BoardCard): Promise<void> {
		if (starting.peek()) return;
		starting.value = true;
		const res = await BoardService.move({
			projectId: options.projectId,
			ticketId: card.id,
			status: "in_progress",
			stageId: card.stageId,
			sortOrder: null,
			expectedUpdatedAt: card.updatedAt,
		});
		starting.value = false;
		if (res.ok && res.data) {
			options.onCard(res.data.card);
			return;
		}
		options.toast(res.message ?? "Work couldn't be started.", "warning");
	}

	function dialogs(): JSX.Element {
		const fixHref = dialogGate.value;
		return (
			<>
				<ClaimTicketDialog
					open={open}
					title={target.value?.title ?? null}
					busy={claimingId.value !== null}
					error={error.value}
					errorAction={fixHref
						? {
							label: PAYOUT_SETUP_ACTION,
							onAction: () => globalThis.location.assign(fixHref),
						}
						: undefined}
					onClaim={(estimatedDeliveryAt) => {
						const card = target.peek();
						if (card) void claim(card, undefined, estimatedDeliveryAt);
					}}
				/>
				<CommitAcceptanceDialog
					request={deedAsk}
					onAccept={(stamp) => {
						const card = deedCard.peek();
						deedCard.value = null;
						if (card) void claim(card, stamp, estimate.peek());
					}}
				/>
			</>
		);
	}

	return { claimingId, starting, gate, request, start, dialogs };
}
