import type { JSX } from "preact";
import { useMemo } from "preact/hooks";
import { computed, useSignal } from "@preact/signals";
import { Button, DatePicker, MultiSelect, Select, SelectButton } from "@projective/ui/fields";
import { RichTextEditor } from "@projective/ui/editor";
import { HintPopover, Tooltip } from "@projective/ui/feedback";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import { TabStrip } from "@projective/ui/navigation";
import { Icon } from "@projective/ui/icons";
import { sanitizeRichText } from "@projective/types/richtext";
import {
	ASSIGNMENT_MODE_LABEL,
	type BoardCard,
	type BoardStageRef,
	formatTicketMoney,
	INTENSITY_PRICE_MULTIPLIER,
	LOCKED_INTENSITY_HINT,
	type ShippingAssignmentMode,
	STAGE_DISPLAY_TONE,
	stageDisplayLine,
	stageIntensityLocked,
	TICKET_INTENSITY_HINT,
	TICKET_INTENSITY_LABEL,
	type TicketIntensity,
	type TicketStageRef,
	type TicketTask,
} from "../../types/projects-types.ts";
import { statusLabel, statusTone } from "../../core/board-model.ts";
import {
	formatDueDate,
	fromDateInput,
	priceMultiplierText,
	readerPriceLabel,
	stageIntensityOptions,
	toDateInput,
} from "../../core/ticket-model.ts";
import type { TicketStageView } from "../../core/ticket-view.ts";
import { TaskListEditor } from "./TaskListEditor.tsx";
import { UserAvatar } from "@web/components/UserAvatar.tsx";
import { fundingAskSentence } from "../../core/funding-ui.ts";
import type { FundingAsk } from "@projective/types/finance";
import { clientFeeFor } from "@projective/types/finance/fee";
import { belowMinimumNote } from "@features/payments/core/service-fee.ts";

/**
 * StageInspector — the modal's right panel while a stage is selected on the Stages tab.
 *
 * It renders in the modal's OWN side panel rather than a nested one of its own. A panel inside a
 * panel inside a dialog is three boxes competing to be the thing you are reading, and it left the
 * ticket with two places a stage could be configured; there is now one.
 *
 * Two tabs, split by who owns the content. **This ticket** is the ticket's slice of the stage: what
 * it must deliver, how hard it is, and the steps it breaks into — all of it the ticket's own property
 * and editable by the client who is composing it. **Stage overview** is the stage as it already
 * exists: its standing brief, its roster, the work already routed through it, and the client's
 * operating settings. None of that is editable here, because changing a stage is a different act from
 * configuring a ticket, and conflating the two is how a client edits the pipeline while believing
 * they are editing one ticket.
 *
 * A stage sold at one fixed intensity (the seller's term, {@link BoardStageRef.intensityLocked}) reads
 * its intensity and price as Meta text rather than offering them: a client cannot discount it.
 *
 * A stage the ticket does not run through yet opens here too, so it can be read and configured
 * before it is added; its settings go with it when it is, and it offers no step to run in.
 *
 * One stage setting is set here: **Routing** (Decision #547), the client's Open pull ⇄ Manual switch,
 * where the stage's routing is read. It is saved at once through its own door, never with the ticket,
 * and only where the host passes {@link StageInspectorProps.routing}.
 */
export interface StageInspectorProps {
	item: TicketStageView;
	/** Tickets already routed through this stage — the load the client is adding to. */
	stageTickets: BoardCard[];
	/** What the stage's tickets ask the client to pay, as the server summed it (`BoardStageRef.fundingAsk`). */
	owed: FundingAsk | null;
	editable: boolean;
	/** Why this stage's place in the pipeline is locked, or `null`. */
	lock: string | null;
	/** The engagement's currency (`BoardCard.currency`). */
	currency: string;
	/** Whether the reader is the side that pays, who reads what the stage costs with the service fee. */
	payer: boolean;
	/** Whether the engagement lets a ticket carry a due date; off, the stage's Due date is withdrawn. */
	dueDates: boolean;
	/** Whether the ticket runs through this stage; `false` for an available stage being inspected. */
	included: boolean;
	/** The ticket's other included stages, in pipeline order. */
	peers: readonly StageInspectorPeer[];
	/** The stages this one runs in parallel with — its step's other members. */
	mates: readonly string[];
	/** Add an available stage to the ticket, with why it is refused; `null` where it cannot be. */
	include: { refusal: string | null; run: () => void } | null;
	/** Run the stage on its own step, or in parallel with its neighbour. */
	onParallel: (parallel: boolean) => void;
	/** Make the stage's step exactly it and `mates`. */
	onRunsWith: (mates: string[]) => void;
	/**
	 * `close` in the side panel beside the stage list; `back` where the inspector REPLACES the list
	 * (the create pane, the narrow Stages tab), so leaving it returns to the stages.
	 */
	nav?: "close" | "back";
	onClose: () => void;
	onPatch: (patch: Partial<TicketStageRef>) => void;
	/**
	 * This ticket's funding line, when the inspected stage is the one the ticket sits in — status only:
	 * the footer owns the action, so the panel never offers it a second time.
	 */
	funding?: JSX.Element | null;
	/**
	 * The stage's routing switch (Decision #547), when the viewer may route it; `null` or absent and
	 * Routing reads as a fact.
	 */
	routing?: { busy: boolean; onChange: (mode: ShippingAssignmentMode) => void } | null;
}

