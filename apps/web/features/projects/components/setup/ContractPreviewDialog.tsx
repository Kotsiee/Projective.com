import type { JSX } from "preact";
import type { Signal } from "@preact/signals";
import "../../styles/contract-terms.css";
import { Dialog } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { MoneyView } from "@projective/ui/display/money";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import { MEDIA_PROXY_ROUTE } from "@projective/types/files";
import type { ProjectSetup } from "../../types/projects-types.ts";
import { type EscrowPreview, fundingLine } from "../../core/escrow-preview-model.ts";
import { IP_LABEL, PORTFOLIO_LABEL } from "./setup-format.ts";
import {
	contractSummaryOf,
	ESCROW_GOVERNS_NOTE,
	fileSizeLabel,
} from "../../core/contract-terms.ts";

/**
 * ContractPreviewDialog — the agreement an engagement is offered under, summarised from its
 * configuration (Decision #671). Opened from the Contract section and from the Publish dialog's View
 * terms; each hydration root renders its own instance over its own `open` signal, so the two can never
 * both be open.
 *
 * It is a summary, and says so in its first line: the binding words are the documents it links, by
 * version, and on a custom agreement the client's own PDF. Nothing here is new legal text. The figures
 * are `escrow-preview-model.ts`'s, so this, the live preview and the pricing section agree, and this is
 * where the whole breakdown is: pay now against pay later, then the base price against the fees
 * (Decision #781).
 *
 * Static content, never boxed (§B.4): each part is a section header over body text, separated by
 * spacing; the stage list is a plain ordered list.
 */

// #region Breakdown
const countOf = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** One figure and what it is; an unpriced one says so rather than reading as zero. */
function Line(
	{ label, note, minor, currency }: {
		label: string;
		note?: string;
		minor: number | null;
		currency: string;
	},
): JSX.Element {
	return (
		<>
			<dt>
				{label}
				{note && <span class="psu-terms__sum-note">{note}</span>}
			</dt>
			<dd>
				{minor === null
					? "Not priced yet"
					: <MoneyView minor={minor} currency={currency} exact size="body" />}
			</dd>
		</>
	);
}

/**
 * What the client pays: when each part of it is held, then the same total split into the prices set and
 * the service fees inside them. Two groups because they are two readings of one figure, never a sum.
 */
function Breakdown({ money, feeRule }: { money: EscrowPreview; feeRule: string }): JSX.Element {
	const { currency } = money;
	const mask = useMaskFigures();
	// A personal stage (Decision #779) is never paid, so it never makes a Pay later line on its own.
	const hasLater = money.stages.some((s) =>
		s.funding !== "before_start" && s.funding !== "personal"
	);
	const capped = money.cappedFeeCount > 0
		? ` Capped on ${countOf(money.cappedFeeCount, "stage")}.`
		: "";
	const { unpricedCount } = money;
	return (
		<section class="psu-terms__part">
			<h3 class="psu-terms__heading">
				{money.perTicket ? "What you pay per ticket" : "What you pay"}
			</h3>
			<dl class="psu-terms__sum">
				<Line
					label="Pay now"
					note="Held in escrow before work starts"
					minor={money.startCents}
					currency={currency}
				/>
				{hasLater && (
					<Line
						label="Pay later"
						note="Held as each later stage opens, released when you approve its work"
						minor={money.laterCents}
						currency={currency}
					/>
				)}
			</dl>
			<dl class="psu-terms__sum psu-terms__sum--split">
				<Line label="Base price you set" minor={money.baseTotalCents} currency={currency} />
				<Line
					label="Service fees"
					note={`${mask(feeRule)}, inside every price.${capped}`}
					minor={money.clientFeeTotalCents}
					currency={currency}
				/>
				<Line label="Total" minor={money.totalCents} currency={currency} />
			</dl>
			{unpricedCount > 0 && (
				<p class="psu-terms__note">
					{countOf(unpricedCount, money.staged ? "stage" : "price")} still{" "}
					{unpricedCount === 1 ? "needs" : "need"} a price and {unpricedCount === 1 ? "is" : "are"}
					{" "}
					not in these figures.
				</p>
			)}
		</section>
	);
}
// #endregion

/** Props for {@link ContractPreviewDialog}. */
export interface ContractPreviewDialogProps {
	/** Whether the dialog is open. A Signal, as every `Dialog` needs. */
	open: Signal<boolean>;
	/** The configuration to summarise: the live draft. */
	setup: ProjectSetup;
}

