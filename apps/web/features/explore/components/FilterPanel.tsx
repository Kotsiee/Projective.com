import type { JSX, VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import {
	Button,
	Checkbox,
	MilestoneSlider,
	MultiSelect,
	RangeSlider,
	type RangeValue,
	Select,
	StarRatingInput,
} from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import {
	type Facet,
	type FacetControl,
	facetIsDefault,
	milestoneFacetValue,
	type MilestonesFacet,
	normaliseFacetValues,
	type OptionsFacet,
	type RangeFacet,
	rangeFacetValue,
	type RatingFacet,
	ratingFacetValue,
} from "@projective/types/explore";

/**
 * FilterPanel — the adaptive sidebar filters. Fully controlled by the parent island (the `values`
 * map + `onChange`), so the rendered state always matches the URL; the facets come from
 * {@link activeFilterConfigs} (money ranges already re-scaled into the viewer's display currency),
 * so switching category — or the API attaching a scope-specific facet — swaps the rendered sections
 * with no branching here. The panel is a RENDERER over a list: each facet kind maps to one entry in
 * {@link FACET_RENDERERS}, and every section shares one header (the Section Header register label,
 * the set dot, a text "Reset" for that facet alone, the disclosure chevron). Reused verbatim inside
 * the mobile filter sheet.
 *
 * The panel's own header ("Filters", the applied count, "Clear all") is STICKY in whichever box
 * scrolls the panel — the guest column, the phone sheet — on a solid surface, so a long facet list
 * never scrolls the title away or slides the first section under it. The signed-in lane has a pinned
 * header of its own and draws it there.
 */
export interface FilterPanelProps {
	facets: Facet[];
	values: Record<string, string[]>;
	/** Replace one facet's values (an empty list removes it from the URL). */
	onChange: (id: string, values: string[]) => void;
	onClear: () => void;
	activeCount: number;
	/** Locale for the numeric boxes — pass one so SSR and the client format the same figure. */
	locale?: string;
	/**
	 * Whether the panel draws its own "Filters" heading (default `true`). A host that already titles
	 * the panel (the phone sheet's own "Filters" header) passes `false`, so the sticky head keeps only
	 * the applied count and "Clear all", and is not rendered at all while nothing is set.
	 */
	titled?: boolean;
	/**
	 * Whether the panel draws a head at all (default `true`). The signed-in lane passes `false`: its own
	 * pinned header holds the {@link FilterPanelHead}.
	 */
	head?: boolean;
}

/**
 * The panel's title, applied count and "Clear all", without the row around them — the sticky head of
 * the panel itself, or the pinned header of the lane that hosts it.
 */
export function FilterPanelHead(
	{ activeCount, onClear, titled = true }: Pick<
		FilterPanelProps,
		"activeCount" | "onClear" | "titled"
	>,
): JSX.Element {
	return (
		<>
			<div class="ex-filters__heading">
				{titled && <h2 class="ex-filters__title">Filters</h2>}
				{activeCount > 0 && (
					<p class="ex-filters__applied" aria-live="polite">
						{activeCount} {activeCount === 1 ? "filter" : "filters"} applied
					</p>
				)}
			</div>
			{activeCount > 0 && (
				<Button
					class="ex-filters__clear"
					variant="text"
					size="sm"
					label="Clear all"
					onClick={onClear}
				/>
			)}
		</>
	);
}

/** How long a continuous control (a dragged range) settles before its value is committed. */
const CONTINUOUS_COMMIT_MS = 220;

// #region Renderers
interface RendererArgs<F extends Facet = Facet> {
	facet: F;
	values: string[];
	set: (values: string[]) => void;
	/** Commit after a short quiet period — for controls that emit on every pointer sample. */
	setDebounced: (values: string[]) => void;
	locale?: string;
}

/**
 * One option of a checkbox list, controlled through a local signal synced to the committed state —
 * never keyed on it, because a remount would drop keyboard focus out of the list on every tick.
 */
function FacetCheckbox(
	{ label, checked, onToggle }: {
		label: string;
		checked: boolean;
		onToggle: (on: boolean) => void;
	},
): VNode {
	const on = useSignal(checked);
	useEffect(() => {
		if (on.peek() !== checked) on.value = checked;
	}, [checked]);
	return <Checkbox class="ex-filters__check" label={label} value={on} onValueChange={onToggle} />;
}

/** A small FIXED set (delivery model, stage, trust): every option visible as a package Checkbox. */
function CheckboxListFacet({ facet, values, set }: RendererArgs<OptionsFacet>): VNode {
	return (
		<div class="ex-filters__checks" role="group" aria-label={facet.label}>
			{facet.options.map((opt) => (
				<FacetCheckbox
					key={opt.value}
					label={opt.label}
					checked={values.includes(opt.value)}
					onToggle={(on) =>
						set(on ? [...values, opt.value] : values.filter((v) => v !== opt.value))}
				/>
			))}
		</div>
	);
}

function SelectFacet({ facet, values, set }: RendererArgs<OptionsFacet>): VNode {
	return (
		<Select
			class="ex-filters__select"
			size="sm"
			aria-label={facet.label}
			key={`${facet.id}:${values[0] ?? ""}`}
			options={[{ label: "Any", value: "" }, ...facet.options]}
			value={values[0] ?? ""}
			onValueChange={(v) => set(v ? [v] : [])}
		/>
	);
}

/**
 * An OPEN vocabulary (category, skills, roles, topic, industry): a searchable package MultiSelect
 * whose panel is portaled to the body (`.ui-menu-surface`, the overlay stack), so it is never clipped
 * by the column it opens from. Controlled through a local signal for the same reason as
 * {@link FacetCheckbox}: keying it on the committed values would remount it — and close its panel —
 * after every pick, so choosing three skills would take three openings.
 */
function MultiSelectFacet({ facet, values, set }: RendererArgs<OptionsFacet>): VNode {
	const picked = useSignal<string[]>(values);
	const committed = values.join("\u0000");
	useEffect(() => {
		if (picked.peek().join("\u0000") !== committed) picked.value = values;
	}, [committed]);
	return (
		<MultiSelect
			class="ex-filters__select"
			size="sm"
			aria-label={facet.label}
			options={facet.options}
			value={picked}
			placeholder="Any"
			filter
			filterPlaceholder={`Search ${facet.label.toLowerCase()}`}
			showClear
			maxSelectedLabels={2}
			onValueChange={(v) => set(v)}
		/>
	);
}

function RangeFacetControl(
	{ facet, values, setDebounced, locale }: RendererArgs<RangeFacet>,
): VNode {
	// Controlled through a local signal so a drag in flight is never remounted by the committed value
	// landing (a keyed remount would drop the pointer capture out from under the reader's finger).
	const committed = rangeFacetValue(facet, values);
	const pair = useSignal<RangeValue>(committed);
	useEffect(() => {
		const [lo, hi] = rangeFacetValue(facet, values);
		if (pair.peek()[0] !== lo || pair.peek()[1] !== hi) pair.value = [lo, hi];
	}, [committed[0], committed[1], facet.min, facet.max]);
	return (
		<RangeSlider
			class="ex-filters__range"
			size="sm"
			aria-label={facet.label}
			min={facet.min}
			max={facet.max}
			step={facet.step}
			symbol={facet.symbol}
			suffix={facet.suffix}
			locale={locale}
			value={pair}
			onValueChange={([lo, hi]) => setDebounced([String(lo), String(hi)])}
		/>
	);
}

function RatingFacetControl({ facet, values, set }: RendererArgs<RatingFacet>): VNode {
	const rating = useSignal(ratingFacetValue(values));
	const committed = ratingFacetValue(values);
	useEffect(() => {
		if (rating.peek() !== committed) rating.value = committed;
	}, [committed]);
	return (
		<div class="ex-filters__rating">
			<StarRatingInput
				aria-label={facet.hint ?? facet.label}
				stars={facet.stars}
				precision={facet.precision}
				value={rating}
				onValueChange={(v) => set(v > 0 ? [String(v)] : [])}
			/>
			<span class="ex-filters__ratingval" aria-hidden="true">
				{committed > 0 ? `${committed} & up` : "Any"}
			</span>
		</div>
	);
}

function MilestonesFacetControl({ facet, values, set }: RendererArgs<MilestonesFacet>): VNode {
	const stop = useSignal(milestoneFacetValue(facet, values));
	const committed = milestoneFacetValue(facet, values);
	useEffect(() => {
		if (stop.peek() !== committed) stop.value = committed;
	}, [committed]);
	return (
		<MilestoneSlider
			class="ex-filters__milestones"
			size="sm"
			aria-label={facet.hint ?? facet.label}
			milestones={facet.milestones}
			value={stop}
			onValueChange={(v) => set([String(v)])}
		/>
	);
}

/**
 * Facet kind → renderer. Adding a control kind is one entry here plus its SSOT schema; the section
 * chrome, the reset, the active count and the URL contract need no change. A `chips` facet (an open
 * vocabulary the API may still describe that way) renders as the searchable MultiSelect: the sidebar
 * draws no pill clusters.
 */
const FACET_RENDERERS: {
	[K in FacetControl]: (args: RendererArgs<Extract<Facet, { control: K }>>) => VNode;
} = {
	chips: MultiSelectFacet,
	checkbox: CheckboxListFacet,
	select: SelectFacet,
	multiselect: MultiSelectFacet,
	range: RangeFacetControl,
	rating: RatingFacetControl,
	milestones: MilestonesFacetControl,
};

function renderFacet(args: RendererArgs): VNode {
	// The registry is keyed by the discriminant; TypeScript cannot correlate the two sides of the
	// lookup, so the one cast lives here and every renderer stays precisely typed. Mounted as a
	// COMPONENT (not called) so each renderer owns its own hooks — a facet whose kind changes under
	// the same id then remounts rather than corrupting the section's hook order.
	const Render = FACET_RENDERERS[args.facet.control] as (a: RendererArgs) => VNode;
	return <Render key={args.facet.control} {...args} />;
}
// #endregion

// #region Section
function FilterSection(
	{ facet, values, onChange, locale }: {
		facet: Facet;
		values: string[];
		onChange: (id: string, values: string[]) => void;
		locale?: string;
	},
): VNode {
	const open = useSignal(true);
	const bodyId = `ex-facet-${facet.id}`;
	const atDefault = facetIsDefault(facet, values);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

	const set = (next: string[]) => {
		if (timer.current !== undefined) clearTimeout(timer.current);
		onChange(facet.id, normaliseFacetValues(facet, next));
	};
	const setDebounced = (next: string[]) => {
		if (timer.current !== undefined) clearTimeout(timer.current);
		timer.current = setTimeout(() => {
			timer.current = undefined;
			onChange(facet.id, normaliseFacetValues(facet, next));
		}, CONTINUOUS_COMMIT_MS);
	};
	useEffect(() => () => {
		if (timer.current !== undefined) clearTimeout(timer.current);
	}, []);

	return (
		<section class="ex-filters__group" data-open={open.value ? "true" : "false"}>
			{
				/* The label is the collapse control, stretched across the whole row (its `::after`), so the
			    chevron at the far end is part of its hit area. "Reset" sits OUTSIDE it, above the
			    stretch — a button nested in a button is invalid and would toggle the section on every
			    reset — and BEFORE the chevron, so the chevron never moves when it appears. */
			}
			<header class="ex-filters__head-row">
				<button
					type="button"
					class="ex-filters__summary"
					aria-expanded={open.value}
					aria-controls={bodyId}
					onClick={() => (open.value = !open.value)}
				>
					<span class="ex-filters__label">
						{facet.label}
						{!atDefault && <span class="ex-filters__dot" aria-hidden="true" />}
					</span>
				</button>
				{!atDefault && (
					<Button
						class="ex-filters__reset"
						variant="text"
						severity="secondary"
						size="sm"
						label="Reset"
						aria-label={`Reset ${facet.label.toLowerCase()}`}
						onClick={() => set([])}
					/>
				)}
				<Icon name="chevron-down" size="sm" class="ex-filters__chevron" aria-hidden />
			</header>
			<div id={bodyId} class="ex-filters__body" hidden={!open.value}>
				{facet.hint && <p class="ex-filters__hint">{facet.hint}</p>}
				{renderFacet({ facet, values, set, setDebounced, locale })}
			</div>
		</section>
	);
}
// #endregion

export function FilterPanel(props: FilterPanelProps): JSX.Element {
	const { facets, values, onChange, onClear, activeCount, locale } = props;
	const { titled = true, head = true } = props;
	return (
		<div class="ex-filters">
			{head && (titled || activeCount > 0) && (
				<div class="ex-filters__head">
					<FilterPanelHead activeCount={activeCount} onClear={onClear} titled={titled} />
				</div>
			)}

			{facets.map((facet) => (
				<FilterSection
					key={facet.id}
					facet={facet}
					values={values[facet.id] ?? []}
					onChange={onChange}
					locale={locale}
				/>
			))}
		</div>
	);
}
