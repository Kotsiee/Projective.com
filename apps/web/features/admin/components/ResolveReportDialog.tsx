import type { JSX } from "preact";
import { type Signal, useSignal, useSignalEffect } from "@preact/signals";
import { useRef } from "preact/hooks";
import "../styles/reports-desk.css";
import { Dialog, Message } from "@projective/ui/feedback";
import { Button, NumberInput, SelectButton, Textarea } from "@projective/ui/fields";
import { Tag } from "@projective/ui/display";
import type { ModerationPenaltyDefaults, ModerationPenaltyMax } from "@projective/types/security";
import type { ReportDeskItem, ReportSubjectRead } from "@projective/types/ops";
import { ReportsDeskService } from "../core/ReportsDeskService.ts";
import {
	authorLine,
	confirmLine,
	counterNoticeLines,
	effectSentence,
	evidenceLines,
	isListingClaim,
	noticeLines,
	penaltyStart,
	recordLine,
	reportOrigin,
	reportTitle,
	resolvedLine,
	resolveProblem,
	strikesLine,
	takedownLine,
} from "../core/reports-desk.ts";

/** Props for {@link ResolveReportDialog}. */
export interface ResolveReportDialogProps {
	/** Two-way open state (the Dialog contract: a Signal). */
	open: Signal<boolean>;
	/** The report under review, or null before one is chosen. */
	item: ReportDeskItem | null;
	/** The size dials the form starts from (`moderation_penalty_defaults` / `_max`). */
	defaults: ModerationPenaltyDefaults;
	max: ModerationPenaltyMax;
	/** Called with the server's sentence once a report is resolved. */
	onResolved: (message: string) => void;
}

const OUTCOMES = [
	{ label: "Dismiss — no violation", value: "dismissed" },
	{ label: "Action — violation verified", value: "actioned" },
];

const TEXT_KEYS = [
	"body",
	"title",
	"notes",
	"comment",
	"reply_comment",
	"display_name",
	"headline",
	"description_text",
	"reason",
	"link_url",
];

/** A stored row's readable text fields, for the opened subject. */
function rowText(row: Record<string, unknown>): string[] {
	return TEXT_KEYS.map((k) => row[k]).filter((v): v is string =>
		typeof v === "string" && v.trim().length > 0
	);
}

/**
 * ResolveReportDialog — one report on the reviewer desk (T&S R3, Decision #632): its frozen evidence,
 * what it names opened on request (an audited read), the author's record (Standing penalty, refusal
 * counts, penalties) and, while pending, the decision. Actioning shows the penalty's size and lapse,
 * started from the reason's defaults and capped as the database caps them; a confirm step says what
 * happens and who is told. One filled button at a time (§B.8). Dumb: `ReportsDeskService` only.
 */
