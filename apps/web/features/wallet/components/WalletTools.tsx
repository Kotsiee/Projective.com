import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { Tooltip } from "@projective/ui/feedback";
import { SelectButton } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { CurrencyLabel } from "@projective/ui/display";
import { DISPLAY_CURRENCIES } from "@projective/types/finance";
import { commitDisplayCurrency } from "@web/features/shell/core/currency-state.ts";
import { openSettings } from "@features/settings/core/settings-bridge.ts";
import { type FlowPeriod, periodLabel, rangeChoicesFor } from "../core/wallet-model.ts";

// #region Range switch
/**
 * The window a card is read over, as the same segmented `SelectButton` the cash-flow chart draws in
 * its own header (`CashFlowChart`, Decision #681): 7D · 1M · 3M · 1Y · All, one radiogroup and one tab
 * stop, each segment a link to its own address before hydration. Used where a card lists a window
 * but draws no chart — the Transactions ledger's head.
 */
export function RangeSwitch(
	{ value, hrefFor, onChange, class: className }: {
		value: FlowPeriod;
		hrefFor: (period: FlowPeriod) => string;
		onChange: (next: FlowPeriod) => void;
		class?: string;
	},
): JSX.Element {
	const options = rangeChoicesFor(value).map((p) => ({ label: periodLabel(p), value: p }));
	return (
		<SelectButton
			class={className}
			size="sm"
			aria-label="Period"
			options={options}
			value={value}
			hrefFor={(key) => hrefFor(key as FlowPeriod)}
			onValueChange={(next) => {
				if (typeof next === "string" && next !== value) onChange(next as FlowPeriod);
			}}
		/>
	);
}
// #endregion

// #region Download
/**
 * A card header's Download: an icon button that saves the card's lines as CSV (Decision #681 moved it
 * from the footer band into the Transactions and Analytics card heads). Busy while the file is being
 * built; a refusal is handed to the host (`onFailed`), which says it in words below the card.
 */
export function DownloadButton(
	{ disabled, label = "Download CSV", onDownload, onFailed }: {
		disabled: boolean;
		label?: string;
		onDownload: () => Promise<string | null>;
		onFailed: (message: string | null) => void;
	},
): JSX.Element {
	const busy = useSignal(false);
	const run = async () => {
		if (busy.peek() || disabled) return;
		busy.value = true;
		onFailed(null);
		const message = await onDownload();
		busy.value = false;
		if (message) onFailed(message);
	};
	return (
		<Tooltip content={disabled ? "Nothing to download in this window" : label}>
			<button
				type="button"
				class="wlt-iconbtn"
				aria-label={label}
				aria-busy={busy.value ? "true" : undefined}
				disabled={disabled || busy.value}
				onClick={() => void run()}
			>
				<Icon name={busy.value ? "refresh" : "download"} size="sm" />
			</button>
		</Tooltip>
	);
}
// #endregion

// #region Currency
/**
 * The display-currency choice inside the scope selector's menu (Decision #681 merged the hero's corner
 * currency trigger into the selector). It writes the SAME store as Settings → Language & region and the
 * checkout's picker, so they can never disagree about what the page is drawn in; the page hears the
 * change and re-reads its figures converted server-side. Each row is the standard `CurrencyLabel`.
 * `onPicked` closes the menu that hosts it.
 */
export function CurrencyChoices(
	{ current, onPicked }: { current: string; onPicked: () => void },
): JSX.Element {
	const saving = useSignal<string | null>(null);
	const failed = useSignal(false);

	const pick = async (code: string) => {
		if (saving.value) return;
		onPicked();
		if (code === current) return;
		saving.value = code;
		const saved = await commitDisplayCurrency(code);
		saving.value = null;
		failed.value = !saved;
	};

	return (
		<div class="wlt-currency">
			<p class="wlt-currency__note">
				Figures are converted for display. Money is always held and moved in its own currency.
			</p>
			{failed.value && (
				<p class="wlt-currency__note wlt-currency__note--warn" role="status">
					Showing {current} on this device — it couldn’t be saved to your account.
				</p>
			)}
			<ul class="wlt-currency__list" role="radiogroup" aria-label="Display currency">
				{DISPLAY_CURRENCIES.map((option) => {
					const selected = option.code === current;
					return (
						<li key={option.code}>
							<button
								type="button"
								role="radio"
								aria-checked={selected ? "true" : "false"}
								aria-label={`${option.code}, ${option.label}, ${option.countryName}`}
								class="ui-menu-item wlt-currency__item"
								disabled={saving.value !== null}
								onClick={() => void pick(option.code)}
							>
								<CurrencyLabel currency={option} />
								{selected && <Icon name="check" size="xs" class="wlt-currency__check" />}
							</button>
						</li>
					);
				})}
			</ul>
		</div>
	);
}
// #endregion

/**
 * The hero's corner tool: the verification & payouts gear, a glass button on the selector's row at the
 * hero's top inline-end corner. It sits on the aurora, so it takes the hero's own glass and ink rather
 * than the page's. The display currency is chosen in the scope selector's menu.
 *
 * The gear opens Settings → Verification & payouts in the contextual modal (`openSettings`, Decision
 * #150) — the settings a wallet actually depends on. It stays a real link to the console page, so a
 * modified click (new tab) and a page that never hydrated still arrive there.
 */
export function HeroTools(): JSX.Element {
	return (
		<div class="wlt-hero__tools" role="group" aria-label="Wallet settings">
			<Tooltip content="Verification & payouts" placement="bottom">
				<a
					class="wlt-tool wlt-tool--icon"
					href="/settings/verification"
					aria-label="Verification and payouts settings"
					onClick={(event) => {
						if (
							event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0
						) return;
						event.preventDefault();
						openSettings("verification");
					}}
				>
					<Icon name="settings" size="sm" />
				</a>
			</Tooltip>
		</div>
	);
}
