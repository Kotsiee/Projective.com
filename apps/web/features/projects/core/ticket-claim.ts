import type { DevClaimPause } from "@web/utils/dev-seam.ts";
import { type LegalAcceptanceRequired, readLegalAcceptanceRequired } from "@projective/types/legal";
import { readPayoutGateDetails } from "@projective/types/finance";
import type { BoardCard, BoardStageRef } from "../types/projects-types.ts";
import type { ProjectsResult } from "../types/results.ts";
import { viewerCanClaim } from "./board-model.ts";

/**
 * ticket-claim — the ONE rule for offering Claim on a ticket and reading what the claim door
 * answered, shared by every surface that opens a ticket: the Kanban board, the Timeline (a One-Off's
 * board, PRODUCT_SPEC §Project Types) and the `?tkv=` ticket a page without a board opens.
 *
 * Before this, only the board offered Claim, so a ticket that no board shows — a bought One-Off's
 * master ticket (Decision #751 flag (c)) — could never be claimed in the app, and its seller could
 * never submit against it (#466: the payee binds at the claim). Pure and DOM-free, so the rule is
 * tested once and every host asks it the same way.
 *
 * @module
 */

// #region Seats
/** What a host knows about its viewer's provider seats. */
export interface ClaimSeatView {
	/** A client-side seat (`BoardAccess.isClient`): never offered Claim. */
	isClient: boolean;
	/** The Dev Context Switcher's persona preview is on (`BoardAccess.simulated`). */
	simulated: boolean;
	/** Under preview, the simulated stage assignment (`BoardAccess.stageAssigned`). */
	stageAssigned: boolean;
}

/**
 * The stages this viewer is seated on as a provider: none for a client seat; under the Dev Context
 * Switcher's preview every stage or none, as the simulated assignment says (the seam is a client
 * surface the server never sees); otherwise the server's own `viewerStageIds`.
 */
export function providerSeatIds(
	seat: ClaimSeatView,
	stages: readonly Pick<BoardStageRef, "id">[],
	viewerStageIds: readonly string[],
): readonly string[] {
	if (seat.isClient) return [];
	if (seat.simulated) return seat.stageAssigned ? stages.map((s) => s.id) : [];
	return viewerStageIds;
}
// #endregion

// #region The overdue pause
/** What stands where Claim would be while the viewer's overdue work on the stage pauses their claims. */
export const CLAIM_PAUSED_LINE =
	"You have overdue work on this stage. Send it, then you can claim more here.";

/** The same fact in the few words a board card has room for. */
export const CLAIM_PAUSED_SHORT = "Claiming paused";

/**
 * The stages with the Dev Context Switcher's `claimPause` laid over them: `on` pauses claiming on
 * every one, `off` on none. Under `auto` the list itself comes back, so a computed that reads it does
 * not churn.
 */
export function withClaimPause(
	stages: BoardStageRef[],
	override: DevClaimPause | undefined,
): BoardStageRef[] {
	if (!override || override === "auto") return stages;
	return stages.map((stage) => ({ ...stage, claimPaused: override === "on" }));
}
// #endregion

// #region The offer
/** Everything {@link claimOfferOf} reads besides the card. */
export interface ClaimOfferContext extends ClaimSeatView {
	/** The board's stages, with any simulated opening or pause already laid over them. */
	stages: readonly BoardStageRef[];
	/** {@link providerSeatIds}. */
	seatedStageIds: readonly string[];
}

/**
 * What a ticket offers its viewer: `open` draws Claim (Accept on one pinned to them); `paused` draws
 * {@link CLAIM_PAUSED_LINE} in its place; `none` draws neither.
 */
export type ClaimOffer = "open" | "paused" | "none";

/**
 * The one answer to "may this viewer claim this ticket?" ({@link viewerCanClaim}), and whether overdue,
 * unsent work of theirs on its stage is why not (`BoardStageRef.claimPaused`, Decision #769). Only that
 * stage pauses, and never a ticket the client pinned to them. The server's `claimable` flag already
 * leaves a paused stage's tickets out, so on one it is not asked: the rest of the rule says whether
 * Claim would have stood there. `claim_ticket` answers the claim itself.
 */
export function claimOfferOf(card: BoardCard, ctx: ClaimOfferContext): ClaimOffer {
	const stage = ctx.stages.find((s) => s.id === card.stageId);
	const paused = stage?.claimPaused === true && card.pinnedToViewer !== true && !card.disputed;
	const open = viewerCanClaim(
		card,
		ctx.stages,
		ctx.seatedStageIds,
		ctx.isClient,
		ctx.simulated || paused,
	);
	if (!open) return "none";
	return paused ? "paused" : "open";
}
// #endregion

// #region The answer
/** The fallback sentences, when the server's answer carries none. */
export const CLAIM_COPY = {
	claimed: "Ticket claimed.",
	refused: "That ticket couldn't be claimed.",
	payoutGate: "Set up payouts to claim paid work.",
} as const;

/** What the claim door's answer means for the host. */
export type ClaimOutcome =
	/** Claimed: the card as the server now holds it. */
	| { kind: "claimed"; card: BoardCard; message: string }
	/** A first paid claim asks for the IP Transfer Deed (LG3): show it, then claim again. */
	| { kind: "deed"; ask: LegalAcceptanceRequired }
	/** The earning gate refused it: its sentence and the viewer's own fix link. */
	| { kind: "payout_gate"; message: string; href: string }
	/** Any other refusal, in the server's words; `needsFunding` when the hold just failed. */
	| { kind: "refused"; message: string; needsFunding: boolean };

/**
 * Read the claim door's answer (`POST /api/projects/ticket/claim`). The deed's ask wins over the
 * payout gate because the door asks for it only after every other gate has passed (LG3), and a
 * needs-funding refusal is flagged so the host re-reads the card whose funding the refused hold moved.
 */
export function readClaimOutcome(res: ProjectsResult<{ card: BoardCard }>): ClaimOutcome {
	if (res.ok && res.data) {
		return { kind: "claimed", card: res.data.card, message: res.message ?? CLAIM_COPY.claimed };
	}
	const ask = readLegalAcceptanceRequired(res.details);
	if (ask) return { kind: "deed", ask };
	const gate = readPayoutGateDetails(res.details);
	if (gate?.href) {
		return { kind: "payout_gate", message: res.message ?? CLAIM_COPY.payoutGate, href: gate.href };
	}
	return {
		kind: "refused",
		message: res.message ?? CLAIM_COPY.refused,
		needsFunding: res.errors?.ticket === "needs_funding",
	};
}
// #endregion
