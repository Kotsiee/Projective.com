import type { JSX } from "preact";
import type { Signal } from "@preact/signals";
import "../../styles/contract-terms.css";
import { Dialog } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { MoneyView } from "@projective/ui/display/money";
import { MEDIA_PROXY_ROUTE } from "@projective/types/files";
import type { ProjectSetup } from "../../types/projects-types.ts";
import { fundingLine } from "../../core/escrow-preview-model.ts";
import { IP_LABEL, PORTFOLIO_LABEL } from "./setup-format.ts";
import {
	contractSummaryOf,
	ESCROW_GOVERNS_NOTE,
	fileSizeLabel,
} from "../../core/contract-terms.ts";

/**
 * ContractPreviewDialog — the agreement an engagement is offered under, summarised from its
 * configuration (Decision #671). Opened from the Contract section's Preview and from the live panel's
 * View terms; each hydration root renders its own instance over its own `open` signal, so the two can
 * never both be open.
 *
 * It is a summary, and says so in its first line: the binding words are the documents it links, by
 * version, and on a custom agreement the client's own PDF. Nothing here is new legal text. The figures
 * are the live panel's (`escrow-preview-model.ts`), so the preview, the panel and the form agree.
 *
 * Static content, never boxed (§B.4): each part is a section header over body text, separated by
 * spacing; the stage list is a plain ordered list.
 */

/** Props for {@link ContractPreviewDialog}. */
export interface ContractPreviewDialogProps {
	/** Whether the dialog is open. A Signal, as every `Dialog` needs. */
	open: Signal<boolean>;
	/** The configuration to summarise: the live draft. */
	setup: ProjectSetup;
}

export function ContractPreviewDialog({ open, setup }: ContractPreviewDialogProps): JSX.Element {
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
											<span class="psu-terms__stage-meta">{stage.belowMinimum}</span>
										)}
									</li>
								))}
							</ol>
						)}
				</section>

				<section class="psu-terms__part">
					<h3 class="psu-terms__heading">Payment</h3>
					<p class="psu-terms__text">
						You fund each stage's price into escrow with a service fee of {summary.serviceFeeRule},
						{" "}
						and no stage starts until its money is held. When its work is approved, the payee is
						released the price less their commission:{" "}
						{summary.commission}. Work you neither approve nor send back for changes is approved
						automatically {summary.autoApproveDays} days after it is submitted.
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
										class="psu-terms__link"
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
									class="psu-terms__link"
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
