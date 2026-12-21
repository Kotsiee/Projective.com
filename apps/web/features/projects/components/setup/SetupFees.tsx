import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import { signal } from "@preact/signals";
import "../../styles/setup-fees.css";
import { Button, type Option, SelectButton } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { MoneyView } from "@projective/ui/display/money";
import {
	lockedStagePriceIds,
	pricedAtProjectLevel,
	STAGE_ITEM_LABEL,
} from "../../types/projects-types.ts";
import type { ProjectSetup } from "../../types/projects-types.ts";
import { markStagesReshaped, setupDraft } from "../../core/setup-store.ts";
import { patchSetup } from "../../core/setup-state.ts";
import {
	commissionWords,
	type EscrowPreview,
	escrowPreviewOf,
} from "../../core/escrow-preview-model.ts";
import {
	applyCoverPlan,
	type CommissionCover,
	type CommissionCoverPlan,
	commissionCoverPlan,
	revertCoverPlan,
} from "../../core/fee-cover-model.ts";
import { FieldGroup, Note } from "./setup-primitives.tsx";

/**
 * SetupFees — the foot of whichever section prices the engagement (Budget · Details · Stages): the one
 * read-only total, and who pays which fee (Decision #781, moved here from the live preview of #777).
 *
 * The total is what the client funds, service fee included, with that fee named beside it
 * (finance-model.md §1.1). The full breakdown (pay now, pay later, base, fees) is the agreement
 * preview's, and the exact amount is quoted again by the server when a stage is funded.
 *
 * The freelancer's commission is always taken from their payout at release (Decision #764), so the
 * switch is a what-if, not a setting: "I cover it" shows the prices that still release what the owner
 * set to a freelancer new to them, and one press writes those prices into the form
 * (`fee-cover-model.ts`), with an Undo. Card processing is Projective's (Decision #531 (A)), a fact
 * rather than a choice.
 *
 * Drawn for the client alone, never on a personal project, which has no money.
 */

// #region State
/** Who the switch shows covering the commission. Module-level, so changing section keeps it. */
const cover = signal<CommissionCover>("payee");

/** The plan "Use these prices" last applied, for its Undo; `null` once undone or never applied. */
const appliedCover = signal<CommissionCoverPlan | null>(null);

const COVER_OPTIONS: Option[] = [
	{ value: "payee", label: "They pay it" },
	{ value: "client", label: "I cover it" },
];
// #endregion

// #region Total
/** What the client funds, service fee included, or what is missing before there is a figure. */
function Total({ preview, item }: { preview: EscrowPreview; item: string }): JSX.Element {
	const { currency, totalCents, clientFeeTotalCents, unpricedCount } = preview;
	if (totalCents === null) return <Note>Set a price to see what you fund in total.</Note>;
	return (
		<div class="psu-fees__total">
			<span class="psu-fees__name">{preview.perTicket ? "You fund, per ticket" : "You fund"}</span>
			<span class="psu-fees__figure">
				<MoneyView minor={totalCents} currency={currency} exact size="key" />
			</span>
			<p class="psu-fees__note">
				{clientFeeTotalCents !== null && clientFeeTotalCents > 0 && (
					<>
						Includes{" "}
						<MoneyView
							minor={clientFeeTotalCents}
							currency={currency}
							exact
							size="micro"
							tone="fee"
						/>{" "}
						service fee.{" "}
					</>
				)}
				{unpricedCount > 0 &&
					`${unpricedCount} ${unpricedCount === 1 ? `${item} has` : `${item}s have`} no price yet.`}
			</p>
		</div>
	);
}
// #endregion

