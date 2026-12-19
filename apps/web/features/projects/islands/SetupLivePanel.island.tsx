import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import { signal, useSignal } from "@preact/signals";
import "../styles/setup-live-panel.css";
import { Drawer } from "@projective/ui/feedback";
import { Button, type Option, SelectButton } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { MoneyView } from "@projective/ui/display/money";
import { clientFeeRule } from "@projective/types/finance/fee-label";
import { useMediaQuery } from "@projective/ui/navigation";
import {
	CONTEXT_PANEL_INFLOW_QUERY,
	contextDrawerOpen,
} from "@web/features/shell/core/context-panel-state.ts";
import type { ProjectSetup, ProjectSetupStep } from "../types/projects-types.ts";
import { lockedStagePriceIds, pricedAtProjectLevel } from "../types/projects-types.ts";
import { markStagesReshaped, setupDraft } from "../core/setup-store.ts";
import { patchSetup } from "../core/setup-state.ts";
import { jumpToStep, stepHref } from "../core/setup-progress.ts";
import { contractLabelOf, ESCROW_GOVERNS_NOTE } from "../core/contract-terms.ts";
import { ContractPreviewDialog } from "../components/setup/ContractPreviewDialog.tsx";
import {
	commissionWords,
	type EscrowPreview,
	escrowPreviewOf,
	fundingLine,
	LIVE_PANEL_ID,
	type PreviewStage,
	visibilityLabel,
} from "../core/escrow-preview-model.ts";
import {
	applyCoverPlan,
	type CommissionCover,
	type CommissionCoverPlan,
	commissionCoverPlan,
	revertCoverPlan,
} from "../core/fee-cover-model.ts";

/**
 * SetupLivePanel — the owner's live preview on `/projects/[slug]/details`, registered in the middle-nav
 * frame's right panel (Decision #129) by `projectPanelFor`. From 1280px it docks beside the form and the
 * header band's panel button opens and closes it (the shell's one remembered choice); below that the
 * same body slides over in a drawer, opened from the same button.
 *
 * It is the project's counterpart of the listing workspace's inspector (Decision #777): the live card,
 * then what publishing still needs, then the money. In order:
 *
 * 1. **The live card** — name, type · currency · visibility and what the whole engagement costs, on a
 *    tonal well that sets it apart from the rail around it.
 * 2. **Before you publish** — the setup ladder as the listing's checklist draws it: a check for each step
 *    done, an open ring for each still to do, and each open step a button that goes to it. A draft only:
 *    once published, the header band names what is left to fix.
 * 3. **What you pay** — pay now (the first execution band, held before work starts) against pay later
 *    (every later stage, held as it opens), and the base price the owner set against the service fees
 *    inside the total.
 * 4. **Stages and escrow** — each stage in execution order, when its money is held and what it costs.
 * 5. **Fees** — who pays what. The freelancer's commission is always taken from their payout at release
 *    (Decision #764); the switch beside it is a what-if, not a setting. "I cover it" shows the prices
 *    that still release what the owner set to a freelancer new to them, and one press writes them into
 *    the form (`fee-cover-model.ts`). Card processing is Projective's (Decision #531 (A)), so it is a
 *    locked fact rather than a choice.
 * 6. **Protections** — the agreement, No hold no work and Fair Exit, folded into one disclosure.
 *
 * The figures are the client's: this is the owner's rail, and there is no Client ⇄ Freelancer switch
 * (it read as an invitation to edit as the other side). What a freelancer is released is stated where it
 * matters, under the commission. The arithmetic is `escrow-preview-model.ts`, which is finance-model.md's.
 *
 * It reads the setup draft the body island edits, so every keystroke in the form redraws it. Its only
 * write is "Use these prices", through `patchSetup` like every stage edit, with an Undo. View terms opens
 * the agreement preview (Decision #671) over this island's own dialog; from the drawer it first lets the
 * drawer leave and parks focus on the header band's panel button, so the dialog has a live element to
 * return focus to when it closes.
 */

// #region State
/** Who the Fees section shows covering the commission. Module-level so the docked panel and the drawer agree. */
const cover = signal<CommissionCover>("payee");

/** The plan "Use these prices" last applied, for its Undo; `null` once undone or never applied. */
const appliedCover = signal<CommissionCoverPlan | null>(null);

