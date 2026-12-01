import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import "../../styles/ticket-due-date.css";
import { MetaLine } from "@projective/ui/display";
import { Button, DatePicker, Select, Textarea } from "@projective/ui/fields";
import { DUE_DATE_NOTE_MAX } from "@projective/types/projects";
import type { BoardCard } from "../../types/projects-types.ts";
import { BoardService } from "../../core/BoardService.ts";
import { fromDateInput, toDateInput } from "../../core/ticket-model.ts";
import {
	canSendDueDateProposal,
	dueDateProposalFacts,
	dueDateProposalSentence,
	proposalNeedsStage,
} from "../../core/due-date-model.ts";

/**
 * TicketDueDateLine — a claimed ticket's due-date agreement under the ticket view's meta bar (PM-WP6
 * step 7; Decision #338, ruling P5 (c); Decision #596 (b), (c)). Once claimed, a ticket's dates are its
 * terms, so neither side moves one alone: one proposes, the other accepts or declines.
 *
 * - A proposal waiting: one meta line — "Date proposal · Design · 20 Jun 2030 · now 10 Jun 2030 ·
 *   Proposed 12 Nov by Ada Lovelace", dates `tabular-nums` — its note as body text, then the reader's
 *   sentence. The side that answers gets **Accept** (tier 3, the decision's one filled control) and
 *   **Decline** (tier 5).
 * - Nothing waiting, and the reader may propose: **Propose a new date** (tier 5) opens the form in
 *   place — the date, the stage whose date it moves when the ticket is dated by its stages, and an
 *   optional note — sent with **Send proposal** (tier 3).
 *
 * Never a box (§3 gates 6, 7): text and controls on the meta bar's ground. Every door answers the
 * re-read card through `onDone`, as the workload report's do.
 */
export interface TicketDueDateLineProps {
	/** The engagement's route address (`prj-…`). */
	projectId: string;
	/** The card as the view reads it (under the `dueDateProposal` dev axis when set). */
	card: BoardCard;
	/** The door answered; `card` is the ticket as the board now reads it. */
	onDone: (card: BoardCard, message: string | null) => void;
}

export function TicketDueDateLine(props: TicketDueDateLineProps): JSX.Element | null {
	const { card } = props;
	const proposal = card.dueDateProposal ?? null;
	const composing = useSignal(false);
	const date = useSignal<string | null>(null);
	const stageId = useSignal<string | null>(null);
	const note = useSignal("");
	const busy = useSignal(false);
	const error = useSignal<string | null>(null);

	const needsStage = proposalNeedsStage(card);
	const stageName = proposal?.stageId
		? card.stages.find((s) => s.stageId === proposal.stageId)?.name ?? null
		: null;

	async function answer(accept: boolean): Promise<void> {
		busy.value = true;
		error.value = null;
		const res = await BoardService.dueDate({
			action: "answer",
			projectId: props.projectId,
			ticketId: card.id,
			accept,
		});
		busy.value = false;
		if (!res.ok || !res.data) {
			error.value = res.message ?? "That answer didn't go through. Try again.";
			return;
		}
		props.onDone(res.data.card, res.message ?? null);
	}

	async function propose(): Promise<void> {
		const ready = canSendDueDateProposal({
			date: date.value,
			stageId: stageId.value,
			needsStage,
			busy: busy.value,
			todayIso: new Date().toISOString(),
		});
		if (!ready || !date.value) return;
		busy.value = true;
		error.value = null;
		const trimmed = note.value.trim();
		const res = await BoardService.dueDate({
			action: "propose",
			projectId: props.projectId,
			ticketId: card.id,
			stageId: needsStage ? stageId.value : null,
			date: date.value,
			...(trimmed ? { note: trimmed } : {}),
		});
		busy.value = false;
		if (!res.ok || !res.data) {
			error.value = res.errors?.date ?? res.errors?.stageId ?? res.message ??
				"That proposal didn't go through. Try again.";
			return;
		}
		composing.value = false;
		props.onDone(res.data.card, res.message ?? null);
	}

	if (proposal) {
		return (
			<div class="tkv-due">
				<MetaLine class="tkv-due__facts" items={dueDateProposalFacts(proposal, stageName)} />
				{proposal.note ? <p class="tkv-due__note">{proposal.note}</p> : null}
				<p class="tkv-due__act">
					<span class="tkv-due__sentence">{dueDateProposalSentence(proposal)}</span>
					{proposal.viewerAnswers
						? (
							<>
								<Button
									label="Accept"
									severity="primary"
									size="sm"
									loading={busy.value}
									onClick={() => void answer(true)}
								/>
								<Button
									label="Decline"
									severity="secondary"
									variant="text"
									size="sm"
									disabled={busy.value}
									onClick={() => void answer(false)}
								/>
							</>
						)
						: null}
				</p>
				{error.value ? <p class="tkv-due__error" role="alert">{error.value}</p> : null}
			</div>
		);
	}

	if (!card.canProposeDueDate) return null;

	if (!composing.value) {
		return (
			<div class="tkv-due">
				<p class="tkv-due__act">
					<span class="tkv-due__sentence">
						This ticket is claimed, so its dates move only when both sides agree.
					</span>
					<Button
						label="Propose a new date"
						severity="secondary"
						variant="text"
						size="sm"
						onClick={() => {
							date.value = null;
							stageId.value = needsStage ? card.stages.find((s) => s.dueAt)?.stageId ?? null : null;
							note.value = "";
							error.value = null;
							composing.value = true;
						}}
					/>
				</p>
			</div>
		);
	}

	const ready = canSendDueDateProposal({
		date: date.value,
		stageId: stageId.value,
		needsStage,
		busy: busy.value,
		todayIso: new Date().toISOString(),
	});
	return (
		<div class="tkv-due tkv-due--form">
			<div class="tkv-due__fields">
				{needsStage
					? (
						<Select
							class="tkv-due__stage"
							size="sm"
							aria-label="Stage whose date moves"
							placeholder="Stage"
							options={card.stages.map((s) => ({ label: s.name, value: s.stageId }))}
							value={stageId.value ?? ""}
							onValueChange={(v) => (stageId.value = v || null)}
						/>
					)
					: null}
				<DatePicker
					class="tkv-due__date"
					size="sm"
					value={toDateInput(date.value)}
					placeholder="New date"
					aria-label="Proposed date"
					dateFormat="M d, yy"
					minDate={new Date()}
					onValueChange={(v) => (date.value = fromDateInput(Array.isArray(v) ? v[0] ?? null : v))}
				/>
			</div>
			<Textarea
				class="tkv-due__notefield"
				aria-label="Why the date should move (optional)"
				placeholder="Why the date should move (optional)"
				rows={2}
				maxLength={DUE_DATE_NOTE_MAX}
				value={note.value}
				onValueChange={(v) => (note.value = v)}
			/>
			<p class="tkv-due__act">
				<Button
					label="Send proposal"
					severity="primary"
					size="sm"
					loading={busy.value}
					disabled={!ready}
					onClick={() => void propose()}
				/>
				<Button
					label="Cancel"
					severity="secondary"
					variant="text"
					size="sm"
					disabled={busy.value}
					onClick={() => (composing.value = false)}
				/>
			</p>
			{error.value ? <p class="tkv-due__error" role="alert">{error.value}</p> : null}
		</div>
	);
}
