import type { JSX } from "preact";
import { MetaLine } from "@projective/ui/display";
import { MoneyView } from "@projective/ui/display/money";
import { STAGE_FUNDING_HELP_HREF } from "@web/utils/help-links.ts";
import type { ProjectSetup } from "../../types/projects-types.ts";
import type { EscrowPreview } from "../../core/escrow-preview-model.ts";
import { invoiceSummaryOf } from "../../core/invoice-model.ts";
import { BillRow, HelpTip, ProcessingRow, ServiceFeeRow } from "./bill-rows.tsx";

/** Props for {@link InvoicesSection}. */
export interface InvoicesSectionProps {
	setup: ProjectSetup;
	/** The projection of `setup` the panel already made. */
	preview: EscrowPreview;
	/** Distinguishes the heading's id between the docked panel and the drawer. */
	idBase: string;
	/** Open the fee breakdown, which the panel mounts once for both. */
	onBreakdown: () => void;
}

/**
 * InvoicesSection — what the client will be billed, under the stages in the live preview (Decisions
 * #793, #794). A line saying what one bill covers, then one row a fact: the rate they set, when it is
 * billed, the first payment, the service fee, card processing and the total. The rules behind a figure
 * sit in its "?", and the sums and the commission in the fee breakdown.
 *
 * The panel it stands in is drawn for the client side alone, and never on a personal project.
 */
export function InvoicesSection(
	{ setup, preview, idBase, onBreakdown }: InvoicesSectionProps,
): JSX.Element {
	const { currency } = preview;
	const headingId = `psu-invoices-${idBase}-h`;
	const summary = invoiceSummaryOf(setup, preview);
	const money = (minor: number | null) =>
		minor === null
			? <span class="psu-bill__quiet">Not priced yet</span>
			: <MoneyView minor={minor} currency={currency} exact />;

	return (
		<section class="psu-invoices" aria-labelledby={headingId}>
			<header class="psu-invoices__head">
				<h2 class="psu-flow__title" id={headingId}>Invoices</h2>
				<MetaLine items={summary.cadence} />
			</header>
			<dl class="psu-bill">
				<BillRow label="Rate">
					{money(summary.rateCents)}
					{summary.rateCents !== null && summary.rateSpan && (
						<span class="psu-bill__quiet">{summary.rateSpan}</span>
					)}
				</BillRow>
				<BillRow
					label="Billed"
					help={
						<HelpTip label="About when you are billed" href={STAGE_FUNDING_HELP_HREF}>
							The money is held in escrow, and released when you approve the work.
						</HelpTip>
					}
				>
					{summary.schedule}
				</BillRow>
				<BillRow label="First payment">
					{money(summary.firstCents)}
					{summary.firstCents !== null && <span class="psu-bill__quiet">fee included</span>}
				</BillRow>
				{summary.serviceFeeCents !== null && (
					<ServiceFeeRow currency={currency}>{money(summary.serviceFeeCents)}</ServiceFeeRow>
				)}
				<ProcessingRow />
				{summary.totalCents !== null && (
					<BillRow label={preview.perTicket ? "Total per ticket" : "Total"} total>
						{money(summary.totalCents)}
					</BillRow>
				)}
			</dl>
			{summary.unpriced && <p class="psu-invoices__note">{summary.unpriced}</p>}
			{summary.serviceFeeCents !== null && (
				<button
					type="button"
					class="psu-inline-action psu-invoices__breakdown ui-hit"
					aria-haspopup="dialog"
					onClick={onBreakdown}
				>
					See breakdown
				</button>
			)}
		</section>
	);
}