const COVER_OPTIONS: Option[] = [
	{ value: "payee", label: "They pay it" },
	{ value: "client", label: "I cover it" },
];

/** The steps a draft's checklist lists: every rung but Publish itself, which the footer rig is. */
function checklistSteps(steps: readonly ProjectSetupStep[]): ProjectSetupStep[] {
	return steps.filter((step) => step.key !== "publish");
}
// #endregion

// #region Formatting
/** A stored `YYYY-MM-DD` delivery date as "12 Jan 2027". Fixed locale, so SSR and client agree. */
function dateLabel(value: string): string {
	const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
	if (Number.isNaN(date.getTime())) return value;
	return date.toLocaleDateString("en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
		timeZone: "UTC",
	});
}

/** The figure, or the quiet prompt an unpriced amount shows instead of a zero. */
function Figure(
	{ minor, currency, size = "body", tone }: {
		minor: number | null;
		currency: string;
		size?: "figure" | "key" | "body" | "micro";
		tone?: "fee" | "muted";
	},
): JSX.Element {
	if (minor === null) return <span class="psu-live__unpriced">Not priced yet</span>;
	return <MoneyView minor={minor} currency={currency} exact size={size} tone={tone} />;
}

/** "1 stage" · "3 stages", in the engagement's own noun. */
function countOf(n: number, noun: string): string {
	return `${n} ${noun}${n === 1 ? "" : "s"}`;
}
// #endregion

// #region Live card
/** The engagement as the panel knows it, on its tonal well: name, type · currency · visibility, total. */
function LiveCard({ preview }: { preview: EscrowPreview }): JSX.Element {
	const meta = [
		preview.typeLabel ?? (preview.session ? "Sessions" : null),
		preview.currency,
		visibilityLabel(preview.visibility),
	].filter(Boolean).join(" · ");

	return (
		<div class="psu-live-card">
			<p class="psu-live-card__title" data-empty={preview.title === "" || undefined}>
				{preview.title || "Untitled project"}
			</p>
			<p class="psu-live-card__meta">{meta}</p>
			<div class="psu-live-card__total">
				<span class="psu-live__label">
					{preview.perTicket ? "Per ticket, across every stage" : "Total across every stage"}
				</span>
				{preview.totalCents === null
					? (
						<span class="psu-live__prompt">
							Price {preview.staged ? "a stage" : "the project"} to see the total.
						</span>
					)
					: <Figure minor={preview.totalCents} currency={preview.currency} size="figure" />}
				<FeeInside minor={preview.clientFeeTotalCents} currency={preview.currency} />
			</div>
		</div>
	);
}

/** The client's service fee inside the figure above it; nothing while there is none to state. */
function FeeInside(
	{ minor, currency }: { minor: number | null; currency: string },
): JSX.Element | null {
	if (minor === null || minor <= 0) return null;
	return (
		<p class="psu-live__breakdown">
			<span>includes</span>
			<MoneyView minor={minor} currency={currency} exact size="micro" tone="fee" />
			<span>service fee</span>
		</p>
	);
}
// #endregion

// #region Checklist
/**
 * What publishing still needs, as the listing inspector's checklist draws it: unboxed rows, a check or
 * an open ring, never colour alone. An open step is a button that goes to its field.
 */
function SetupReadiness(
	{ steps, idBase, onJump }: {
		steps: readonly ProjectSetupStep[];
		idBase: string;
		onJump: (step: ProjectSetupStep) => void;
	},
): JSX.Element {
	const headingId = `psu-live-ready-${idBase}-h`;
	const ready = steps.every((step) => !step.required || step.done);
	return (
		<section class="psu-live-ready" aria-labelledby={headingId}>
			<h2 class="psu-live__section" id={headingId}>
				{ready ? "Ready to publish" : "Before you publish"}
			</h2>
			<ul class="psu-live-ready__list">
				{steps.map((step) => {
					const content = (
						<>
							<Icon name={step.done ? "check" : "circle"} size="sm" />
							<span class="ui-visually-hidden">{step.done ? "Done: " : "To do: "}</span>
							<span class="psu-live-ready__label">{step.label}</span>
							{!step.required && <span class="psu-live-ready__meta">Optional</span>}
						</>
					);
					return (
						<li
							class="psu-live-ready__item"
							key={step.key}
							data-done={step.done ? "true" : undefined}
						>
							{step.done ? content : (
								<button
									type="button"
									class="psu-live-ready__jump"
									title={step.hint || undefined}
									onClick={() => onJump(step)}
								>
									{content}
								</button>
							)}
						</li>
					);
				})}
			</ul>
		</section>
	);
}
// #endregion

