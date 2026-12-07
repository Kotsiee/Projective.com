import type { ComponentChildren, JSX, Ref } from "preact";
import "../styles/progress-strip.css";
import { cx } from "../../core/cx.ts";
import { MetaLine } from "../../display/components/MetaLine.tsx";
import { ProgressRing } from "../../feedback/components/ProgressRing.tsx";
import { Icon, type IconName } from "../../icons/mod.ts";

// #region Props
/** The one next step a strip offers: its words, where it goes, and what it is worth. */
export interface ProgressStripNext {
	/** The step, read after "Next:" (`Add your profile photo`). */
	label: string;
	/** Where the step is done. */
	href: string;
	/** A short trailing figure (`+20 pts`), read after the step. */
	meta?: string | null;
}

export interface ProgressStripProps {
	/** Progress, `0`–`100`, drawn as the leading ring. */
	value: number;
	/** What is measured, in the body register (`Discovery Score`). */
	title: string;
	/** The figure beside the title (`380 / 1000`), set in `tabular-nums`. */
	figure?: string | null;
	/** Facts after the figure (a tier, a weekly change), as MetaLine text. */
	meta?: ReadonlyArray<string | null | undefined | false>;
	/** The single next step: a link raised above the row, so it goes straight there. */
	next?: ProgressStripNext | null;
	/**
	 * What pressing the rest of the row does — opens the full breakdown, usually a `Drawer`. With it
	 * the row is one button (and boxed, as an interactive surface); without it the row is static.
	 */
	onOpen?: () => void;
	/** Spoken after the title and figure on the open control (`Open the breakdown`). */
	openLabel?: string;
	/** Whether what the row opens is showing (`aria-expanded`). */
	expanded?: boolean;
	/**
	 * A trailing glyph that says the row opens more (`expand`): a visible twin of the open control,
	 * drawn at the inline end after the next step. Decorative — the whole row is already the control.
	 */
	openIcon?: IconName;
	/**
	 * `compact` sizes the strip to its content on a tighter inset, for a toolbar beside other controls
	 * (the `/[handle]` owner bar, Decision #687); `default` fills its row.
	 */
	density?: "default" | "compact";
	/**
	 * `row` (default) is one control with the next step raised above it. `split` (Decision #690) is
	 * two segments side by side behind one hairline divider: segment A — the ring, the measure and its
	 * facts — is ONE button (the anchor an overlay opens from), segment B is the next step's link.
	 * Each segment lifts on its own; the strip as a whole does not.
	 */
	layout?: "row" | "split";
	/**
	 * `split` only: the ref of segment A's button, for an anchored overlay that wires its own toggle
	 * (a `Popover`'s `targetRef`). Without `onOpen` the button's press is that overlay's to handle.
	 */
	openRef?: Ref<HTMLButtonElement>;
	/** Called when the next step's link is followed, before the browser navigates. */
	onNext?: (event: MouseEvent) => void;
	/** Trailing content in place of `next` (e.g. a sentence when there is no step left). */
	end?: ComponentChildren;
	id?: string;
	class?: string;
}
// #endregion

/** The next step's words and worth, with its arrow: shared by both layouts. */
function NextText({ next }: { next: ProgressStripNext }): JSX.Element {
	return (
		<>
			<MetaLine
				as="span"
				class="ui-progress-strip__next-text"
				items={[
					{
						text: `Next: ${next.label}`,
						node: (
							<span class="ui-progress-strip__next-label">
								<span class="ui-progress-strip__next-lead">Next:</span> {next.label}
							</span>
						),
					},
					next.meta ? { text: next.meta, tabular: true } : null,
				]}
			/>
			<Icon name="arrow-right" size="xs" class="ui-progress-strip__arrow" aria-hidden="true" />
		</>
	);
}

/**
 * The split layout (Decision #690): segment A, the measure, is one button — `Discovery Score · 13 /
 * 100 · Phase 2` beside the ring — and segment B, after a hairline, is the next step's link. Both
 * are full-height, so each is its own pointer target with its own tonal lift, and neither nests in
 * the other.
 */
