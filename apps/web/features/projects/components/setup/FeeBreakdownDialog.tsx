import type { JSX } from "preact";
import { type Signal, useComputed } from "@preact/signals";
import { ToggleSwitch } from "@projective/ui/fields";
import { Dialog } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { MoneyView } from "@projective/ui/display/money";
import { useId, useIsMobile } from "@projective/ui/hooks";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import { feeWords, publishedFees } from "@features/marketing/core/fee-schedule.ts";
import { COMMISSION_HELP_HREF } from "@web/utils/help-links.ts";
import { STAGE_SECTION_LABEL } from "../../types/projects-types.ts";
import type { ProjectSetup } from "../../types/projects-types.ts";
import { coverQuotes, rememberQuotes } from "../../core/cover-quotes.ts";
import { commissionWords, escrowPreviewOf } from "../../core/escrow-preview-model.ts";
import { commissionCoverOf, coverPatch, lockedCoverIds } from "../../core/fee-cover-model.ts";
import { type BreakdownStage, feeBreakdownOf } from "../../core/invoice-model.ts";
import { autoSaveOnBlur, patchSetup } from "../../core/setup-state.ts";
import { markStagesReshaped, setupDraft } from "../../core/setup-store.ts";
import { BillRow, HelpTip, ProcessingRow, ServiceFeeRow } from "./bill-rows.tsx";

/** The switch's two lines, each saying what the prices under it now mean. */
const COVER_NOTE = {
	off: "Commission is deducted from the seller's payout when released.",
	on: "Stage prices are adjusted so the seller receives their full quoted amount.",
} as const;

/** Props for {@link FeeBreakdownDialog}. */
export interface FeeBreakdownDialogProps {
	open: Signal<boolean>;
	/** The configuration as the server resolved it; the live draft supersedes it. */
	setup: ProjectSetup;
}

/**
 * FeeBreakdownDialog — the estimated sums behind the Invoices section (Decisions #793, #794), read top
 * to bottom: whether the client covers the commission, each stage's price, what the seller receives,
 * the client's fees, and what the client pays, pinned under the rest.
 *
 * The commission is always taken from the payee at release (Decision #764), so the switch is not a fee
 * setting: on, it writes into the form the prices that still release what the client quoted, and off, it
 * puts the quoted ones back (`fee-cover-model.ts`). It acts at once, like any field in the form, and
 * every figure here is the form's own. The service fee is the client's and card processing is
 * Projective's (Decision #531 (A)), so neither offers a choice.
 */