// #region What you pay
/** One labelled figure of the breakdown, with an optional line of explanation under its label. */
function Line(
	{ label, note, minor, currency, total }: {
		label: string;
		note?: string;
		minor: number | null;
		currency: string;
		total?: boolean;
	},
): JSX.Element {
	return (
		<div class="psu-live-pay__row" data-total={total || undefined}>
			<dt class="psu-live-pay__label">
				<span class="psu-live-pay__name">{label}</span>
				{note && <span class="psu-live-pay__note">{note}</span>}
			</dt>
			<dd class="psu-live-pay__figure">
				<Figure minor={minor} currency={currency} size={total ? "key" : "body"} />
			</dd>
		</div>
	);
}

/** Pay now against pay later, then the base price against the service fees. */
function WhatYouPay({ preview, idBase }: { preview: EscrowPreview; idBase: string }): JSX.Element {
	const headingId = `psu-live-pay-${idBase}-h`;
	const { currency } = preview;
	// A personal stage (Decision #779) is never paid, so it never makes a Pay later line on its own.
	const hasLater = preview.stages.some((s) =>
		s.funding !== "before_start" && s.funding !== "personal"
	);
	const capped = preview.cappedFeeCount > 0
		? ` Capped on ${countOf(preview.cappedFeeCount, "stage")}.`
		: "";
	return (
		<section class="psu-live-pay" aria-labelledby={headingId}>
			<h2 class="psu-live__section" id={headingId}>
				{preview.perTicket ? "What you pay per ticket" : "What you pay"}
			</h2>
			<dl class="psu-live-pay__group">
				<Line
					label="Pay now"
					note="Held in escrow before work starts"
					minor={preview.startCents}
					currency={currency}
				/>
				{hasLater && (
					<Line
						label="Pay later"
						note="Held as each later stage opens, released when you approve its work"
						minor={preview.laterCents}
						currency={currency}
					/>
				)}
			</dl>
			<dl class="psu-live-pay__group">
				<Line label="Base price you set" minor={preview.baseTotalCents} currency={currency} />
				<Line
					label="Service fees"
					note={`${clientFeeRule(currency)}, inside every price.${capped}`}
					minor={preview.clientFeeTotalCents}
					currency={currency}
				/>
				<Line label="Total" minor={preview.totalCents} currency={currency} total />
			</dl>
			{preview.unpricedCount > 0 && preview.stages.length > 0 && (
				<p class="psu-live__note">
					{countOf(preview.unpricedCount, preview.staged ? "stage" : "price")} still{" "}
					{preview.unpricedCount === 1 ? "needs" : "need"} a price and{" "}
					{preview.unpricedCount === 1 ? "is" : "are"} not in these figures.
				</p>
			)}
		</section>
	);
}
// #endregion

// #region Stage rail
/**
 * One stage on the rail: its name, when its money is held, and what the client funds for it. A personal
 * stage (Decision #779) has no money to show, so it says so in its meta line and draws no figure.
 */
function Step({ stage, preview }: { stage: PreviewStage; preview: EscrowPreview }): JSX.Element {
	const personal = stage.funding === "personal";
	const meta = [
		fundingLine(stage),
		stage.alongside !== null ? `Runs alongside stage ${stage.alongside}` : null,
		stage.deliveryDate ? `Due ${dateLabel(stage.deliveryDate)}` : null,
	].filter(Boolean).join(" · ");

	return (
		<li class="psu-live-step" data-funding={stage.funding}>
			<span class="psu-live-step__marker" aria-hidden="true">{stage.position}</span>
			<div class="psu-live-step__body">
				<div class="psu-live-step__head">
					<span class="psu-live-step__name" data-empty={stage.name === "" || undefined}>
						{stage.name || `Untitled stage ${stage.position}`}
					</span>
					{!personal && (
						<span class="psu-live-step__figure">
							<Figure minor={stage.buyerCents} currency={preview.currency} />
						</span>
					)}
				</div>
				<p class="psu-live-step__meta">{meta}</p>
				{!personal && <FeeInside minor={stage.clientFeeCents} currency={preview.currency} />}
				{stage.belowMinimum && <p class="psu-live-step__meta">{stage.belowMinimum}</p>}
			</div>
		</li>
	);
}
// #endregion

