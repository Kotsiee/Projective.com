import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import "../styles/session-seat.css";
import { CommitReview } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import type { SessionWorkspace } from "@projective/types/projects";
import { SessionService } from "../core/SessionService.ts";
import { seatCancelCopy } from "../core/seat-cancel-view.ts";

/**
 * SessionSeatCancel — the attendee's own Cancel, in the session sidebar (audit S-22; Decision #343,
 * ruling C2 (b); DESIGN_SYSTEM §C.1).
 *
 * It states what cancelling would do BEFORE the press: "Full refund", "Full refund: inside your hour's
 * grace", "Full refund: the provider moved it", "Part refund" or "The provider keeps the payment", with
 * the reason beneath. The outcome is the server's (`get_session_workspace.membership.cancel`, from the
 * rule the cancel door applies), only worded here ({@link seatCancelCopy}). The quiet "Cancel my seat"
 * (tier 5) opens the package {@link CommitReview} (§B.8), whose "Cancel my seat" is the one commit;
 * a refusal is said inside the review. After a cancel the page reloads, so the join control, the
 * curriculum and the calendar follow the seat (§3 gate 11). Renders nothing for a host, a prospect, a
 * seat that is not active, or a booking whose every session has started.
 */
export interface SessionSeatCancelProps {
	/** The viewer's workspace, after any dev preview. */
	workspace: SessionWorkspace;
	/** Surface the server's notice (the sidebar's toast). */
	onNotice: (message: string, severity: "success" | "error") => void;
}

/** What the door answered, in words. */
function resultLine(outcome: "refunded" | "forfeited" | "partial" | "returned"): string {
	switch (outcome) {
		case "returned":
			return "Cancelled. The seat went back to the person who shared it.";
		case "refunded":
			return "Cancelled and refunded in full.";
		case "partial":
			return "Cancelled. Sessions outside the notice were refunded; the provider keeps the rest.";
		default:
			return "Cancelled. The payment went to the provider.";
	}
}

export function SessionSeatCancel(props: SessionSeatCancelProps): JSX.Element | null {
	const { workspace: ws, onNotice } = props;
	const open = useSignal(false);
	const done = useSignal(false);

	const copy = ws.role === "attendee" ? seatCancelCopy(ws) : null;
	const membership = ws.membership;
	if (!copy || !membership || done.value) return null;

	const confirm = async (): Promise<string | null> => {
		const res = await SessionService.cancelSeat(membership.id);
		if (!res.ok || !res.data) return res.message ?? "Your seat couldn't be cancelled just now.";
		done.value = true;
		onNotice(resultLine(res.data.outcome), "success");
		// The seat's end changes the whole workspace (the join link, the calendar, the curriculum).
		globalThis.setTimeout(() => globalThis.location.reload(), 1200);
		return null;
	};

	return (
		<section class="sess-seat" aria-labelledby="sess-seat-head">
			<h3 class="sess-seat__label" id="sess-seat-head">{copy.label}</h3>
			<p class="sess-seat__outcome" id="sess-seat-outcome">
				<span class="ui-visually-hidden">If you cancel now:</span> {copy.outcome}
			</p>
			<p class="sess-seat__meta">{copy.detail}</p>
			<Button
				variant="text"
				label={copy.action}
				aria-describedby="sess-seat-outcome"
				onClick={() => {
					open.value = true;
				}}
			/>

			<CommitReview
				visible={open}
				title={ws.kind === "group" ? "Cancel your seat?" : "Cancel your booking?"}
				rows={[
					{ label: "If you cancel now", value: copy.outcome },
					{ label: "Why", value: copy.detail },
				]}
				consequence={copy.refunds
					? "Your payment is refunded to you in full, and the provider is told."
					: "Your seat ends, and the provider is told. This can't be undone."}
				commitLabel={copy.action}
				cancelLabel="Keep it"
				onCommit={confirm}
			/>
		</section>
	);
}