export function ResolveReportDialog(props: ResolveReportDialogProps): JSX.Element {
	const { open, item } = props;
	const outcome = useSignal("");
	const severity = useSignal<number | null>(null);
	const days = useSignal<number | null>(null);
	const notes = useSignal("");
	const confirming = useSignal(false);
	const busy = useSignal(false);
	const failure = useSignal<string | null>(null);
	const opened = useSignal<ReportSubjectRead | null>(null);
	const opening = useSignal(false);
	const holdNotes = useSignal("");
	const holding = useSignal(false);
	const closeRef = useRef<HTMLDivElement>(null);

	useSignalEffect(() => {
		if (!open.value || !item) return;
		const start = penaltyStart(item.reason, props.defaults);
		outcome.value = "";
		severity.value = start.severity;
		days.value = start.days;
		notes.value = "";
		confirming.value = false;
		failure.value = null;
		opened.value = null;
		holdNotes.value = "";
		holding.value = false;
	});

	/** Take the claimed listing down, or lift the hold it took (MARKETPLACE SC8, Decision #496 (B)). */
	async function hold(kind: "takedown" | "lift"): Promise<void> {
		if (!item || holding.value) return;
		const words = holdNotes.value.trim();
		holding.value = true;
		failure.value = null;
		const res = kind === "takedown"
			? await ReportsDeskService.takeDown(item.id, { reason: words })
			: await ReportsDeskService.lift(item.id, {
				listingId: item.takedown?.listingId ?? "",
				notes: words,
			});
		holding.value = false;
		if (!res.ok) {
			failure.value = res.message ?? "That couldn't be done just now.";
			return;
		}
		props.onResolved(res.message ?? (kind === "takedown" ? "Listing taken down." : "Hold lifted."));
	}

	async function openSubject(): Promise<void> {
		if (!item || opening.value) return;
		opening.value = true;
		const res = await ReportsDeskService.subject(item.id);
		opening.value = false;
		if (!res.ok || !res.data) {
			failure.value = res.message ?? "What the report names couldn't be read.";
			return;
		}
		opened.value = res.data;
	}

	async function resolve(): Promise<void> {
		if (!item || busy.value) return;
		const chosen = outcome.value as "dismissed" | "actioned";
		busy.value = true;
		failure.value = null;
		const res = await ReportsDeskService.resolve(item.id, {
			outcome: chosen,
			notes: notes.value.trim(),
			severity: chosen === "actioned" ? severity.value : null,
			days: chosen === "actioned" ? days.value : null,
		});
		busy.value = false;
		if (!res.ok) {
			confirming.value = false;
			failure.value = res.message ?? "The report couldn't be resolved.";
			return;
		}
		props.onResolved(res.message ?? "Report resolved.");
	}

	const start = item ? penaltyStart(item.reason, props.defaults) : { severity: 0, days: null };
	const form = {
		outcome: (outcome.value || null) as "dismissed" | "actioned" | null,
		notes: notes.value,
		severity: severity.value,
		days: days.value,
	};
	const problem = resolveProblem(form, props.max);

	return (
		<Dialog
			visible={open}
			header={item ? reportTitle(item) : "Report"}
			class="rdesk-dlg"
			width="40rem"
			initialFocusRef={closeRef}
			footer={
				<div ref={closeRef} class="rdesk-dlg__actions">
					<Button
						label="Close"
						severity="secondary"
						variant="text"
						onClick={() => (open.value = false)}
					/>
				</div>
			}
		>
			{item
				? (
					<div class="rdesk-dlg__body">
						<div class="rdesk-dlg__status" aria-live="polite">
							<p class="rdesk-dlg__meta">{reportOrigin(item, Date.now())}</p>
							{item.reason === "child_safety"
								? (
									<Message severity="danger" variant="subtle" size="sm">
										Child safety: review this first, and escalate it beyond Projective as the law
										requires.
									</Message>
								)
								: null}
						</div>

						{failure.value
							? <Message severity="danger" variant="subtle" size="sm">{failure.value}</Message>
							: null}

						<section class="rdesk-dlg__section" aria-label="Evidence">
							<h3 class="rdesk-dlg__heading">Evidence, frozen when it was reported</h3>
							<dl class="rdesk-dlg__facts">
								{evidenceLines(item).map((l) => (
									<div class="rdesk-dlg__fact" key={l.label}>
										<dt class="rdesk-dlg__term">{l.label}</dt>
										<dd class="rdesk-dlg__value">{l.value}</dd>
									</div>
								))}
							</dl>
							{opened.value
								? (
									<div class="rdesk-dlg__opened">
										<p class="rdesk-dlg__meta">
											{opened.value.subject
												? "What it names, now:"
												: "What it names no longer exists."}
										</p>
										{opened.value.subject
											? rowText(opened.value.subject).map((t, i) => (
												<p class="rdesk-dlg__text" key={i}>{t}</p>
											))
											: null}
										{opened.value.referenced.length > 0
											? (
												<ul class="rdesk-dlg__list" role="list">
													{opened.value.referenced.map((r, i) => (
														<li class="rdesk-dlg__text" key={i}>
															{rowText(r).join(" · ") || "(no text)"}
														</li>
													))}
												</ul>
											)
											: null}
									</div>
								)
								: (
									<div>
										<Button
											label={opening.value ? "Opening…" : "Open what it names"}
											severity="neutral"
											variant="outlined"
											size="sm"
											disabled={opening.value}
											onClick={() => void openSubject()}
										/>
									</div>
								)}
						</section>

						<section class="rdesk-dlg__section" aria-label="Author">
							<h3 class="rdesk-dlg__heading">Author</h3>
							<p class="rdesk-dlg__lede">{authorLine(item)}</p>
							<p class="rdesk-dlg__meta">{recordLine(item)}</p>
							{item.reporter
								? (
									<p class="rdesk-dlg__meta">
										Reported by @{item.reporter.handle ?? "a person"} — never shown to the author.
									</p>
								)
								: null}
						</section>

						{isListingClaim(item)
							? (
								<section class="rdesk-dlg__section" aria-label="Copyright claim">
									<h3 class="rdesk-dlg__heading">Copyright claim</h3>
									{strikesLine(item)
										? (
											<p class="rdesk-dlg__meta">
												{strikesLine(item)} — shown only; nothing acts on them yet.
											</p>
										)
										: null}
									{item.notice
										? (
											<dl class="rdesk-dlg__facts">
												{noticeLines(item).map((l) => (
													<div class="rdesk-dlg__fact" key={l.label}>
														<dt class="rdesk-dlg__term">{l.label}</dt>
														<dd class="rdesk-dlg__value">{l.value}</dd>
													</div>
												))}
											</dl>
										)
										: null}
									{item.takedown
										? (
											<>
												<p class="rdesk-dlg__meta">{takedownLine(item, Date.now())}</p>
												<p class="rdesk-dlg__text">{item.takedown.reason}</p>
											</>
										)
										: null}
									{item.counterNotice
										? (
											<>
												<p class="rdesk-dlg__meta">The seller's counter-notice</p>
												<dl class="rdesk-dlg__facts">
													{counterNoticeLines(item).map((l) => (
														<div class="rdesk-dlg__fact" key={l.label}>
															<dt class="rdesk-dlg__term">{l.label}</dt>
															<dd class="rdesk-dlg__value">{l.value}</dd>
														</div>
													))}
												</dl>
											</>
										)
										: null}
									{item.takedown || item.status === "pending"
										? (
											<>
												<div class="rdesk-dlg__field">
													<label class="rdesk-dlg__label" for="rdesk-hold">
														{item.takedown
															? "Why the hold is lifted — kept in the audit log"
															: "Why the listing is coming down — the seller is told this"}
													</label>
													<Textarea
														id="rdesk-hold"
														value={holdNotes}
														rows={2}
														autoResize
														maxRows={8}
														maxLength={2000}
														fluid
														disabled={holding.value}
													/>
												</div>
												<div class="rdesk-dlg__actions">
													{item.takedown
														? (
															<Button
																label="Lift the hold"
																severity="neutral"
																variant="outlined"
																loading={holding.value}
																disabled={holding.value || holdNotes.value.trim().length === 0}
																onClick={() => void hold("lift")}
															/>
														)
														: (
															<Button
																label="Take the listing down"
																severity="danger"
																loading={holding.value}
																disabled={holding.value || holdNotes.value.trim().length === 0}
																onClick={() => void hold("takedown")}
															/>
														)}
												</div>
											</>
										)
										: null}
								</section>
							)
							: null}

						{item.status === "pending"
							? (
								<section class="rdesk-dlg__section" aria-label="Decision">
									<h3 class="rdesk-dlg__heading">Decision</h3>
									<SelectButton
										aria-label="Decision"
										options={OUTCOMES}
										value={outcome}
										disabled={busy.value}
									/>
									{outcome.value === "actioned" && item.author
										? (
											<div class="rdesk-dlg__sizes">
												<div class="rdesk-dlg__field">
													<label class="rdesk-dlg__label" for="rdesk-severity">
														Standing points
													</label>
													<NumberInput
														id="rdesk-severity"
														value={severity}
														min={0.01}
														max={props.max.severity}
														step={1}
														maxFractionDigits={2}
														size="sm"
														locale="en-GB"
														disabled={busy.value}
													/>
												</div>
												<div class="rdesk-dlg__field">
													<label class="rdesk-dlg__label" for="rdesk-days">
														Lapses after (days)
													</label>
													<NumberInput
														id="rdesk-days"
														value={days}
														min={1}
														max={props.max.days}
														step={30}
														maxFractionDigits={0}
														size="sm"
														locale="en-GB"
														placeholder={start.days === null ? "No lapse" : undefined}
														disabled={busy.value}
													/>
												</div>
												<p class="rdesk-dlg__meta rdesk-dlg__wide">
													{effectSentence(
														severity.value ?? start.severity,
														days.value ?? start.days,
													)}
												</p>
											</div>
										)
										: null}
									<div class="rdesk-dlg__field">
										<label class="rdesk-dlg__label" for="rdesk-notes">
											Notes — kept with the report
										</label>
										<Textarea
											id="rdesk-notes"
											value={notes}
											rows={3}
											autoResize
											maxRows={10}
											maxLength={2000}
											fluid
											disabled={busy.value}
											placeholder="What you found, and why."
										/>
									</div>
									{confirming.value && form.outcome
										? (
											<div class="rdesk-dlg__confirm" role="alert">
												<Message severity="warning" variant="subtle" size="sm">
													{confirmLine(form, item, start)}
												</Message>
												<div class="rdesk-dlg__actions">
													<Button
														label="Back"
														severity="secondary"
														variant="text"
														disabled={busy.value}
														onClick={() => (confirming.value = false)}
													/>
													<Button
														label={form.outcome === "actioned"
															? "Confirm and penalise"
															: "Confirm dismissal"}
														severity={form.outcome === "actioned" ? "danger" : "primary"}
														loading={busy.value}
														disabled={!!problem}
														onClick={() => void resolve()}
													/>
												</div>
											</div>
										)
										: (
											<div class="rdesk-dlg__actions">
												{problem
													? <p class="rdesk-dlg__meta" id="rdesk-problem">{problem}</p>
													: null}
												<Button
													label="Record decision"
													disabled={!!problem}
													aria-describedby={problem ? "rdesk-problem" : undefined}
													onClick={() => {
														failure.value = null;
														confirming.value = true;
													}}
												/>
											</div>
										)}
								</section>
							)
							: (
								<section class="rdesk-dlg__section" aria-label="Resolution">
									<h3 class="rdesk-dlg__heading">Resolution</h3>
									<div>
										<Tag
											value={item.status === "actioned" ? "Actioned" : "Dismissed"}
											severity={item.status === "actioned" ? "danger" : "secondary"}
											variant="subtle"
											rounded
										/>
									</div>
									<p class="rdesk-dlg__meta">{resolvedLine(item, Date.now())}</p>
									{item.resolutionNotes
										? <p class="rdesk-dlg__text">{item.resolutionNotes}</p>
										: null}
								</section>
							)}
					</div>
				)
				: null}
		</Dialog>
	);
}
