import type { JSX } from "preact";
import { useMemo, useRef } from "preact/hooks";
import { signal } from "@preact/signals";
import "../styles/entity-combobox.css";
import { cx } from "../../core/cx.ts";
import { Avatar } from "../../display/components/Avatar.tsx";
import { Icon, type IconName } from "../../icons/mod.ts";
import type { BaseFieldProps, Option } from "../types/mod.ts";
import { AutoComplete } from "./AutoComplete.tsx";

// #region Types
/**
 * One entity a field can be matched to: a school, an employer, an issuer, a certification, or a
 * word from a list. `meta` is the quiet middot line beside the name (a country, an industry) — facts,
 * never chips; `logo` its picture, which falls back to the field's icon when it is absent or fails.
 */
export interface EntityOption {
	id: string;
	label: string;
	meta?: readonly string[];
	logo?: string;
}

export interface EntityComboboxProps extends Omit<BaseFieldProps, "loading"> {
	/** The field's text. The field is free text: a pick fills it, and so does typing. */
	value: string;
	/** Fired as the person types. A host that keeps a match drops it here: the text is now theirs. */
	onTextChange: (text: string) => void;
	/** Fired when a suggestion is chosen; the host sets the text to `option.label` and keeps the match. */
	onPick: (option: EntityOption) => void;
	/**
	 * The suggestions for a query. Called debounced as the person types (and with the current text
	 * when the list opens, under `openOnFocus`); an earlier call's signal aborts when a later starts.
	 */
	search: (query: string, signal: AbortSignal) => Promise<readonly EntityOption[]>;
	/** The stand-in picture for an entity with no logo (`building`, `graduation-cap`, `award`…). */
	fallbackIcon?: IconName;
	/** Draw no pictures at all — a list of words (a qualification, a role title). */
	textOnly?: boolean;
	/** Open the list on focus and search what is already there (a short, curated list). */
	openOnFocus?: boolean;
	/** The free-text row's wording for a query (default `Use “query”`). */
	customLabel?: (query: string) => string;
	placeholder?: string;
	class?: string;
}
// #endregion

/** The free-text row's value: never an entity id (those are uuids). */
const CUSTOM = "\u0000custom";

/**
 * EntityCombobox — a free-text field that suggests known entities as the person types (Decision
 * #694): each row is the entity's logo (a 24px tile, the `fallbackIcon` when it has none), its name,
 * and a middot meta line; the last row keeps exactly what was typed ("Use “Bolton Academy”"), so a
 * school or employer outside the directory is as easy to enter as one inside it.
 *
 * Composed over {@link AutoComplete} (`freeText` + `onSelect`), so it inherits the combobox pattern:
 * a body-portalled listbox claiming its place in the overlay stack, ArrowUp/Down to move, Enter to
 * choose, Escape to close, and a polite status line. The host owns the data: {@link search} is
 * injected (an island fetches an internal `/api/*` route; this package never knows which).
 */
export function EntityCombobox(props: EntityComboboxProps): JSX.Element {
	const {
		value,
		onTextChange,
		onPick,
		search,
		fallbackIcon = "building",
		textOnly,
		openOnFocus,
		customLabel = (q: string) => `Use “${q}”`,
		placeholder,
		class: className,
		...field
	} = props;

	const options = useMemo(() => signal<readonly EntityOption[]>([]), []);
	const loading = useMemo(() => signal(false), []);
	const query = useMemo(() => signal(""), []);
	const inflight = useRef<AbortController | null>(null);
	// The text AutoComplete shows. A plain string `value` is only AutoComplete's INITIAL text, so a
	// pick the host applies would never reach the input; a signal that follows the prop does. Typing
	// writes it first and the host's echo is then a no-op.
	const text = useMemo(() => signal(value), []);
	if (text.peek() !== value) text.value = value;

	const run = (raw: string) => {
		const q = raw.trim();
		query.value = q;
		inflight.current?.abort();
		const ctrl = new AbortController();
		inflight.current = ctrl;
		loading.value = true;
		search(q, ctrl.signal)
			.then((found) => {
				if (ctrl.signal.aborted) return;
				options.value = found;
				loading.value = false;
			})
			.catch(() => {
				if (ctrl.signal.aborted) return;
				options.value = [];
				loading.value = false;
			});
	};

	// The rows: the matches, then the free-text row unless a match already says exactly what was typed.
	// While the first answer is on its way there are none, so the list shows its skeleton instead.
	const q = query.value;
	const found = options.value;
	const exact = found.some((o) => o.label.toLowerCase() === q.toLowerCase());
	const suggestions: Option[] = loading.value && found.length === 0 ? [] : [
		...found.map((o) => ({ label: o.label, value: o.id })),
		...(q && !exact ? [{ label: customLabel(q), value: CUSTOM }] : []),
	];
	const byId = new Map(found.map((o) => [o.id, o]));

	const tile = (logo: string | undefined) =>
		textOnly ? null : (
			<Avatar
				image={logo}
				icon={<Icon name={fallbackIcon} />}
				shape="square"
				size={24}
				loading="lazy"
				class="ui-entity-combobox__logo"
			/>
		);

	const renderRow = (opt: Option): JSX.Element => {
		if (opt.value === CUSTOM) {
			return (
				<span class="ui-entity-combobox__row">
					{textOnly ? null : (
						<span class="ui-entity-combobox__custom-mark" aria-hidden="true">
							<Icon name="plus" size="xs" />
						</span>
					)}
					<span class="ui-entity-combobox__text">
						<span class="ui-entity-combobox__label">{opt.label}</span>
						<span class="ui-entity-combobox__meta">Not listed — kept as you typed it</span>
					</span>
				</span>
			);
		}
		const entity = byId.get(opt.value);
		const meta = (entity?.meta ?? []).filter((m) => m.length > 0);
		return (
			<span class="ui-entity-combobox__row">
				{tile(entity?.logo)}
				<span class="ui-entity-combobox__text">
					<span class="ui-entity-combobox__label">{opt.label}</span>
					{meta.length > 0 && <span class="ui-entity-combobox__meta">{meta.join(" · ")}</span>}
				</span>
			</span>
		);
	};

	return (
		<AutoComplete
			{...field}
			class={cx("ui-entity-combobox", className)}
			value={text}
			freeText
			openOnFocus={openOnFocus}
			placeholder={placeholder}
			suggestions={suggestions}
			loading={loading.value}
			emptyMessage={null}
			delay={180}
			skeletonRows={2}
			itemTemplate={renderRow}
			onOpen={() => {
				if (openOnFocus) run(value);
			}}
			onComplete={run}
			onValueChange={(v) => onTextChange(typeof v === "string" ? v : "")}
			onSelect={(opt) => {
				if (opt.value === CUSTOM) return;
				const entity = byId.get(opt.value);
				if (entity) onPick(entity);
			}}
		/>
	);
}
