import type { JSX } from "preact";
import { CurrencySelect, NumberInput, Select, ToggleSwitch } from "@projective/ui/fields";
import type { OwnerCallSettings } from "@projective/types/scheduling";
import { DISPLAY_CURRENCIES, toMajorUnits, toMinorUnits } from "@projective/types/finance";
import { SettingsRow, useSynced } from "../../SettingsParts.tsx";

/**
 * PaidConsultationRows — Settings → Scheduling's paid consultation (Decision #439, moved from the
 * retired `/[handle]/edit/availability`): whether a seller offers one, and its length, fee and
 * currency. A client pays at booking and the fee is held until after the call (Decision #343, ruling
 * C1). Switching it on needs a payout-ready owner (`scheduling.trg_call_settings_paid_gate`, ruling M4),
 * so until they are the switch is locked off and says what to do; one already on stays switchable off,
 * and says why no client can book it meanwhile.
 */
export interface PaidConsultationRowsProps {
	call: OwnerCallSettings;
	patch: (part: Partial<OwnerCallSettings>) => void;
	/** Identity verified and a payout account added (`finance.fn_freelancer_payout_ready`). */
	payoutReady: boolean;
}

/** What the switch says, by whether the owner can be paid and whether it is on. */
export function paidSwitchCopy(payoutReady: boolean, enabled: boolean): string {
	if (payoutReady) {
		return "A longer call clients pay for when they book. The fee is held until after the call.";
	}
	return enabled
		? "Clients can't book it until you verify your identity and add a payout account in Settings → Verification."
		: "Verify your identity and add a payout account in Settings → Verification to offer one.";
}

const LENGTHS = [15, 20, 30, 45, 60, 90, 120].map((m) => ({
	value: String(m),
	label: `${m} minutes`,
}));
const DEFAULT_CURRENCY = "GBP";

export function PaidConsultationRows(
	{ call, patch, payoutReady }: PaidConsultationRowsProps,
): JSX.Element {
	const enabled = useSynced(call.paidEnabled);
	return (
		<>
			<SettingsRow
				label="Offer a paid consultation"
				descId="stg-paid-desc"
				description={paidSwitchCopy(payoutReady, call.paidEnabled)}
				control={
					<ToggleSwitch
						value={enabled}
						disabled={!payoutReady && !call.paidEnabled}
						aria-label="Offer a paid consultation"
						aria-describedby="stg-paid-desc"
						onValueChange={(on) =>
							patch({ paidEnabled: on, feeCurrency: call.feeCurrency ?? DEFAULT_CURRENCY })}
					/>
				}
			/>
			{call.paidEnabled && <PaidTerms call={call} patch={patch} payoutReady={payoutReady} />}
		</>
	);
}

function PaidTerms({ call, patch }: PaidConsultationRowsProps): JSX.Element {
	const currency = call.feeCurrency ?? DEFAULT_CURRENCY;
	const length = useSynced(String(call.paidDurationMinutes));
	const fee = useSynced<number | null>(toMajorUnits(call.feeAmountMinor, currency));
	const code = useSynced(currency);
	return (
		<>
			<SettingsRow
				label="Length"
				control={
					<Select
						options={LENGTHS}
						value={length}
						aria-label="Paid consultation length"
						onValueChange={(v) => patch({ paidDurationMinutes: Number(v) })}
					/>
				}
			/>
			<SettingsRow
				label="Fee"
				description="A working-hours rule on your calendar can set its own."
				control={
					<NumberInput
						value={fee}
						min={0}
						step={1}
						aria-label="Paid consultation fee"
						onValueChange={(n) => patch({ feeAmountMinor: toMinorUnits(n ?? null, currency) })}
					/>
				}
			/>
			<SettingsRow
				label="Currency"
				control={
					<CurrencySelect
						currencies={DISPLAY_CURRENCIES}
						value={code}
						aria-label="Paid consultation currency"
						onValueChange={(next) => patch({ feeCurrency: next })}
					/>
				}
			/>
		</>
	);
}
