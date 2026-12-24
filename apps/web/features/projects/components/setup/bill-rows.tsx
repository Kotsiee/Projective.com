import type { ComponentChildren, JSX } from "preact";
import "../../styles/setup-invoices.css";
import { HintPopover } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import { feeWords, publishedFees } from "@features/marketing/core/fee-schedule.ts";
import { FEES_HELP_HREF, SERVICE_FEE_HELP_HREF } from "@web/utils/help-links.ts";

/**
 * bill-rows — the label-and-value rows the Invoices section and its fee breakdown are both made of, and
 * the "?" that keeps a fee's rule one press away from its figure (Decision #793). Rows are unboxed
 * facts; the panel that holds them draws the only contour (§B.4).
 */

// #region Help
/** A "?" with one or two short sentences and, when there is more to know, the help article. */
export function HelpTip(
	{ label, href, linkLabel = "Read more", children }: {
		/** The trigger's accessible name ("About the service fee"). */
		label: string;
		href?: string;
		linkLabel?: string;
		children: ComponentChildren;
	},
): JSX.Element {
	return (
		<HintPopover label={label}>
			<HelpBody href={href} linkLabel={linkLabel}>{children}</HelpBody>
		</HintPopover>
	);
}

/** The panel's content alone, for a `Field` whose own "?" shows it (`help`). */
export function HelpBody(
	{ href, linkLabel = "Read more", children }: {
		href?: string;
		linkLabel?: string;
		children: ComponentChildren;
	},
): JSX.Element {
	return (
		<>
			<p>{children}</p>
			{href && (
				<p>
					{/* A new tab, so a half-filled form is never left. */}
					<a class="ui-hit-line" href={href} target="_blank" rel="noopener">
						{linkLabel}
						<span class="ui-visually-hidden">(opens in a new tab)</span>
					</a>
				</p>
			)}
		</>
	);
}
// #endregion

// #region Rows
/** One label and its value, inside a `<dl class="psu-bill">`. */
export function BillRow(
	{ label, help, total, strong, children }: {
		label: string;
		help?: ComponentChildren;
		/** The row the ones above it add up to. */
		total?: boolean;
		/** The figure its section is there to give. */
		strong?: boolean;
		children: ComponentChildren;
	},
): JSX.Element {
	return (
		<div class="psu-bill__row" data-total={total || undefined} data-strong={strong || undefined}>
			<dt class="psu-bill__label">
				{label}
				{help}
			</dt>
			<dd class="psu-bill__value">{children}</dd>
		</div>
	);
}

/** The client's service fee, its rule behind the "?". */
export function ServiceFeeRow(
	{ currency, children }: { currency: string; children: ComponentChildren },
): JSX.Element {
	const mask = useMaskFigures();
	const { serviceRule } = feeWords(publishedFees(currency));
	return (
		<BillRow
			label="Service fee"
			help={
				<HelpTip label="About the service fee" href={SERVICE_FEE_HELP_HREF}>
					{mask(serviceRule)}. Any part not earned comes back to you.
				</HelpTip>
			}
		>
			{children}
		</BillRow>
	);
}

/** Card processing is Projective's cost (Decision #531 (A)): a fact with a lock, never a choice. */
export function ProcessingRow(): JSX.Element {
	return (
		<BillRow
			label="Card processing"
			help={
				<HelpTip label="About card processing" href={FEES_HELP_HREF}>
					Projective pays it. It is never added to your price or taken from a payout.
				</HelpTip>
			}
		>
			<span class="psu-bill__fixed">
				<Icon name="lock" size="xs" aria-hidden />
				Covered by Projective
			</span>
		</BillRow>
	);
}
// #endregion