// #region Fees
/**
 * Who pays each fee. The commission's switch is a what-if over the prices in the form; processing is a
 * locked fact, because the rules leave nobody a choice about it.
 */
function Fees(
	{ preview, setup, idBase }: { preview: EscrowPreview; setup: ProjectSetup; idBase: string },
): JSX.Element {
	const headingId = `psu-live-fees-${idBase}-h`;
	const { currency } = preview;
	const plan = commissionCoverPlan(
		preview.stages,
		currency,
		lockedStagePriceIds(setup, setup.stages),
	);
	// A role-staffed engagement is priced on the project, not its stage, so the aid shows the figure and
	// leaves setting it to the Pricing section.
	const applicable = !pricedAtProjectLevel(setup.structure);
	const covering = cover.value === "client";
	const applied = appliedCover.value;
	const sectionRef = useRef<HTMLElement>(null);
	// The pressed control leaves with the mode it belonged to, so focus moves to what replaces it after
	// the render: Undo after applying, the commission switch's chosen option after undoing. A task, not
	// a frame: Preact renders in a microtask, and a frame never comes in a background tab.
	const focusAfterRender = (selector: string) =>
		setTimeout(() => sectionRef.current?.querySelector<HTMLElement>(selector)?.focus(), 0);

	const apply = () => {
		const draft = setupDraft.peek();
		if (!draft) return;
		patchSetup({ stages: applyCoverPlan(draft.stages, plan) });
		markStagesReshaped();
		appliedCover.value = plan;
		cover.value = "payee";
		focusAfterRender(".psu-live-fee__undo");
	};
	const undo = () => {
		const draft = setupDraft.peek();
		if (!draft || !applied) return;
		patchSetup({ stages: revertCoverPlan(draft.stages, applied) });
		markStagesReshaped();
		appliedCover.value = null;
		focusAfterRender('.psu-live-fee__head [aria-checked="true"]');
	};

	return (
		<section class="psu-live-fees" aria-labelledby={headingId} ref={sectionRef}>
			<h2 class="psu-live__section" id={headingId}>Fees</h2>

			<div class="psu-live-fee">
				<div class="psu-live-fee__head">
					<span class="psu-live-fee__name">Freelancer's commission</span>
					<SelectButton
						options={COVER_OPTIONS}
						value={cover}
						onValueChange={(v: string | string[]) => {
							cover.value = v as CommissionCover;
							// A new what-if retires the last one's Undo: its prices are now the ones in hand.
							appliedCover.value = null;
						}}
						aria-label="Who covers the freelancer's commission"
						size="sm"
					/>
				</div>
				{!covering && (
					<p class="psu-live__note">
						Taken from their payout when you release a stage: {commissionWords(currency)}.
						{plan.stages.length > 0 && (
							<>
								{" "}A freelancer new to you is released{" "}
								<MoneyView minor={plan.baseNetTotalCents} currency={currency} exact size="micro" />
								{" "}
								of{" "}
								<span class="psu-live__keep">
									<MoneyView minor={plan.baseTotalCents} currency={currency} exact size="micro" />.
								</span>
							</>
						)}
					</p>
				)}
				{covering && plan.stages.length === 0 && (
					<p class="psu-live__note">Price a stage to see what covering the commission costs.</p>
				)}
				{covering && plan.stages.length > 0 && (
					<CoverPlan
						plan={plan}
						currency={currency}
						applicable={applicable}
						canApply={setupDraft.value !== null}
						onApply={apply}
					/>
				)}
				{/* The live region stays mounted so its sentence is announced when it appears. */}
				<p class="psu-live__note" role="status" hidden={!(applied && !covering)}>
					{applied && !covering && (
						<>
							Prices raised to cover the commission.{" "}
							<button type="button" class="psu-live__action psu-live-fee__undo" onClick={undo}>
								Undo
							</button>
						</>
					)}
				</p>
			</div>

			<div class="psu-live-fee">
				<div class="psu-live-fee__head">
					<span class="psu-live-fee__name">Card processing</span>
					<span class="psu-live-fee__fixed">
						<Icon name="lock" size="xs" aria-hidden />
						Covered by Projective
					</span>
				</div>
				<p class="psu-live__note">
					Projective pays it out of its own fees. It is never added to your price or taken from a
					payout, so there is nothing to choose.
				</p>
			</div>
		</section>
	);
}