/** Another included stage, as the "runs in parallel with" picker lists it. */
export interface StageInspectorPeer {
	stageId: string;
	name: string;
}

const ROUTING_OPTIONS: { value: ShippingAssignmentMode; label: string }[] = [
	{ value: "open_pull", label: "Open pull" },
	{ value: "manual", label: "Manual" },
];

const ROUTING_HINT: Record<ShippingAssignmentMode, string> = {
	open_pull: "Any freelancer hired on this stage claims its Ready tickets.",
	manual: "You assign each ticket to someone hired here; they accept it to start.",
};

/** The client's Open pull ⇄ Manual switch; a planned mode a stage still carries reads as its label. */
function RoutingField(
	{ stage, routing }: {
		stage: BoardStageRef;
		routing: { busy: boolean; onChange: (mode: ShippingAssignmentMode) => void };
	},
): JSX.Element {
	const mode = stage.assignmentMode;
	const shipping = mode === "open_pull" || mode === "manual";
	const bind = useMemo(() => computed(() => mode), [mode]);
	return (
		<div class="tkc-field">
			<span class="tkc-label" id="tkc-stage-routing-label">Routing</span>
			<SelectButton
				size="sm"
				options={ROUTING_OPTIONS}
				value={bind}
				disabled={routing.busy}
				aria-labelledby="tkc-stage-routing-label"
				onValueChange={(v) => {
					if ((v === "open_pull" || v === "manual") && v !== mode) routing.onChange(v);
				}}
			/>
			<p class="tkc-insp__none">
				{shipping
					? ROUTING_HINT[mode]
					: `${
						ASSIGNMENT_MODE_LABEL[mode]
					} is planned and not available yet. Choose how this stage routes work.`}
			</p>
		</div>
	);
}

type RunMode = "sequential" | "parallel";

const RUN_OPTIONS: { value: RunMode; label: string }[] = [
	{ value: "sequential", label: "Sequentially" },
	{ value: "parallel", label: "In parallel" },
];

const RUN_HINT: Record<RunMode, string> = {
	sequential: "Runs as a step of its own, once the step before it is approved.",
	parallel: "Starts together with the stages picked here, as one step.",
};

/** How this ticket's price in a stage was reached, in words, beside the figure. */
function priceBasis(
	ref: TicketStageRef,
	stage: BoardStageRef | null,
	baseCents: number | null,
	currency: string,
	payer: boolean,
): string {
	const label = TICKET_INTENSITY_LABEL[ref.intensity];
	if (stageIntensityLocked(stage)) return `Fixed price · ${label} intensity`;
	const own = (ref.intensity === "low" && typeof stage?.lowPriceCents === "number") ||
		(ref.intensity === "high" && typeof stage?.highPriceCents === "number");
	if (own) return `The provider's ${label} price`;
	if (baseCents === null) return "This stage has no ticket rate yet";
	return `${formatTicketMoney(baseCents, currency)} base${
		payer ? " before the fee" : ""
	} · ${label} intensity (${priceMultiplierText(INTENSITY_PRICE_MULTIPLIER[ref.intensity])})`;
}

/** The stage's intensity pricing, as the overview's operating settings state it. */
function pricingTerms(stage: BoardStageRef, currency: string, payer: boolean): string {
	if (stageIntensityLocked(stage)) return "One fixed intensity and price, set by the provider";
	const tiers: string[] = [];
	if (typeof stage.lowPriceCents === "number") {
		tiers.push(`Low ${readerPriceLabel(stage.lowPriceCents, currency, payer)}`);
	}
	if (typeof stage.highPriceCents === "number") {
		tiers.push(`High ${readerPriceLabel(stage.highPriceCents, currency, payer)}`);
	}
	return tiers.length > 0 ? `Tiered · ${tiers.join(" · ")}` : "Tiered · 0.75× · 1.0× · 1.5×";
}

