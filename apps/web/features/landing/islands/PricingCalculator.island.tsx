/// <reference lib="dom" />
import "../styles/lp-pricing.css";
import type { JSX } from "preact";
import type { PublicFees } from "@projective/types/marketing";
import { useComputed, useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import {
	calculatorAnnouncement,
	DEFAULT_PRICE_MINOR,
	formatPriceInput,
	parseStagePrice,
	stepPrice,
} from "../core/pricing-calc.ts";
import { type StageMoney, stageMoney } from "@features/marketing/core/fee-schedule.ts";
import { PricingCalculatorView } from "../components/PricingView.tsx";

// #region Contract
/** Props for {@link PricingCalculator}. */
export interface PricingCalculatorProps {
	/**
	 * The live fee schedule from the server (`PublicMetrics.fees`), or `null` when it is unavailable —
	 * then the calculator is hidden (`flows/LANDING.md` §4) and the island draws nothing, staying only to
	 * carry the section's stylesheets.
	 */
	fees: PublicFees | null;
	/** The service fee's label with its rate and cap, formatted on the server. */
	serviceLabel: string;
}

/**
 * How long the field rests before the live region speaks: one announcement for "2000", not one
 * per keystroke. The rows themselves update on every keystroke (§2.7).
 */
const ANNOUNCE_DELAY_MS = 500;
// #endregion

// #region Island
/**
 * PricingCalculator — the Pricing section's calculator (`flows/LANDING.md` §2.1 note 22, §4.9;
 * claims C1–C7, E1, N9). The visitor types a stage price, steps it by £100 or picks one, and sees
 * at once what they pay (the price with the service fee in it) and what the team receives once its
 * commission comes off, each rounded down to the penny exactly as the database rounds it
 * (`core/pricing-calc.ts`). The figures change instantly; the polite live region speaks once the field
 * rests.
 *
 * The server renders it at £2,000 with the default price as text where the field and its buttons
 * will be — nothing could answer them yet (gate 11) — so with no JavaScript the panel reads as the
 * worked example; on hydration the controls take the same cell, so nothing shifts. It writes
 * nothing and fetches nothing.
 *
 * It carries the stylesheets of Pricing and of "The numbers so far" (a server component's
 * stylesheet reaches no page), so `Pricing` mounts it with or without a schedule.
 */
export default function PricingCalculator({ fees, serviceLabel }: PricingCalculatorProps) {
	return fees === null ? null : <Calculator fees={fees} serviceLabel={serviceLabel} />;
}

/** The calculator itself, once a schedule is known. */
function Calculator(
	{ fees, serviceLabel }: { fees: PublicFees; serviceLabel: string },
): JSX.Element {
	const text = useSignal(formatPriceInput(DEFAULT_PRICE_MINOR));
	const live = useSignal(false);
	const said = useSignal("");
	const shown = useSignal<StageMoney>(stageMoney(DEFAULT_PRICE_MINOR, fees));
	const input = useComputed(() => parseStagePrice(text.value));
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

	useEffect(() => {
		live.value = true;
		return () => clearTimeout(timer.current);
	}, []);

	const write = (next: string) => {
		text.value = next;
		const parsed = parseStagePrice(next);
		if (parsed.kind === "ok") shown.value = stageMoney(parsed.minor, fees);
		clearTimeout(timer.current);
		timer.current = setTimeout(() => {
			said.value = calculatorAnnouncement(parsed, fees);
		}, ANNOUNCE_DELAY_MS);
	};

	const settle = () => {
		const parsed = input.peek();
		if (parsed.kind === "ok") text.value = formatPriceInput(parsed.minor);
	};

	const step = (direction: 1 | -1) => {
		const parsed = input.peek();
		write(formatPriceInput(stepPrice(parsed.kind === "ok" ? parsed.minor : null, direction)));
	};

	return (
		<PricingCalculatorView
			serviceLabel={serviceLabel}
			text={text.value}
			state={input.value.kind}
			money={shown.value}
			live={live.value}
			announcement={said.value}
			onText={write}
			onSettle={settle}
			onStep={step}
			onPick={(minor) => write(formatPriceInput(minor))}
		/>
	);
}
// #endregion