/** The covering prices, what they add, and the press that writes them into the form. */
function CoverPlan(
	{ plan, currency, applicable, canApply, onApply }: {
		plan: CommissionCoverPlan;
		currency: string;
		applicable: boolean;
		canApply: boolean;
		onApply: () => void;
	},
): JSX.Element {
	return (
		<>
			<p class="psu-live__note">
				You cover it by pricing it in. At these prices a freelancer new to you is still released
				what you set; the commission is still charged to them at release.
			</p>
			<ul class="psu-live-cover">
				{plan.stages.map((stage) => (
					<li class="psu-live-cover__row" key={stage.id}>
						<span class="psu-live-cover__name">
							{stage.name || `Untitled stage ${stage.position}`}
						</span>
						<span class="psu-live-cover__figures">
							{stage.locked
								? <span class="psu-live-cover__locked">Locked: someone has a seat</span>
								: (
									<>
										<MoneyView minor={stage.baseCents} currency={currency} exact size="micro" />
										<span aria-hidden="true">→</span>
										<span class="ui-visually-hidden">becomes</span>
										<MoneyView minor={stage.coveredCents} currency={currency} exact size="micro" />
									</>
								)}
						</span>
					</li>
				))}
			</ul>
			<p class="psu-live__breakdown">
				<span>With service fees, you fund</span>
				<MoneyView minor={plan.coveredBuyerCents} currency={currency} exact size="micro" />
				<span>instead of</span>
				{/* The full stop rides on the figure, so a wrap never leaves it alone on a line. */}
				<span class="psu-live__keep">
					<MoneyView minor={plan.baseBuyerCents} currency={currency} exact size="micro" />.
				</span>
			</p>
			{applicable
				? (
					plan.changes && (
						<Button
							label="Use these prices"
							size="sm"
							variant="outlined"
							severity="neutral"
							disabled={!canApply}
							onClick={onApply}
						/>
					)
				)
				: <p class="psu-live__note">Set this price in the Pricing section.</p>}
		</>
	);
}
// #endregion

// #region Protections
/** Which agreement governs the work, as the protections words it. */
interface ContractLine {
	label: string;
	addendum: boolean;
	custom: boolean;
}

/**
 * The protections the engagement runs under, folded into one native disclosure: its summary names them,
 * and opening it gives one line each and the agreement's View terms. Native `<details>`, so it works
 * before hydration and with no script.
 */
function Protections(
	{ preview, contract, onViewTerms }: {
		preview: EscrowPreview;
		contract: ContractLine;
		onViewTerms: () => void;
	},
): JSX.Element {
	const names = [
		contract.label + (contract.addendum ? " + addendum" : ""),
		"No hold, no work",
		preview.session ? "Session review" : "Fair Exit",
	].join(" · ");

	return (
		<details class="psu-live-terms">
			<summary class="psu-live-terms__summary">
				<span class="psu-live-terms__icon" aria-hidden="true">
					<Icon name="shield" size="sm" />
				</span>
				<span class="psu-live-terms__heads">
					<span class="psu-live-terms__title">Protections</span>
					<span class="psu-live-terms__meta">{names}</span>
				</span>
				<Icon name="chevron-down" size="sm" class="psu-live-terms__caret" aria-hidden />
			</summary>
			<ul class="psu-live-terms__list">
				<li class="psu-live-terms__item">
					{contract.custom ? `Your own contract. ${ESCROW_GOVERNS_NOTE} ` : "The standard terms. "}
					<button type="button" class="psu-live__action" onClick={onViewTerms}>View terms</button>
				</li>
				<li class="psu-live-terms__item">
					Nobody starts a stage until its money is held in escrow.
				</li>
				<li class="psu-live-terms__item">
					{preview.session
						? "Each sitting is held when its slot is confirmed and released after a 24-hour review window."
						: "If a stage ends early, the money is split by how far the work got. Either side can contest within 48 hours."}
				</li>
			</ul>
		</details>
	);
}
// #endregion

