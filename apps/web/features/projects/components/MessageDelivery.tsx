import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import "../styles/message-delivery.css";
import { Icon } from "@projective/ui/icons";
import { Button } from "@projective/ui/fields";
import {
	type BubbleDelivery,
	dismissSend,
	editSend,
	retrySend,
} from "../core/chat-outbox.ts";

/**
 * MessageDelivery — what an outgoing message's bubble says about its delivery (Decision #684;
 * DESIGN_SYSTEM §C.1 "Message delivery states"). Drawn under the viewer's own bubble while the page's
 * outbox (`chat-outbox.ts`) holds it:
 *
 *   - **sending** — the time with a 12 px clock; while files upload, "Uploading 1 of 3", then
 *     "Checking". The bubble itself sits at reduced opacity (`message-delivery.css`).
 *   - **sent** — the time with a check that fades once the bubble is the stored row.
 *   - **failed** — a red alert mark, "Failed to send", and Retry (or Edit, when only a change to the
 *     draft can fix it) with Remove beside it.
 *   - **flagged** — a red alert mark, "Blocked: …", and Remove. Never Retry: the same bytes would be
 *     blocked again. Only the sender sees it; nothing was delivered.
 *
 * One line, always under the bubble (the side rail hides on a phone, and a failure has to be seen
 * there too). A failure is a `role="alert"`, so it is announced once when it appears.
 */

/** Props for {@link MessageDelivery}. */
export interface MessageDeliveryProps {
	/** The bubble's id: the outbox entry's local id while it is not stored. */
	id: string;
	delivery: BubbleDelivery;
	/** The bubble's clock label. */
	timeLabel: string;
}

/** Why Edit did nothing: the composer holds a new draft, which a restore would overwrite. */
const EDIT_BLOCKED = "Send or clear what you're writing first, then Edit";

/**
 * What a blocked send says, by why it was blocked. The words never say why a tier applied here (a
 * first message, or somebody under 18 being part of the conversation): the server's own sentence,
 * which says only what it safely can, is the line's tooltip.
 */
function blockedLine(delivery: BubbleDelivery): string {
	switch (delivery.failure?.blockReason) {
		case "unsafe_file":
			return "Blocked: unsafe file · Not delivered";
		case "suggestive_content":
			return "Blocked: suggestive content detected · Not delivered";
		default:
			return "Blocked: explicit content detected · Not delivered";
	}
}

/** The progress words while a send is in flight; null for a send with no files. */
function progressLine(delivery: BubbleDelivery): string | null {
	const { total, settled } = delivery.uploads;
	if (total === 0) return null;
	return settled < total ? `Uploading ${Math.min(settled + 1, total)} of ${total}` : "Checking";
}

export function MessageDelivery({ id, delivery, timeLabel }: MessageDeliveryProps): JSX.Element {
	const { status, failure } = delivery;
	// Edit hands the draft back only to an empty composer; otherwise say why nothing happened.
	const editNote = useSignal<string | null>(null);

	if (status === "sending" || status === "sent") {
		const progress = status === "sending" ? progressLine(delivery) : null;
		return (
			<div class="msg-delivery" data-status={status}>
				{progress && (
					<span class="msg-delivery__progress">
						<span class="msg-delivery__track" aria-hidden="true" />
						{progress}
					</span>
				)}
				<span class="msg-delivery__time">{timeLabel}</span>
				<span
					class="msg-delivery__mark"
					role="img"
					aria-label={status === "sending" ? "Sending" : "Sent"}
				>
					<Icon name={status === "sending" ? "clock" : "check"} size="2xs" />
				</span>
			</div>
		);
	}

	const blocked = status === "flagged";
	const recovery = failure?.recovery ?? "retry";
	const line = blocked
		? blockedLine(delivery)
		: recovery === "edit"
		? `Not sent · ${failure?.title ?? "This message needs a change"}`
		: recovery === "refused"
		? `Not sent · ${failure?.title ?? "You can't message this person."}`
		: "Failed to send";
	return (
		<div class="msg-delivery" data-status={status} role="alert">
			<span class="msg-delivery__mark msg-delivery__mark--alert" aria-hidden="true">
				<Icon name="alert-circle" size="2xs" />
			</span>
			<span
				class="msg-delivery__reason"
				title={(blocked ? failure?.title : failure?.detail) ?? undefined}
			>
				{line}
			</span>
			{!blocked && recovery === "retry" && (
				<Button
					variant="link"
					size="sm"
					severity="danger"
					label="Retry"
					onClick={() => retrySend(id)}
				/>
			)}
			{!blocked && recovery === "edit" && (
				<Button
					variant="link"
					size="sm"
					severity="danger"
					label="Edit"
					onClick={() => {
						editNote.value = editSend(id) ? null : EDIT_BLOCKED;
					}}
				/>
			)}
			<Button
				variant="link"
				size="sm"
				severity="secondary"
				label="Remove"
				onClick={() => dismissSend(id)}
			/>
			{editNote.value && <span class="msg-delivery__note">{editNote.value}</span>}
		</div>
	);
}
