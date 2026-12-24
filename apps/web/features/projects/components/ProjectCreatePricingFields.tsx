import type { JSX } from "preact";
import { FormControl, NumberInput } from "@projective/ui/fields";
import type { FieldStatus } from "@projective/ui/fields";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import { currencyExponent, toMinorUnits } from "@projective/types/finance";
import { belowMinimumNote } from "@features/payments/core/service-fee.ts";
import { BASELINE_PRICE_HINT, BASELINE_PRICE_LABEL } from "../types/projects-types.ts";
import type { ProjectCreateFormat } from "../types/projects-types.ts";
import { minorUnit, MONEY_FIELD } from "./setup/setup-format.ts";

/**
 * Where the create modal's currency came from, which the meta line names (Decision #778): the
 * viewer's account currency, the business the project is billed to, or the pipeline a ticket-linked
 * project starts in.
 */
export type CreateCurrencySource = "account" | "business" | "pipeline";

const CURRENCY_OWNER: Readonly<Record<CreateCurrencySource, string>> = {
	account: "your account currency",
	business: "the business's currency",
	pipeline: "the linked pipeline's currency",
};

/** The quiet line under the price that says what it is priced in. */
export function createCurrencyLine(currency: string, source: CreateCurrencySource): string {
	return `Priced in ${currency}, ${CURRENCY_OWNER[source]}.`;
}

/** The create modal's money control, keyed as its refusal arrives from the server. */
export type PricingFieldKey = "baselineAmountCents";

/** The focus-tracking wrapper props the modal hands each field. */
export interface PricingFieldWrapper {
	class: string;
	onFocusCapture: () => void;
	onBlurCapture: () => void;
}

/** Props for {@link ProjectCreatePricingFields}. */
export interface ProjectCreatePricingFieldsProps {
	/** Decides what the baseline figure means: a per-ticket rate or a whole escrow budget. */
	format: ProjectCreateFormat;
	/** The currency the project is created in; shown, never chosen here. */
	currency: string;
	currencySource: CreateCurrencySource;
	/** The baseline in MAJOR units of {@link currency}; `null` = not priced yet. */
	amount: number | null;
	onAmountChange: (amount: number | null) => void;
	field: (key: PricingFieldKey) => PricingFieldWrapper;
	amountStatus: FieldStatus;
	amountError?: string;
}

/**
 * The create modal's optional baseline price, with the currency it is priced in as quiet metadata.
 *
 * There is no currency picker (Decision #778): a project is created in the viewer's account currency
 * (`UserContext.homeCurrency`), or in its linked pipeline's, and the line under the price says which.
 * Choosing a currency in a create dialog was a decision most people made by accident, and it fixes
 * what escrow is held in.
 */
export function ProjectCreatePricingFields(props: ProjectCreatePricingFieldsProps): JSX.Element {
	const { format, currency, amount } = props;
	const mask = useMaskFigures();
	const exponent = currencyExponent(currency);
	return (
		<div {...props.field("baselineAmountCents")}>
			<FormControl
				label={`${BASELINE_PRICE_LABEL[format]} (optional)`}
				hint={BASELINE_PRICE_HINT[format]}
				/*
				 * The field's own note row carries the currency line, so it is read with the field
				 * (`aria-describedby`); a price below what it can be funded at says that instead, with
				 * the currency still on the figure itself.
				 */
				note={mask(
					belowMinimumNote(
						toMinorUnits(amount, currency),
						currency,
						format === "pipeline" ? "ticket" : "project",
					) ?? createCurrencyLine(currency, props.currencySource),
				)}
				status={props.amountStatus}
				error={props.amountError}
			>
				{({ id, describedBy }) => (
					<NumberInput
						{...MONEY_FIELD}
						id={id}
						value={amount}
						onValueChange={props.onAmountChange}
						currency={currency}
						maxFractionDigits={exponent}
						minFractionDigits={exponent}
						precisionStep={minorUnit(currency)}
						fluid
						status={props.amountStatus}
						aria-describedby={describedBy}
					/>
				)}
			</FormControl>
		</div>
	);
}