// #region Island
/** Props for {@link SetupLivePanel}. */
export interface SetupLivePanelProps {
	/** The server-resolved configuration; the live draft supersedes it once the form has hydrated. */
	setup: ProjectSetup;
}

/** The live preview, docked from 1280px and in a drawer below. */
export default function SetupLivePanel({ setup }: SetupLivePanelProps): JSX.Element {
	const inflow = useMediaQuery(CONTEXT_PANEL_INFLOW_QUERY);
	const current = setupDraft.value ?? setup;
	const preview = escrowPreviewOf(current);
	const termsOpen = useSignal(false);
	const { label, addendum } = contractLabelOf(current.rules);
	const contract: ContractLine = {
		label,
		addendum,
		custom: current.rules.contractSource === "custom",
	};
	const draft = current.status === "draft";

	/**
	 * Leave the drawer before acting on the page behind it. A dialog stacked over the drawer would be
	 * dismissed with it (outside-pointer dismissal is not gated on the top layer), and one opened while
	 * the drawer is still leaving captures a button about to vanish as its return target; a field
	 * scrolled to behind a drawer is covered by it. So close the drawer, wait for it to leave the DOM,
	 * park focus on the band's panel button, then act.
	 */
	const afterDrawer = (scope: string, act: () => void) => {
		if (scope !== "drawer") {
			act();
			return;
		}
		contextDrawerOpen.value = false;
		const started = Date.now();
		const wait = () => {
			const leaving = document.querySelector(".psu-live-drawer");
			if (leaving && Date.now() - started < 1000) {
				setTimeout(wait, 40);
				return;
			}
			document.querySelector<HTMLElement>(".psu-panel-toggle")?.focus();
			act();
		};
		setTimeout(wait, 40);
	};

	/** Go to a step's field on this page, or to Details at its section when the field is not here. */
	const goToStep = (step: ProjectSetupStep) => {
		if (jumpToStep(step, current)) return;
		globalThis.location.assign(stepHref(`/projects/${current.slug}/details`, step, current));
	};

	const body = (scope: string) => (
		<div class="psu-live">
			{/* The drawer's own header already names it; the caption would say it twice. */}
			{scope === "docked" && <span class="psu-live__caption">Live preview</span>}
			<LiveCard preview={preview} />
			{draft && (
				<SetupReadiness
					steps={checklistSteps(current.steps)}
					idBase={scope}
					onJump={(step) => afterDrawer(scope, () => goToStep(step))}
				/>
			)}
			<WhatYouPay preview={preview} idBase={scope} />
			<section class="psu-live__timeline" aria-labelledby={`${scope}-psu-live-stages`}>
				<h2 class="psu-live__section" id={`${scope}-psu-live-stages`}>
					{preview.staged ? "Stages and escrow" : "Escrow"}
				</h2>
				<ol class="psu-live-rail">
					{preview.stages.map((stage) => <Step key={stage.id} stage={stage} preview={preview} />)}
				</ol>
				{preview.stages.length === 0 && (
					<p class="psu-live__prompt">Add a stage to see when its money is held.</p>
				)}
			</section>
			<Fees preview={preview} setup={current} idBase={scope} />
			<Protections
				preview={preview}
				contract={contract}
				onViewTerms={() => afterDrawer(scope, () => (termsOpen.value = true))}
			/>
		</div>
	);

	return (
		<>
			<aside id={LIVE_PANEL_ID} class="psu-live-panel" aria-label="Live preview">
				{body("docked")}
			</aside>
			{!inflow && (
				<Drawer
					visible={contextDrawerOpen}
					position="right"
					header="Live preview"
					size="min(24rem, 100vw)"
					class="psu-live-drawer"
				>
					{body("drawer")}
				</Drawer>
			)}
			<ContractPreviewDialog open={termsOpen} setup={current} />
		</>
	);
}
// #endregion