// #region Cover plan
/** The covering prices, what they add, and the press that writes them into the form. */
function CoverPlan(
	{ plan, currency, item, applicable, canApply, onApply }: {
		plan: CommissionCoverPlan;
		currency: string;
		/** What the form calls one priced unit ("stage", "milestone"). */
		item: string;
		/** Whether the form prices the stages, so the plan can be written into them. */
		applicable: boolean;
		canApply: boolean;
		onApply: () => void;
	},
): JSX.Element {
	return (
		<>
			<p class="psu-fees__note">
				You cover it by pricing it in. At these prices a freelancer new to you is still released
				what you set; the commission is still charged to them at release.
			</p>
			<ul class="psu-fees__plan">
				{plan.stages.map((stage) => (
					<li class="psu-fees__plan-row" key={stage.id}>
						<span class="psu-fees__plan-name">
							{stage.name || `Untitled ${item} ${stage.position}`}
						</span>
						<span class="psu-fees__plan-figures">
							{stage.locked ? "Locked: someone has a seat" : (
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
			<p class="psu-fees__note">
				With service fees, you fund{" "}
				<MoneyView minor={plan.coveredBuyerCents} currency={currency} exact size="micro" />{" "}
				instead of{" "}
				{/* The full stop rides on the figure, so a wrap never leaves it alone on a line. */}
				<span class="psu-fees__keep">
					<MoneyView minor={plan.baseBuyerCents} currency={currency} exact size="micro" />.
				</span>
			</p>
			{applicable
				? plan.changes && (
					<Button
						label="Use these prices"
						size="sm"
						variant="outlined"
						severity="neutral"
						disabled={!canApply}
						onClick={onApply}
					/>
				)
				: <p class="psu-fees__note">Type this price into Amount above to use it.</p>}
		</>
	);
}
// #endregion

// #region Fees
/** The pricing section's total and fees. */
export function SetupFees({ setup }: { setup: ProjectSetup }): JSX.Element | null {
	const root = useRef<HTMLDivElement>(null);
	if (setup.personal || !setup.viewerIsClient) return null;

	const preview = escrowPreviewOf(setup);
	const { currency } = preview;
	const item = STAGE_ITEM_LABEL[setup.format];
	const plan = commissionCoverPlan(
		preview.stages,
		currency,
		lockedStagePriceIds(setup, setup.stages),
	);
	const covering = cover.value === "client";
	const applied = appliedCover.value;
	// The pressed control leaves with the mode it belonged to, so focus moves to what replaces it after
	// the render: Undo after applying, the switch's chosen option after undoing. A task, not a frame:
	// Preact renders in a microtask, and a frame never comes in a background tab.
	const focusAfterRender = (selector: string) =>
		setTimeout(() => root.current?.querySelector<HTMLElement>(selector)?.focus(), 0);

	const apply = () => {
		const draft = setupDraft.peek();
		if (!draft) return;
		patchSetup({ stages: applyCoverPlan(draft.stages, plan) });
		markStagesReshaped();
		appliedCover.value = plan;
		cover.value = "payee";
		focusAfterRender(".psu-fees__undo");
	};
	const undo = () => {
		const draft = setupDraft.peek();
		if (!draft || !applied) return;
		patchSetup({ stages: revertCoverPlan(draft.stages, applied) });
		markStagesReshaped();
		appliedCover.value = null;
		focusAfterRender('.psu-fees__head [aria-checked="true"]');
	};

	return (
		<FieldGroup id="psu-fees-head" label="Total and fees">
			<div class="psu-fees" ref={root}>
				<Total preview={preview} item={item} />

				<div class="psu-fees__row">
					<div class="psu-fees__head">
						<span class="psu-fees__name">Freelancer's commission</span>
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
						<p class="psu-fees__note">
							Taken from their payout when you release the money: {commissionWords(currency)}.
							{plan.stages.length > 0 && (
								<>
									{" "}A freelancer new to you is released{" "}
									<MoneyView
										minor={plan.baseNetTotalCents}
										currency={currency}
										exact
										size="micro"
									/>{" "}
									of{" "}
									<span class="psu-fees__keep">
										<MoneyView
											minor={plan.baseTotalCents}
											currency={currency}
											exact
											size="micro"
										/>.
									</span>
								</>
							)}
						</p>
					)}
					{covering && plan.stages.length === 0 && (
						<p class="psu-fees__note">Set a price to see what covering the commission costs.</p>
					)}
					{covering && plan.stages.length > 0 && (
						<CoverPlan
							plan={plan}
							currency={currency}
							item={item}
							applicable={!pricedAtProjectLevel(setup.structure)}
							canApply={setupDraft.value !== null}
							onApply={apply}
						/>
					)}
					{/* The live region stays mounted so its sentence is announced when it appears. */}
					<p class="psu-fees__note" role="status" hidden={!(applied && !covering)}>
						{applied && !covering && (
							<>
								Prices raised to cover the commission.{" "}
								<button type="button" class="psu-inline-action psu-fees__undo" onClick={undo}>
									Undo
								</button>
							</>
						)}
					</p>
				</div>

				<div class="psu-fees__row">
					<div class="psu-fees__head">
						<span class="psu-fees__name">Card processing</span>
						<span class="psu-fees__fixed">
							<Icon name="lock" size="xs" aria-hidden />
							Covered by Projective
						</span>
					</div>
					<p class="psu-fees__note">
						Never added to your price or taken from a payout, so there is nothing to choose.
					</p>
				</div>
			</div>
		</FieldGroup>
	);
}
// #endregion
