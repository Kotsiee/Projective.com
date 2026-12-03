import type { JSX } from "preact";
import { useMemo, useRef } from "preact/hooks";
import { useSignal, useSignalEffect } from "@preact/signals";
import "../styles/footer-preferences.css";
import { CurrencySelect, Select } from "@projective/ui/fields";
import { DISPLAY_CURRENCIES } from "@projective/types/finance";
import { localeOption, LOCALES } from "@features/settings/core/locales.ts";
import {
	commitDisplayCurrency,
	commitLocale,
	displayCurrency,
} from "@web/features/shell/core/currency-state.ts";

/**
 * FooterPreferences — the footer's language and currency controls (Decision #674), under the copyright
 * in `PublicFooter`'s brand lane, on every public page for a guest and a signed-in reader alike.
 *
 * **It owns nothing.** Currency goes through `commitDisplayCurrency`, the one setter the checkout band
 * and Settings use: the store moves, the sweep redraws every server-rendered figure on the page, the
 * `pj.currency` cookie keeps the choice for the next first byte, and a signed-in reader's account takes
 * it too. Language goes through `commitLocale`: the `pj.locale` cookie (and the account), then a reload,
 * because a locale reaches every date and number the server drew, not only the money.
 *
 * **Language means formatting.** The interface is in English (`features/settings/core/locales.ts`),
 * so the list offers the English locales only: they change how dates, numbers and prices are written,
 * and nothing they promise is untrue. A signed-in reader whose account holds another locale sees it
 * listed too, so the control never shows a value it does not have. Adding a translated language later
 * is a change to that one filter.
 *
 * Both values are bound as Signals: the field primitives seed from a raw value once, and the shared
 * store may move after hydration (the browser's time-zone hint, a switch in the checkout band).
 */

// #region Props
/** Props for {@link FooterPreferences}. */
export interface FooterPreferencesProps {
	/** The display currency the server painted. */
	currency: string;
	/** The formatting locale the server painted. */
	locale: string;
	/** Whether a signed-in account takes the choice too; a guest's lives on the device only. */
	account: boolean;
}
// #endregion

/** The locales the footer offers: the English ones, plus the reader's own if it is another. */
function languageOptions(current: string): { value: string; label: string }[] {
	const english = LOCALES.filter((option) => option.value.startsWith("en-"));
	const own = english.some((option) => option.value === current) ? null : localeOption(current);
	return [...english, ...(own ? [own] : [])].map((option) => ({
		value: option.value,
		label: option.english,
	}));
}

export default function FooterPreferences(props: FooterPreferencesProps): JSX.Element {
	const currency = useSignal(props.currency.toUpperCase());
	const language = useSignal(props.locale);
	const note = useSignal<string | null>(null);
	const languages = useMemo(() => languageOptions(props.locale), [props.locale]);

	// Follow the shared store after hydration, so a switch made elsewhere moves this control too. The
	// first run is skipped: the store may not be seeded yet, and the server already drew this value.
	const seeded = useRef(false);
	useSignalEffect(() => {
		const live = displayCurrency.value.toUpperCase();
		if (!seeded.current) {
			seeded.current = true;
			return;
		}
		if (live && live !== currency.peek()) currency.value = live;
	});

	return (
		<div class="footer-prefs" role="group" aria-label="Language and currency">
			<Select
				class="footer-prefs__field"
				panelClass="footer-prefs__panel"
				aria-label="Language"
				size="sm"
				options={languages}
				value={language}
				onValueChange={(next) => {
					if (!next || next === props.locale) return;
					language.value = next;
					void commitLocale(next, { account: props.account });
				}}
			/>
			<CurrencySelect
				class="footer-prefs__field"
				panelClass="footer-prefs__panel"
				aria-label="Currency"
				size="sm"
				currencies={DISPLAY_CURRENCIES}
				value={currency}
				onValueChange={(next) => {
					if (!next || next === displayCurrency.peek().toUpperCase()) return;
					currency.value = next;
					note.value = null;
					void commitDisplayCurrency(next, { account: props.account }).then((saved) => {
						note.value = saved ? null : "Saved on this device only.";
					});
				}}
			/>
			{note.value ? <p class="footer-prefs__note" role="status">{note.value}</p> : null}
		</div>
	);
}