export function FeeBreakdownDialog({ open, setup: seed }: FeeBreakdownDialogProps): JSX.Element {
	const mobile = useIsMobile();
	const switchId = useId(undefined, "psu-cover");
	const noteId = `${switchId}-note`;

	const view = useComputed(() => {
		const setup = setupDraft.value ?? seed;
		const preview = escrowPreviewOf(setup);
		const cover = commissionCoverOf(
			preview.stages,
			preview.currency,
			lockedCoverIds(setup, preview.stages),
			coverQuotes.value,
		);
		return { setup, preview, cover, sums: feeBreakdownOf(setup, preview, cover) };
	});
	const covering = useComputed(() => view.value.cover.on);
	const { setup, preview, cover, sums } = view.value;
	const { currency } = preview;
	const mask = useMaskFigures();
	const { minimum } = feeWords(publishedFees(currency));
	const money = (minor: number) => <MoneyView minor={minor} currency={currency} exact />;

	const onCover = (next: boolean) => {
		const { setup, cover } = view.peek();
		rememberQuotes(setup.id, next ? cover.plan.stages.filter((stage) => !stage.locked) : []);
		patchSetup(coverPatch(setup, cover.plan, next));
		markStagesReshaped();
		// The switch is outside the form whose blur saves, so it asks for the same save itself.
		autoSaveOnBlur();
	};

	return (
		<Dialog
			visible={open}
			position={mobile ? "bottom" : "center"}
			header="Estimated fee breakdown"
			width="min(30rem, calc(100vw - 2rem))"
			class="psu-breakdown-dialog"
		>
			<div class="psu-breakdown">
				<div class="psu-breakdown__cover">
					<label class="psu-breakdown__cover-label" for={switchId}>Cover seller commission</label>
					<ToggleSwitch
						id={switchId}
						value={covering}
						onValueChange={onCover}
						disabled={setupDraft.value === null || !cover.plan.changes}
						aria-describedby={noteId}
					/>
					{/* Both lines hold the space, so flipping the switch never moves what is under it. */}
					<div class="psu-breakdown__cover-notes">
						{(["off", "on"] as const).map((state) => {
							const shown = (state === "on") === cover.on;
							return (
								<p
									key={state}
									id={shown ? noteId : undefined}
									class="psu-breakdown__cover-note"
									data-shown={shown || undefined}
									aria-hidden={!shown}
								>
									{COVER_NOTE[state]}
								</p>
							);
						})}
					</div>
				</div>

				<section class="psu-breakdown__part" aria-labelledby="psu-breakdown-stages">
					<h3 class="psu-breakdown__heading" id="psu-breakdown-stages">
						{preview.staged ? STAGE_SECTION_LABEL[setup.format] : "Deliverable"}
					</h3>
					<dl class="psu-bill">
						{sums.stages.map((stage) => (
							<BillRow label={stage.name} key={stage.id}>
								<StagePrice stage={stage} currency={currency} />
							</BillRow>
						))}
					</dl>
				</section>

				<section class="psu-breakdown__part" aria-labelledby="psu-breakdown-they">
					<h3 class="psu-breakdown__heading" id="psu-breakdown-they">They receive (seller)</h3>
					<dl class="psu-bill">
						<BillRow
							label="Taken at release"
							help={
								<HelpTip label="About the commission" href={COMMISSION_HELP_HREF}>
									{mask(commissionWords(currency))}, at least {mask(minimum)}{" "}
									a stage. It comes out of their payout. To cover it, you raise your price.
								</HelpTip>
							}
						>
							{money(sums.commissionCents)}
						</BillRow>
						<BillRow
							label="Payout"
							strong
							help={
								<HelpTip label="About the payout">
									For a freelancer new to you. The commission falls as you keep working together.
								</HelpTip>
							}
						>
							{money(sums.netCents)}
						</BillRow>
					</dl>
				</section>

				<section class="psu-breakdown__part" aria-labelledby="psu-breakdown-you">
					<h3 class="psu-breakdown__heading" id="psu-breakdown-you">Client fee details</h3>
					<dl class="psu-bill">
						<BillRow label="Base price">{money(sums.baseCents)}</BillRow>
						<ServiceFeeRow currency={currency}>{money(sums.serviceFeeCents)}</ServiceFeeRow>
						<ProcessingRow />
					</dl>
				</section>
			</div>

			{/* A status, so flipping the switch announces what the client now pays. */}
			<div class="psu-breakdown__summary" role="status">
				<div class="psu-breakdown__summary-row" data-total>
					<span class="psu-breakdown__summary-label">
						Total you pay
						{sums.totalScope && <span class="psu-breakdown__scope">{sums.totalScope}</span>}
					</span>
					<span class="psu-breakdown__total">{money(sums.totalCents)}</span>
				</div>
				{sums.first && (
					<div class="psu-breakdown__summary-row">
						<span class="psu-breakdown__summary-label">First payment · {sums.first.label}</span>
						{money(sums.first.cents)}
					</div>
				)}
			</div>
		</Dialog>
	);
}

/** A stage's price, with what the client quoted before it while the commission is covered. */
function StagePrice(
	{ stage, currency }: { stage: BreakdownStage; currency: string },
): JSX.Element {
	return (
		<>
			{stage.locked && (
				<span class="psu-bill__fixed">
					<Icon name="lock" size="xs" aria-hidden />
					Locked
				</span>
			)}
			{stage.quotedCents !== null && (
				<>
					<MoneyView minor={stage.quotedCents} currency={currency} exact tone="muted" />
					<span class="psu-bill__quiet" aria-hidden="true">→</span>
					<span class="ui-visually-hidden">becomes</span>
				</>
			)}
			<MoneyView minor={stage.cents} currency={currency} exact />
		</>
	);
}