/** One label/value line in the operating-metadata list. */
function Fact({ label, children }: { label: string; children: JSX.Element | string }): JSX.Element {
	return (
		<div class="tkc-fact">
			<dt class="tkc-fact__k">{label}</dt>
			<dd class="tkc-fact__v">{children}</dd>
		</div>
	);
}

/** A configuration field the viewer reads rather than sets, in the same label-over-value shape. */
function Readout(
	{ label, children }: { label: string; children: JSX.Element | string },
): JSX.Element {
	return (
		<div class="tkc-field">
			<span class="tkc-label">{label}</span>
			<div class="tkc-readout">{children}</div>
		</div>
	);
}

function RunsField(props: StageInspectorProps): JSX.Element {
	const { peers, mates, lock } = props;
	const mode: RunMode = mates.length > 0 ? "parallel" : "sequential";
	const matesKey = mates.join("|");
	const modeBind = useMemo(() => computed(() => mode), [mode]);
	const matesBind = useMemo(() => computed(() => [...mates]), [matesKey]);
	const nameOf = (id: string) => peers.find((p) => p.stageId === id)?.name ?? "";

	if (!props.editable || lock) {
		return (
			<Readout label="Runs">
				{mode === "parallel"
					? `In parallel with ${mates.map(nameOf).filter(Boolean).join(", ")}`
					: "Sequentially"}
			</Readout>
		);
	}

	return (
		<div class="tkc-field">
			<span class="tkc-label" id="tkc-stage-runs-label">Runs</span>
			<SelectButton
				size="sm"
				options={RUN_OPTIONS}
				value={modeBind}
				aria-labelledby="tkc-stage-runs-label"
				onValueChange={(v) => {
					if (v === "parallel" || v === "sequential") props.onParallel(v === "parallel");
				}}
			/>
			{mode === "parallel"
				? (
					<MultiSelect
						size="sm"
						options={peers.map((p) => ({ value: p.stageId, label: p.name }))}
						value={matesBind}
						placeholder="Pick the stages it runs alongside"
						aria-label={`Stages ${props.item.ref.name} runs in parallel with`}
						onValueChange={(next) => props.onRunsWith(next)}
					/>
				)
				: null}
			<p class="tkc-hint">{RUN_HINT[mode]}</p>
		</div>
	);
}

/** The inspector's one tab panel; its content follows the active tab. */
const PANEL_ID = "tkc-insp-panel";

