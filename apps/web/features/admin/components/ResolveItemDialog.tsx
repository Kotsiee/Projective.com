import type { JSX } from "preact";
import { type Signal, useSignal, useSignalEffect } from "@preact/signals";
import { useRef } from "preact/hooks";
import "../styles/ledger-health.css";
import type { StripeReconciliationItem } from "@projective/types/finance";
import { Dialog, Message } from "@projective/ui/feedback";
import { Button, FormControl, Textarea } from "@projective/ui/fields";
import { MetaLine } from "@projective/ui/display";
import { MoneyView } from "@projective/ui/display/money";
import { ReconciliationClient } from "../core/ReconciliationClient.ts";
import {
	RECONCILIATION_KIND_LABEL,
	reconciliationDetail,
	reconciliationIds,
	resolveProblem,
} from "../core/ledger-health.ts";

/**
 * ResolveItemDialog — an operator resolves one line of the Stripe reconciliation with a note (FBP MR5;
 * Decision #460; DESIGN_SYSTEM §C.1). It shows what each side says, asks how the line was resolved,
 * and commits the note (`POST /api/finance/reconciliation/items/:id/resolve`): who, when and why are
 * kept with the line. It moves no money and corrects nothing, so its one commit is tier 3
 * (`severity="primary"`, a workflow step, not a payment). The door refuses whatever it would not
 * allow, and the refusal stays here.
 */
export interface ResolveItemDialogProps {
	/** Visibility, owned by the caller (the overlay contract is signal-first). */
	open: Signal<boolean>;
	/** The line being resolved; null renders nothing to read. */
	item: StripeReconciliationItem | null;
	/** It was resolved: the caller closes the dialog and says so. */
	onResolved: (item: StripeReconciliationItem, message: string) => void;
}

function Side(
	props: { label: string; minor: number | null; currency: string | null },
): JSX.Element {
	return (
		<div class="crf-dlg__fact">
			<dt>{props.label}</dt>
			<dd>
				{props.minor !== null && props.currency
					? (
						<MoneyView
							minor={Math.abs(props.minor)}
							currency={props.currency}
							sign={props.minor < 0 ? "−" : props.minor > 0 ? "+" : null}
							size="micro"
							exact
						/>
					)
					: "nothing"}
			</dd>
		</div>
	);
}

export function ResolveItemDialog(props: ResolveItemDialogProps): JSX.Element {
	const { open, onResolved } = props;
	const note = useSignal("");
	const busy = useSignal(false);
	const error = useSignal<string | null>(null);
	const fieldError = useSignal<string | null>(null);
	const closeRef = useRef<HTMLDivElement>(null);
	const item = props.item;

	useSignalEffect(() => {
		if (open.value) {
			note.value = "";
			error.value = null;
			fieldError.value = null;
		}
	});

	const problem = resolveProblem(note.value);

	async function commit(): Promise<void> {
		if (!item || problem || busy.value) return;
		busy.value = true;
		error.value = null;
		fieldError.value = null;
		const res = await ReconciliationClient.resolve(item.id, note.value.trim());
		busy.value = false;
		if (res.ok && res.data) {
			onResolved(res.data, res.message ?? "Resolved.");
			return;
		}
		if (res.errors?.note) fieldError.value = res.errors.note;
		else error.value = res.message ?? "That couldn't be saved just now.";
	}

	return (
		<Dialog
			visible={open}
			header="Resolve a reconciliation line"
			class="crf-dlg"
			width="34rem"
			initialFocusRef={closeRef}
			footer={
				<div ref={closeRef} class="crf-dlg__actions">
					<Button
						label="Close"
						severity="secondary"
						variant="text"
						onClick={() => (open.value = false)}
					/>
				</div>
			}
		>
			<div class="crf-dlg__body">
				{item
					? (
						<>
							<div class="crf-dlg__status">
								<p class="crf-dlg__effect">
									{RECONCILIATION_KIND_LABEL[item.kind]}: {reconciliationDetail(item.detail)}.
								</p>
								<MetaLine items={[{ text: reconciliationIds(item) || "no ids", tabular: true }]} />
							</div>
							<dl class="crf-dlg__facts">
								<Side
									label="Stripe says"
									minor={item.stripeAmountMinor}
									currency={item.stripeCurrency}
								/>
								<Side
									label="The ledger says"
									minor={item.ledgerAmountMinor}
									currency={item.ledgerCurrency}
								/>
							</dl>
							<section class="crf-dlg__form" aria-label="Resolve">
								<FormControl
									label="How it was resolved"
									error={fieldError.value ?? undefined}
									status={fieldError.value ? "invalid" : "default"}
								>
									{({ id, describedBy, status }) => (
										<Textarea
											id={id}
											aria-describedby={describedBy}
											status={status}
											value={note}
											rows={3}
											maxLength={1000}
											disabled={busy.value}
											placeholder="What was found, and what was done about it elsewhere."
										/>
									)}
								</FormControl>
								<p class="crf-dlg__meta">
									Resolving keeps your note, your name and the time with the line. It moves no money
									and changes nothing in the ledger.
								</p>
								<div class="crf-dlg__actions">
									{problem ? <p class="crf-dlg__meta" id="rsv-problem">{problem}</p> : null}
									<Button
										label="Resolve"
										severity="primary"
										loading={busy.value}
										disabled={!!problem}
										aria-describedby={problem ? "rsv-problem" : undefined}
										onClick={() => void commit()}
									/>
								</div>
							</section>
							{error.value
								? (
									<Message
										severity="danger"
										variant="subtle"
										size="sm"
										closable
										onClose={() => (error.value = null)}
									>
										{error.value}
									</Message>
								)
								: null}
						</>
					)
					: null}
			</div>
		</Dialog>
	);
}