export function ContractPreviewDialog({ open, setup }: ContractPreviewDialogProps): JSX.Element {
	const mask = useMaskFigures();
	const summary = contractSummaryOf(setup);
	const money = summary.money;
	const title = money.title || "this project";
	const file = summary.customFile;
	const size = fileSizeLabel(file?.sizeBytes);

	return (
		<Dialog
			visible={open}
			header={summary.label}
			class="psu-terms"
			width="40rem"
			footer={
				<div class="psu-terms__actions">
					<Button
						label="Close"
						severity="secondary"
						variant="text"
						onClick={() => (open.value = false)}
					/>
				</div>
			}
		>
			<div class="psu-terms__body">
				<p class="psu-terms__lede">
					What <strong>{title}</strong>{" "}
					is offered under, summarised from your configuration. This summary is not the agreement:
					the documents listed at the end are.
				</p>

				<section class="psu-terms__part">
					<h3 class="psu-terms__heading">The parties</h3>
					<dl class="psu-terms__pairs">
						<dt>Client</dt>
						<dd>You, as the person or business funding the work.</dd>
						<dt>Freelancer or team</dt>
						<dd>Whoever you hire for each stage, named once they are onboarded.</dd>
					</dl>
				</section>

				<section class="psu-terms__part">
					<h3 class="psu-terms__heading">The work and its price</h3>
					<p class="psu-terms__meta">
						{[money.typeLabel, money.currency, money.perTicket ? "Priced per ticket" : null]
							.filter(Boolean).join(" · ")}
					</p>
					{money.stages.length === 0
						? <p class="psu-terms__text">No stages yet.</p>
						: (
							<ol class="psu-terms__stages">
								{money.stages.map((stage) => (
									<li key={stage.id} class="psu-terms__stage">
										<span class="psu-terms__stage-name">
											{stage.position}. {stage.name || `Untitled stage ${stage.position}`}
										</span>
										<span class="psu-terms__stage-price">
											{stage.buyerCents === null ? "Not priced yet" : (
												<MoneyView
													minor={stage.buyerCents}
													currency={money.currency}
													exact
													size="body"
												/>
											)}
										</span>
										<span class="psu-terms__stage-meta">
											{fundingLine(stage)}
											{stage.clientFeeCents !== null && stage.clientFeeCents > 0
												? (
													<>
														{" · includes "}
														<MoneyView
															minor={stage.clientFeeCents}
															currency={money.currency}
															exact
															size="micro"
														/>{" "}
														service fee
													</>
												)
												: null}
										</span>
										{stage.belowMinimum && (
											<span class="psu-terms__stage-meta">{mask(stage.belowMinimum)}</span>
										)}
									</li>
								))}
							</ol>
						)}
				</section>

				{setup.viewerIsClient && !setup.personal && money.stages.length > 0 && (
					<Breakdown money={money} feeRule={summary.serviceFeeRule} />
				)}

				<section class="psu-terms__part">
					<h3 class="psu-terms__heading">Payment</h3>
					<p class="psu-terms__text">
						You fund each stage's price into escrow with a service fee of{" "}
						{mask(summary.serviceFeeRule)}, and no stage starts until its money is held. When its
						work is approved, the payee is released the price less their commission:{" "}
						{mask(summary.commission)}. Work you neither approve nor send back for changes is
						approved automatically {summary.autoApproveDays} days after it is submitted.
					</p>
				</section>

				<section class="psu-terms__part">
					<h3 class="psu-terms__heading">Ownership and confidentiality</h3>
					<dl class="psu-terms__pairs">
						<dt>The work</dt>
						<dd>{IP_LABEL[summary.ownership] ?? summary.ownership}</dd>
						<dt>Portfolio</dt>
						<dd>{PORTFOLIO_LABEL[summary.portfolio] ?? summary.portfolio}</dd>
						<dt>NDA</dt>
						<dd>{summary.nda ?? "Not required"}</dd>
					</dl>
				</section>

				<section class="psu-terms__part">
					<h3 class="psu-terms__heading">Fair Exit</h3>
					<p class="psu-terms__text">
						If a stage ends early, its money is split by the time spent: under 25% is refunded in
						full, 25–75% is split in half, and past 75% or on delivery it is paid in full. Either
						side can contest within 48 hours.
					</p>
				</section>

				{summary.source === "custom" && (
					<section class="psu-terms__part">
						<h3 class="psu-terms__heading">Your contract</h3>
						{file
							? (
								<p class="psu-terms__text">
									<a
										class="psu-terms__link ui-hit-line"
										href={`${MEDIA_PROXY_ROUTE}/${encodeURIComponent(file.id)}`}
										target="_blank"
										rel="noopener noreferrer"
									>
										{file.name}
									</a>
									{size && <span class="psu-terms__meta-inline">{` · ${size}`}</span>}
								</p>
							)
							: <p class="psu-terms__text">Not attached yet. Publishing waits for it.</p>}
						<p class="psu-terms__note">{ESCROW_GOVERNS_NOTE}</p>
					</section>
				)}

				{summary.addendum && (
					<section class="psu-terms__part">
						<h3 class="psu-terms__heading">Additional terms</h3>
						<p class="psu-terms__addendum">{summary.addendum}</p>
					</section>
				)}

				<section class="psu-terms__part">
					<h3 class="psu-terms__heading">Documents that apply</h3>
					<ul class="psu-terms__docs">
						{summary.documents.map((doc) => (
							<li key={doc.slug} class="psu-terms__doc">
								<a
									class="psu-terms__link ui-hit-line"
									href={doc.href}
									target="_blank"
									rel="noopener noreferrer"
								>
									{doc.title}
								</a>
								<span class="psu-terms__meta-inline">
									{` · version ${doc.version} · ${doc.scope}`}
								</span>
							</li>
						))}
					</ul>
				</section>
			</div>
		</Dialog>
	);
}