export function StageInspector(props: StageInspectorProps): JSX.Element {
	const { item, stageTickets, editable, currency, included } = props;
	const { ref, stage, costCents, workload } = item;
	const tab = useSignal<"overview" | "config">("config");

	/** The TabStrip names each tab `{PANEL_ID}-tab-{key}`, so the one panel labels itself by it. */
	const tabId = (t: string) => `${PANEL_ID}-tab-${t}`;
	const baseCents = ref.unitPriceCents ?? stage?.unitPriceCents ?? null;
	const mask = useMaskFigures();
	const owedSentence = fundingAskSentence(props.owed, formatTicketMoney, "work");
	const owed = owedSentence ? mask(owedSentence) : null;
	const fixed = stageIntensityLocked(stage);
	const back = props.nav === "back";
	const tooLow = belowMinimumNote(costCents, currency);

	return (
		<aside
			class="tkc-insp"
			data-stage-id={ref.stageId}
			aria-label={`${ref.name} details`}
			tabIndex={-1}
		>
			<header class="tkc-insp__head">
				{back
					? (
						<Tooltip content="All stages">
							<button
								type="button"
								class="tkc-insp__close"
								aria-label="Back to all stages"
								onClick={props.onClose}
							>
								<Icon name="arrow-left" size="sm" />
							</button>
						</Tooltip>
					)
					: null}
				<div class="tkc-insp__ident">
					<span class="tkc-insp__eyebrow">
						{included ? `Step ${item.band + 1}` : "Not in this ticket"}
					</span>
					<h3 class="tkc-insp__title">{ref.name}</h3>
				</div>
				{back ? null : (
					<button
						type="button"
						class="tkc-insp__close"
						aria-label="Close stage details"
						onClick={props.onClose}
					>
						<Icon name="close" size="sm" />
					</button>
				)}
			</header>

			<div class="tkc-insp__price">
				<span class="tkc-insp__amount">
					{costCents === null ? "Not priced" : readerPriceLabel(costCents, currency, props.payer)}
				</span>
				{props.payer && costCents !== null && costCents > 0
					? (
						<span class="tkc-insp__amountsub">
							Includes {formatTicketMoney(clientFeeFor(costCents, currency), currency)} service fee
						</span>
					)
					: null}
				<span class="tkc-insp__amountsub">
					{priceBasis(ref, stage, baseCents, currency, props.payer)}
				</span>
				{tooLow ? <span class="tkc-insp__amountsub">{tooLow}</span> : null}
			</div>
			{props.funding ? <div class="tkc-insp__funding">{props.funding}</div> : null}

			<TabStrip
				label="Stage panel"
				tone="lane"
				class="tkc-insp__tabs"
				items={[
					{ key: "config", label: "This ticket" },
					{ key: "overview", label: "Stage overview" },
				]}
				activeKey={tab.value}
				panelId={PANEL_ID}
				onSelect={(key) => (tab.value = key)}
			/>

			{tab.value === "config"
				? (
					<div
						class="tkc-insp__body"
						id={PANEL_ID}
						role="tabpanel"
						aria-labelledby={tabId("config")}
					>
						{props.include
							? (
								<div class="tkc-insp__join">
									<p class="tkc-insp__joinnote">
										Settings made here go with this stage when it is added to the ticket.
									</p>
									<Tooltip content={props.include.refusal ?? ""}>
										<Button
											variant="outlined"
											severity="neutral"
											size="sm"
											disabled={props.include.refusal !== null}
											icon={<Icon name="plus" size="xs" />}
											onClick={props.include.run}
										>
											Add to ticket
										</Button>
									</Tooltip>
								</div>
							)
							: null}

						<div class="tkc-field">
							<span class="tkc-label" id="tkc-stage-brief-label">What this stage delivers</span>
							{editable
								? (
									<RichTextEditor
										// Quill owns its DOM after mount and is seeded once, so a different stage has
										// to be a different editor — without the key, selecting stage B would leave
										// stage A's brief in the box and write it back on the next keystroke.
										key={ref.stageId}
										value={ref.brief}
										minRows={4}
										// The same 640px pane as the ticket description, but this editor shares a
										// 482px inspector body with the intensity override and the stage task list —
										// so its ceiling is lower, at half that body. Leaving the two editors in one
										// modal on different rules is the inconsistency this closes.
										maxAutoHeight="15rem"
										aria-label={`Brief for ${ref.name}`}
										placeholder={`Deliverables and acceptance criteria for ${ref.name}.`}
										onValueChange={(brief: string) => props.onPatch({ brief })}
									/>
								)
								: (
									<div
										class="tkc-insp__prose tkv-rich"
										aria-labelledby="tkc-stage-brief-label"
										dangerouslySetInnerHTML={{
											__html: sanitizeRichText(ref.brief) ||
												"<p>No brief was written for this stage on this ticket.</p>",
										}}
									/>
								)}
						</div>

						{editable && !fixed
							? (
								<div class="tkc-field">
									<span class="tkc-label" id="tkc-stageint-label">Intensity</span>
									<Select
										size="sm"
										value={ref.intensity}
										options={stageIntensityOptions(stage, baseCents, currency, props.payer)}
										aria-labelledby="tkc-stageint-label"
										onValueChange={(v) => {
											if (v) props.onPatch({ intensity: v as TicketIntensity });
										}}
									/>
									<p class="tkc-hint">{TICKET_INTENSITY_HINT[ref.intensity]}</p>
								</div>
							)
							: (
								<Readout label="Intensity">
									{fixed
										? (
											<Tooltip content={LOCKED_INTENSITY_HINT}>
												<span class="tkc-readout__fixed" tabIndex={0}>
													<Icon name="lock" size="xs" class="tkc-readout__mark" />
													<span>{TICKET_INTENSITY_LABEL[ref.intensity]}</span>
													<span class="tkc-readout__note">· Fixed by the provider</span>
												</span>
											</Tooltip>
										)
										: TICKET_INTENSITY_LABEL[ref.intensity]}
								</Readout>
							)}

						{included && props.peers.length > 0 ? <RunsField {...props} /> : null}

						{!props.dueDates && !ref.dueAt ? null : editable && props.dueDates
							? (
								<div class="tkc-field">
									<span class="tkc-label tkc-label--hint">
										Due date
										<HintPopover label="About stage due dates">
											The ticket is due on the latest of its stage dates.
										</HintPopover>
									</span>
									<DatePicker
										class="tkc-due"
										size="sm"
										value={toDateInput(ref.dueAt ?? null)}
										placeholder="No date"
										aria-label={`Due date in ${ref.name}`}
										dateFormat="M d, yy"
										showButtonBar
										onValueChange={(v) =>
											props.onPatch({
												dueAt: fromDateInput(Array.isArray(v) ? v[0] ?? null : v),
											})}
									/>
								</div>
							)
							: (
								<Readout label="Due date">
									{formatDueDate(ref.dueAt ?? null) ?? "No date"}
								</Readout>
							)}

						<div class="tkc-field tkc-field--grow">
							<span class="tkc-label">Steps in this stage</span>
							<TaskListEditor
								tasks={ref.tasks}
								onChange={(tasks: TicketTask[]) => props.onPatch({ tasks })}
								label={`${ref.name} steps`}
								placeholder="Add a step for this stage…"
								editable={editable}
							/>
						</div>
					</div>
				)
				: (
					<div
						class="tkc-insp__body"
						id={PANEL_ID}
						role="tabpanel"
						aria-labelledby={tabId("overview")}
					>
						{!stage
							? (
								<p class="tkc-insp__none">
									This stage has been removed from the engagement, so there is nothing left to
									describe. The ticket keeps the price it was agreed at.
								</p>
							)
							: (
								<>
									<section class="tkc-insp__sec">
										<h4 class="tkc-insp__sectitle">Stage brief</h4>
										<p class="tkc-insp__prose">
											{stage.description || "The client has not written a brief for this stage."}
										</p>
									</section>

									<section class="tkc-insp__sec">
										<h4 class="tkc-insp__sectitle">Assigned ({stage.members.length})</h4>
										{stage.members.length === 0
											? <p class="tkc-insp__none">No one is assigned to this stage yet.</p>
											: (
												<ul class="tkc-people">
													{stage.members.map((m) => (
														<li key={m.handle ?? m.name} class="tkc-people__row">
															<UserAvatar image={m.avatar ?? undefined} label={m.name} size={26} />
															<span class="tkc-people__name">{m.name}</span>
															{m.handle
																? <span class="tkc-people__handle">@{m.handle}</span>
																: null}
														</li>
													))}
												</ul>
											)}
									</section>

									<section class="tkc-insp__sec">
										<h4 class="tkc-insp__sectitle">
											Tickets in this stage ({stageTickets.length})
										</h4>
										{owed ? <p class="tkc-insp__none">{owed}</p> : null}
										{stageTickets.length === 0
											? <p class="tkc-insp__none">Nothing routed here yet.</p>
											: (
												<ul class="tkc-tix">
													{stageTickets.slice(0, 6).map((t) => (
														<li key={t.id} class="tkc-tix__row">
															<span class="tkc-tix__status" data-tone={statusTone(t.status)}>
																{statusLabel(t.status)}
															</span>
															<span class="tkc-tix__title">{t.title}</span>
														</li>
													))}
													{stageTickets.length > 6
														? <li class="tkc-tix__more">+{stageTickets.length - 6} more</li>
														: null}
												</ul>
											)}
									</section>

									<section class="tkc-insp__sec">
										<h4 class="tkc-insp__sectitle">Operating settings</h4>
										{props.routing ? <RoutingField stage={stage} routing={props.routing} /> : null}
										<dl class="tkc-facts">
											<Fact label="Status">
												<span
													class="tkc-tix__status"
													data-tone={STAGE_DISPLAY_TONE[stage.display.status]}
												>
													{stageDisplayLine(stage.display)}
												</span>
											</Fact>
											<Fact label="Ticket rate">
												{stage.unitPriceCents === null
													? "Not set"
													: `${readerPriceLabel(stage.unitPriceCents, currency, props.payer)} per ${
														fixed ? "ticket" : "standard ticket"
													}`}
											</Fact>
											<Fact label="Intensity pricing">
												{pricingTerms(stage, currency, props.payer)}
											</Fact>
											{props.routing
												? null
												: <Fact label="Routing">{ASSIGNMENT_MODE_LABEL[stage.assignmentMode]}
												</Fact>}
											<Fact label="Capacity cap">
												{stage.maxConcurrentIntensity === null
													? "No stage cap"
													: `W ${stage.maxConcurrentIntensity} per freelancer`}
											</Fact>
											<Fact label="Fund on arrival">
												{stage.chainReaction
													? "Held when the previous stage is approved"
													: "Funded by hand"}
											</Fact>
											<Fact label="This ticket consumes">
												<Tooltip content="The stage's category weight scaled by the intensity chosen for this ticket.">
													<span tabIndex={0}>
														W {workload.toFixed(2).replace(/\.00$/, "")}
													</span>
												</Tooltip>
											</Fact>
										</dl>
									</section>
								</>
							)}
					</div>
				)}
		</aside>
	);
}