function SplitStrip(props: ProgressStripProps & { facts: string[] }): JSX.Element {
	const { value, title, figure, facts, next, end, onOpen, openLabel, expanded, openRef, onNext } =
		props;
	return (
		<div
			id={props.id}
			class={cx(
				"ui-progress-strip",
				"ui-progress-strip--split",
				props.density === "compact" && "ui-progress-strip--compact",
				props.class,
			)}
		>
			<button
				type="button"
				ref={openRef}
				class="ui-progress-strip__segment ui-progress-strip__segment--open"
				aria-haspopup="dialog"
				aria-expanded={expanded ? "true" : "false"}
				onClick={onOpen}
			>
				<span class="ui-progress-strip__ring" aria-hidden="true">
					<ProgressRing value={value} size={28} strokeWidth={3} />
				</span>
				<MetaLine
					as="span"
					class="ui-progress-strip__measure"
					items={[
						{ text: title, node: <span class="ui-progress-strip__title">{title}</span> },
						figure
							? {
								text: figure,
								node: <span class="ui-progress-strip__figure">{figure}</span>,
							}
							: null,
						...facts,
					]}
				/>
				{openLabel ? <span class="ui-visually-hidden">{`. ${openLabel}`}</span> : null}
			</button>
			{next
				? (
					<a
						class="ui-progress-strip__segment ui-progress-strip__segment--next"
						href={next.href}
						onClick={onNext}
					>
						<NextText next={next} />
					</a>
				)
				: end
				? <span class="ui-progress-strip__segment ui-progress-strip__segment--end">{end}</span>
				: null}
		</div>
	);
}

/**
 * ProgressStrip — a one-line progress summary that opens its full breakdown (DESIGN_SYSTEM §C.1,
 * Decision #677). A compact ring, the measure and its figure, a MetaLine of facts, and at the inline
 * end the single next step as a link. It stands where a full checklist or score panel would push a
 * page's real content down: the summary stays in view, the detail opens on demand.
 *
 * The row is interactive, so it carries the full hairline border an interactive surface may (§B.4) —
 * `--card-radius`, `--surface-1`, `--hairline`, lifting to `--surface-2` and `--hairline-strong` on
 * hover and keyboard focus — exactly as `ChecklistRow` does. The open control is a `<button>` whose
 * `::after` stretches over the row; the next-step link is stacked above that overlay, so pressing it
 * goes to the step and pressing anywhere else opens the breakdown, with no nested interactive
 * content. The ring is decorative (`aria-hidden`): the figure is the reading. The press is a
 * `transform: scale()` only, removed under both reduced-motion channels. Narrow, the next step wraps
 * under the measure.
 */
export function ProgressStrip(props: ProgressStripProps): JSX.Element {
	const {
		value,
		title,
		figure = null,
		meta = [],
		next = null,
		onOpen,
		openLabel,
		expanded,
		openIcon,
		density = "default",
		end,
		id,
		class: className,
	} = props;
	const facts = meta.filter((m): m is string => typeof m === "string" && m.length > 0);
	if (props.layout === "split") return <SplitStrip {...props} facts={facts} />;
	const heading = (
		<>
			<span class="ui-progress-strip__title">{title}</span>
			{figure ? <span class="ui-progress-strip__figure">{figure}</span> : null}
		</>
	);
	return (
		<div
			id={id}
			class={cx(
				"ui-progress-strip",
				!onOpen && "ui-progress-strip--static",
				density === "compact" && "ui-progress-strip--compact",
				className,
			)}
		>
			<span class="ui-progress-strip__ring" aria-hidden="true">
				<ProgressRing value={value} size={28} strokeWidth={3} />
			</span>
			<span class="ui-progress-strip__head">
				{onOpen
					? (
						<button
							type="button"
							class="ui-progress-strip__open"
							aria-haspopup="dialog"
							aria-expanded={expanded ? "true" : "false"}
							onClick={onOpen}
						>
							{heading}
							{openLabel ? <span class="ui-visually-hidden">{`. ${openLabel}`}</span> : null}
						</button>
					)
					: <span class="ui-progress-strip__label">{heading}</span>}
				{facts.length > 0
					? <MetaLine as="span" class="ui-progress-strip__meta" items={facts} />
					: null}
			</span>
			{next
				? (
					<a class="ui-progress-strip__next" href={next.href} onClick={props.onNext}>
						<NextText next={next} />
					</a>
				)
				: end
				? <span class="ui-progress-strip__end">{end}</span>
				: null}
			{onOpen && openIcon
				? (
					<span class="ui-progress-strip__expand" aria-hidden="true">
						<Icon name={openIcon} size="sm" />
					</span>
				)
				: null}
		</div>
	);
}
