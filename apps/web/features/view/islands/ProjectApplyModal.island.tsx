import type { JSX } from "preact";
import { useComputed, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { InlineNotice } from "@projective/ui/feedback";
import {
	Button,
	ButtonContentTransition,
	FormControl,
	Select,
	SelectButton,
	Textarea,
} from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import "@features/profile/styles/profile-hire.css";
import "../styles/service-booking.css";
import "../styles/project-apply.css";
import "@features/proposals/styles/proposals.css";
import type { ProjectStage } from "@projective/types/explore";
import { HIRE_MESSAGE_MAX, type SentApplication } from "@projective/types/projects";
import {
	type IntakeAnswers,
	type IntakeField,
	type IntakeRefusal,
	intakeRefusal,
	IntakeRefusalCode,
	normaliseIntakeAnswers,
} from "@projective/types/services";
import {
	focusFirstRefused,
	IntakeFields,
} from "@features/profile/components/hire/IntakeFields.tsx";
import { workspaceHref, type WorkspaceSummary } from "@projective/types/workspace";
import { WorkspaceService } from "@web/features/workspaces/core/WorkspaceService.ts";
import { AllowanceService } from "@features/proposals/core/AllowanceService.ts";
import {
	type AllowanceSnapshot,
	disclosureLine,
} from "@features/proposals/core/allowance-model.ts";
import {
	afterApplied,
	ensureAllowance,
	refreshSentProposals,
	sentProposals,
	simulated,
	withdrawProposal,
} from "@features/proposals/core/allowance-state.ts";
import { AllowanceNotice } from "@features/proposals/components/AllowanceNotice.tsx";
import { PayoutGateLink } from "@features/settings/components/PayoutGateLink.tsx";
import { SplitModal } from "@web/features/profile/components/hire/SplitModal.tsx";
import { CtaButton } from "../components/CtaButton.tsx";
import { OfferLedger } from "../components/OfferLedger.tsx";
import { applyLedger } from "../core/conversion-ledger.ts";
import type { OfferSummary } from "../core/offer-summary.ts";
import { stageSeatWords } from "../core/project-view-model.ts";
import { useCtaFeedback } from "../core/cta-feedback.ts";
import { applyOpen, applyProjectSlug, openApplyWithConsent } from "../core/view-state.ts";
import { ClientTrustDialog } from "@features/reviews/components/ClientTrustDialog.tsx";
import {
	APPLY_AS_SELF as SELF,
	applyAsDefault,
	type ApplyRefusal,
	eligibilityRefusal,
	showsRefusal,
} from "../core/apply-as.ts";

export interface ProjectApplyModalProps {
	/** The listing's project slug (`prj-…`). */
	projectSlug: string;
	title: string;
	stages: readonly ProjectStage[];
	/**
	 * The team the session is acting as, when the route knows it; otherwise the modal reads it from the
	 * team roster. Either way it becomes the default applicant only when the viewer may bind it
	 * (`applyAsDefault`, Decision #154 (c)).
	 */
	actingTeamId?: string | null;
	/** The listing as the page names it: the offer column's cover, title and owner. */
	summary?: OfferSummary | null;
	/** The project's currency (ISO-4217); every stage price is quoted in it. */
	currency?: string;
	/** The project's screening questions (Decision #779); none asks only for the cover note. */
	questions?: readonly IntakeField[];
}

/**
 * ProjectApplyModal — the listing's one application surface (`DESIGN_SYSTEM.md` §D.7): which stage
 * (and role), who applies (you, or a team you may bind), an optional cover note, and the proposal
 * allowance's **pre-flight gate**, in the shared two-column conversion frame (`SplitModal`): the inputs
 * on the left, the chosen opening (stage, role, ticket price, open seats) on the right. Stages are
 * pills named without their order number, each with its price and open seats as a sub-line.
 *
 * Mounted ONCE per listing page by `EntityViewPage` (outside the lane and the bar, which hide each
 * other by `display`), and opened by the shared `ProjectCtaRig` / `ProjectActions` through `applyOpen`.
 *
 * # The gate
 *
 * On open, and whenever the applicant changes, it reads that applicant's allowance
 * (`GET /api/user/allowance?as=self | ?team=`). When the status says the application would be refused —
 * an enforced empty buffer or spent week, an unpublished team (with **Open settings** to publish it), a
 * one-member team, a team the viewer may not bind — the submit stays disabled and an `AllowanceNotice`
 * says why, with a live countdown to the next token. While
 * enforcement is off (Decision #58's switch) the same notice says it will still go through, and submit
 * stays enabled. The server's `422` is the backstop for everything this cannot know.
 *
 * # Apply as
 *
 * The field renders only when the viewer has a team to apply as; with none, the applicant is always
 * the viewer and there is nothing to choose. While the shell is acting as a team the viewer may bind (`bind_seat`), "Apply as" opens on that team;
 * otherwise on "Yourself" (Decision #154 (c), `apply-as.ts`). A pick the reader makes is never
 * overridden. A refusal the server gives for the team itself — unpublished, under two members, or a
 * viewer who may not bind it (B2) — is stated as this modal's `InlineNotice`, not as an error line.
 *
 * # Already applied
 *
 * The viewer's pending proposals on this project are listed first, each with **Withdraw proposal
 * (refunds 1 proposal)**; a withdrawal re-reads the shared store, so the lane's "N ready", the header
 * popover and the CTA's "Applied" all move with no reload.
 */
export default function ProjectApplyModal(
	{
		projectSlug,
		title,
		stages,
		actingTeamId = null,
		summary = null,
		currency = "USD",
		questions = [],
	}: ProjectApplyModalProps,
): JSX.Element {
	const open = applyOpen;
	const accepting = stages.filter((s) => s.acceptingApplications);

	const mask = useMaskFigures();
	const applicant = useSignal<string>(SELF);
	/** Whether the reader chose an applicant on this page — the default never overrides a choice. */
	const picked = useSignal(false);
	/** The team the session is acting as: the route's, else the team roster's `actingId`. */
	const actingTeam = useSignal<string | null>(actingTeamId);
	const teams = useSignal<readonly WorkspaceSummary[] | null>(null);
	const stage = useSignal<string>(accepting[0]?.id ?? "");
	const role = useSignal<string>("");
	const note = useSignal("");
	const read = useSignal<AllowanceSnapshot | null>(null);
	const readError = useSignal<string | null>(null);
	const reading = useSignal(false);
	const error = useSignal<string | null>(null);
	const errorDetails = useSignal<unknown>(null);
	/** A refusal for the team itself (B2), stated as the modal's notice. */
	const refusal = useSignal<ApplyRefusal | null>(null);
	const confirming = useSignal<string | null>(null);
	const withdrawing = useSignal<string | null>(null);
	const announcement = useSignal("");
	const cta = useCtaFeedback();
	const firstRef = useRef<HTMLDivElement>(null);
	/** The screening answers (Decision #779), keyed by question id, held by the listing's own rule. */
	const answers = useSignal<IntakeAnswers>({});
	/** Whether Send was pressed: before it nothing paints (§A.7.5), after it the rule re-runs per answer. */
	const attempted = useSignal(false);
	const answerBlock = useSignal<IntakeRefusal | null>(null);
	/** Bumped on each refused send, so focus lands on the refused question after it renders. */
	const refusedAttempts = useSignal(0);
	const formRef = useRef<HTMLDivElement>(null);

	// Once refused, the rule re-runs on every answer, so a question since answered stops saying so.
	useSignalEffect(() => {
		const given = answers.value;
		if (!attempted.peek()) return;
		answerBlock.value = intakeRefusal(questions, given);
	});

	useEffect(() => {
		if (refusedAttempts.value === 0) return;
		focusFirstRefused(formRef.current);
	}, [refusedAttempts.value]);

	// Seed the page's slug so "Applied" can be derived, and read the stores once (external fetches).
	useEffect(() => {
		applyProjectSlug.value = projectSlug;
		void refreshSentProposals();
		ensureAllowance();
	}, [projectSlug]);

	/** Read the selected applicant's allowance — the subject this application would be metered against. */
	async function readApplicant(): Promise<void> {
		const who = applicant.peek();
		reading.value = true;
		const res = await AllowanceService.status(who === SELF ? { personal: true } : { teamId: who });
		reading.value = false;
		if (applicant.peek() !== who) return; // the picker moved on while this was in flight
		read.value = res.status ? { status: res.status, receivedAt: Date.now() } : null;
		readError.value = res.status
			? null
			: res.code === 403
			? "You aren't an active member of that team."
			: null;
	}

	/**
	 * On open: (once) the teams the viewer could apply for, then the default applicant — the acting team
	 * when the viewer may bind it, read from that team's allowance — and the applicant's allowance.
	 */
	async function prepare(): Promise<void> {
		reading.value = true;
		if (teams.peek() === null) {
			const res = await WorkspaceService.roster("team");
			teams.value = res.ok && res.data ? res.data.items.filter((t) => t.status !== "archived") : [];
			if (!actingTeam.peek() && res.ok && res.data?.actingId) actingTeam.value = res.data.actingId;
		}
		const acting = actingTeam.peek();
		const offered = (teams.peek() ?? []).map((t) => t.id);
		if (!picked.peek() && acting && offered.includes(acting)) {
			const res = await AllowanceService.status({ teamId: acting });
			if (!picked.peek()) {
				const choice = applyAsDefault({
					actingTeamId: acting,
					offeredTeamIds: offered,
					canBindSeat: res.status?.canBindSeat ?? null,
				});
				applicant.value = choice;
				if (choice === acting && res.status) {
					read.value = { status: res.status, receivedAt: Date.now() };
					readError.value = null;
					reading.value = false;
					return;
				}
			}
		}
		await readApplicant();
	}

	useSignalEffect(() => {
		if (!open.value) return;
		void prepare();
	});

	// Reset the form (not the stores) whenever the dialog closes.
	useSignalEffect(() => {
		if (open.value) return;
		note.value = "";
		error.value = null;
		errorDetails.value = null;
		refusal.value = null;
		confirming.value = null;
		cta.reset();
	});

	const snapshot = useComputed(() => simulated(read.value));
	const status = snapshot.value?.status ?? null;
	const pending: readonly SentApplication[] = (sentProposals.value ?? []).filter((row) =>
		row.projectSlug === projectSlug && row.status === "pending"
	);
	const chosenStage = accepting.find((s) => s.id === stage.value);
	const roleOptions = (chosenStage?.roles ?? []).filter((r) => r.id);
	const blocked = status ? !status.canApply : !!readError.value;
	const canSubmit = !!chosenStage && !blocked && !reading.value;
	const unpublishedTeamId = applicant.value === SELF ? actingTeam.value : applicant.value;
	const unpublishedTeam =
		status?.blockReason === "team_not_active" || refusal.value?.reason === "team_not_active"
			? (teams.value ?? []).find((t) => t.id === unpublishedTeamId) ?? null
			: null;

	const teamChoices = (teams.value ?? []).length > 0;
	const applicantOptions = [
		{ label: "Yourself", value: SELF },
		...(teams.value ?? []).map((t) => ({ label: `${t.name} (team)`, value: t.id })),
	];

	async function submit(): Promise<boolean> {
		if (!chosenStage) return false;
		error.value = null;
		errorDetails.value = null;
		refusal.value = null;
		attempted.value = true;
		const unanswered = intakeRefusal(questions, answers.value);
		answerBlock.value = unanswered;
		if (unanswered) {
			refusedAttempts.value++;
			return false;
		}
		const res = await AllowanceService.apply({
			projectId: projectSlug,
			stageId: chosenStage.id,
			roleId: role.value || null,
			message: note.value,
			teamId: applicant.value === SELF ? null : applicant.value,
			answers: normaliseIntakeAnswers(questions, answers.value),
		});
		if (!res.ok) {
			// The server held an answer to the same rule (a file no longer the applicant's own, say):
			// painted on its question, as the modal's own check would have.
			const answered = answerRefusalOf(res.errors, res.message);
			if (answered) {
				answerBlock.value = answered;
				refusedAttempts.value++;
				return false;
			}
			// A refusal for the team itself is the modal's notice; the re-read shows the current facts.
			const eligibility = eligibilityRefusal(res);
			if (eligibility) {
				refusal.value = eligibility;
				void readApplicant();
				return false;
			}
			// The client is warned and the consent was never logged (Decision #486 (C)): close this
			// modal, ask, and come back to it, so only one dialog shows.
			if (res.errors?.stageId === "client_trust_consent") {
				open.value = false;
				openApplyWithConsent(projectSlug);
				return false;
			}
			error.value = res.message ?? "That application couldn't be sent.";
			errorDetails.value = res.details ?? null;
			// A refusal from the gate means the meter moved under us — show the current figures.
			if (res.errors?.allowance) void readApplicant();
			return false;
		}
		afterApplied();
		void readApplicant();
		announcement.value = `Proposal sent to ${title}.`;
		setTimeout(() => (open.value = false), 1200);
		return true;
	}

	async function withdraw(row: SentApplication): Promise<void> {
		withdrawing.value = row.id;
		const result = await withdrawProposal(row.id);
		withdrawing.value = null;
		confirming.value = null;
		announcement.value = result.ok
			? "Proposal withdrawn. One proposal returned to this week's allowance."
			: result.message;
		void readApplicant();
	}

	const ledger = applyLedger(chosenStage ?? null, role.value, currency);

	const left = (
		<div class="sbk__form" ref={formRef}>
			{pending.length > 0 && (
				<section class="pam__pending" aria-label="Your pending proposals here">
					<p class="pam__label">You've already applied</p>
					<ul class="pam__pendinglist">
						{pending.map((row) => (
							<li key={row.id} class="pam__pendingrow">
								<span class="pam__pendingname">
									{[
										row.stageName ?? row.stageSlug,
										row.roleTitle,
										row.teamName && `as ${row.teamName}`,
									]
										.filter(Boolean).join(" · ")}
								</span>
								<span class="prop-list__status" data-status="pending">
									<span class="prop-list__dot" aria-hidden="true" />
									Awaiting approval
								</span>
								{row.canWithdraw
									? confirming.value === row.id
										? (
											<span class="pam__pendingactions">
												<button
													type="button"
													class="prop-list__btn prop-list__btn--danger"
													disabled={withdrawing.value === row.id}
													onClick={() => void withdraw(row)}
												>
													<ButtonContentTransition>
														{withdrawing.value === row.id ? "Withdrawing…" : "Confirm withdraw"}
													</ButtonContentTransition>
												</button>
												<button
													type="button"
													class="prop-list__btn"
													onClick={() => (confirming.value = null)}
												>
													Keep
												</button>
											</span>
										)
										: (
											<button
												type="button"
												class="prop-list__btn"
												onClick={() => (confirming.value = row.id)}
											>
												Withdraw proposal (refunds 1 proposal)
											</button>
										)
									: null}
							</li>
						))}
					</ul>
				</section>
			)}

			{accepting.length === 0
				? <p class="pam__none">No stage on this project is taking applications right now.</p>
				: (
					<>
						<div class="pam__scope" ref={firstRef} tabIndex={-1}>
							<FormControl label="Stage" collapseHint>
								{(a) => (
									<SelectButton
										id={a.id}
										aria-describedby={a.describedBy}
										aria-label="Stage"
										value={stage}
										fluid
										options={accepting.map((s) => ({
											label: s.name,
											value: s.id,
											description: mask(stageFacts(s)),
										}))}
										onValueChange={(v) => {
											stage.value = typeof v === "string" ? v : stage.peek();
											role.value = "";
										}}
									/>
								)}
							</FormControl>
						</div>

						{roleOptions.length > 0 && (
							<FormControl label="Role" collapseHint>
								{(a) => (
									<Select
										id={a.id}
										aria-describedby={a.describedBy}
										value={role}
										fluid
										aria-label="Role"
										options={[
											{ label: "Any role on this stage", value: "" },
											...roleOptions.map((r) => ({ label: r.name, value: r.id ?? "" })),
										]}
										onValueChange={(v) => (role.value = v ?? "")}
									/>
								)}
							</FormControl>
						)}

						{teamChoices && (
							<FormControl label="Apply as" collapseHint>
								{(a) => (
									<Select
										id={a.id}
										aria-describedby={a.describedBy}
										value={applicant}
										fluid
										aria-label="Apply as"
										options={applicantOptions}
										onValueChange={(v) => {
											picked.value = true;
											applicant.value = v ?? SELF;
											refusal.value = null;
											void readApplicant();
										}}
									/>
								)}
							</FormControl>
						)}

						{questions.length > 0 && (
							<section class="pam__questions" aria-labelledby="pam-questions">
								<h3 class="pam__label" id="pam-questions">The client asks</h3>
								<IntakeFields
									fields={questions}
									answers={answers}
									refusal={attempted.value ? answerBlock.value : null}
									idPrefix="pam-q"
								/>
							</section>
						)}

						<FormControl
							label="Cover note"
							hint="Optional. It opens your conversation with the client."
							collapseHint
						>
							{(a) => (
								<Textarea
									id={a.id}
									aria-describedby={a.describedBy}
									value={note}
									rows={4}
									autoResize
									maxRows={10}
									maxLength={HIRE_MESSAGE_MAX}
									fluid
									aria-label="Cover note"
									placeholder="A line on why you fit this stage: similar work, availability, your approach."
									onValueChange={(v) => (note.value = v)}
								/>
							)}
						</FormControl>
					</>
				)}

			{snapshot.value ? <AllowanceNotice snapshot={snapshot.value} /> : null}
			{showsRefusal(refusal.value, status?.blockReason)
				? (
					<InlineNotice
						align="start"
						class="prop-notice"
						assertive
						icon={<Icon name="info" size="sm" />}
						text={refusal.value.text}
					/>
				)
				: null}
			{unpublishedTeam
				? (
					<a
						class="ui-button ui-button--neutral ui-button--outlined ui-button--size-sm pam__settings"
						href={workspaceHref("team", unpublishedTeam.handle, "settings")}
					>
						<span class="ui-button__label">Open settings</span>
					</a>
				)
				: null}
			{readError.value ? <p class="pam__error" role="alert">{readError.value}</p> : null}
			{error.value
				? (
					<p class="pam__error" role="alert">
						{error.value} <PayoutGateLink details={errorDetails.value} />
					</p>
				)
				: null}
		</div>
	);

	return (
		<>
			<SplitModal
				open={open}
				title={`Apply to ${title}`}
				subtitle={chosenStage ? `Proposal for ${chosenStage.name}` : "Proposal"}
				left={left}
				right={summary ? <OfferLedger summary={summary} ledger={ledger} protection={null} /> : null}
				asideLabel="What you're applying for"
				summary={
					<>
						<span class="sbk__summarymain">
							{status ? `Uses ${disclosureLine(status)}` : "Applying uses 1 proposal token."}
						</span>
						{teamChoices && applicant.value !== SELF && (
							<span class="sbk__summarynote">
								As {(teams.value ?? []).find((t) => t.id === applicant.value)?.name ?? "your team"}
							</span>
						)}
					</>
				}
				actions={
					<>
						<Button
							variant="text"
							severity="secondary"
							label="Cancel"
							onClick={() => (open.value = false)}
						/>
						<CtaButton
							label="Send proposal"
							settledLabel="Sent"
							phase={cta.phase}
							variant="filled"
							disabled={!canSubmit}
							icon={<Icon name="send" size="sm" aria-hidden />}
							fluid={false}
							onClick={() => void cta.run(submit)}
						/>
					</>
				}
				initialFocusRef={firstRef}
				onClose={() => (open.value = false)}
				class="sbk-split pam"
			/>
			<p class="ui-visually-hidden" role="status" aria-live="polite">{announcement.value}</p>
			<ClientTrustDialog />
		</>
	);
}

/**
 * A screening refusal the server sent as `answers.<questionId>` (Decision #779), in the shape the
 * renderer paints; `null` when the refusal is about something else.
 */
function answerRefusalOf(
	errors: Record<string, string> | undefined,
	message: string | undefined,
): IntakeRefusal | null {
	const entry = Object.entries(errors ?? {}).find(([key]) => key.startsWith("answers."));
	if (!entry) return null;
	const code = IntakeRefusalCode.safeParse(entry[1]);
	return {
		fieldId: entry[0].slice("answers.".length),
		code: code.success ? code.data : "required",
		message: message ?? "Answer this question to apply.",
	};
}

/** A stage's pill sub-line: its ticket price and the seats still open. */
function stageFacts(stage: ProjectStage): string {
	// Shorter than the page's own words, so the pill keeps to one line.
	const seats = stage.unlimitedSeats ? "Any number of seats" : stageSeatWords(stage);
	return [stage.price.label, seats].filter(Boolean).join(" · ");
}
