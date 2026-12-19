import type { ComponentChildren, JSX } from "preact";
import { useEffect } from "preact/hooks";
import "../styles/section-fold.css";
import { cx } from "../../core/cx.ts";
import { useControllable } from "../../fields/hooks/useControllable.ts";
import { useId } from "../../fields/hooks/useId.ts";
import type { Bindable, ValueChange } from "../../fields/types/mod.ts";
import { HintPopover } from "../../feedback/islands/HintPopover.tsx";
import { Icon } from "../../icons/mod.ts";

// #region Props
/** The heading levels a fold's title may sit at. */
export type SectionFoldLevel = 2 | 3 | 4;

/** Props for {@link SectionFold}. */
export interface SectionFoldProps {
	/** The section's name, in the section-header register (§A.4). */
	title: string;
	/** The section element's id: the anchor a section rail or `#hash` lands on. */
	id?: string;
	/**
	 * The title's id. On a static section it is the `<hN>` itself (`tabindex="-1"`, so a rail can move
	 * focus to it); on a collapsible one it is the toggle button inside the `<hN>`.
	 */
	headingId?: string;
	/** Heading level (default `2`). A fold inside a section is `3`. */
	level?: SectionFoldLevel;
	/**
	 * Whether the section folds. A required section never does: it stays open with the same header
	 * and no chevron. A secondary one (Advanced settings, SEO & reach) folds behind the same header
	 * with the chevron at the end.
	 */
	collapsible?: boolean;
	/**
	 * Open state of a collapsible fold. Raw value (uncontrolled) or a `Signal` (controlled), so a page
	 * that jumps to a folded section can open it first. Default `false`. Ignored when not collapsible.
	 */
	open?: Bindable<boolean>;
	onOpenChange?: ValueChange<boolean>;
	/**
	 * One sentence saying what the section decides. On a static section it sits behind a "?" beside
	 * the title; on a collapsible one, whose header is a button that cannot hold another control, it
	 * opens the body in the meta register.
	 */
	intro?: string;
	/** A live status under the header, such as the requirement publishing waits on. */
	status?: ComponentChildren;
	/** `gate` (default) is the amber "publishing waits on this"; `note` is the meta register. */
	statusTone?: "gate" | "note";
	class?: string;
	/** `data-*` attributes for the section element, such as a hook a test or a scroll-spy reads. */
	[data: `data-${string}`]: string | undefined;
	children: ComponentChildren;
}
// #endregion

/**
 * SectionFold — one form section: the header every section of a long form shares, and the fold a
 * secondary section sits behind.
 *
 * Two kinds, one header. A **required** section is always open: its title is an `<hN>` in the
 * section-header register and nothing else. A **secondary** section folds: the same title, inside a
 * full-width disclosure button (APG accordion pattern: `aria-expanded`, `aria-controls`, the body a
 * `region` labelled by it) with one chevron at the end that turns when it opens. The two kinds never
 * differ in type, so a reader tells them apart by the chevron alone.
 *
 * A collapsible fold whose `id` the address names (`#id`, on load or on `hashchange`) opens itself.
 *
 * The body stays mounted while folded and is `inert`, so fields inside it keep their state and leave
 * the tab order without leaving the DOM. It opens with a grid-rows transition and no height
 * measurement; both reduced-motion channels make that an instant jump.
 *
 * Separated by spacing alone (§B.4): no box, no fill, no rule. The host lays sections out.
 */
export function SectionFold(props: SectionFoldProps): JSX.Element {
	const {
		title,
		level = 2,
		collapsible = false,
		intro,
		status,
		statusTone = "gate",
		children,
	} = props;
	const data = Object.fromEntries(
		Object.entries(props).filter(([key]) => key.startsWith("data-")),
	);
	const Heading = `h${level}` as const;
	const baseId = useId(props.id, "fold");
	const headingId = props.headingId ?? `${baseId}-title`;
	const bodyId = `${baseId}-body`;
	const introId = intro ? `${baseId}-intro` : undefined;
	const ctrl = useControllable<boolean>(props.open, false, props.onOpenChange);
	const open = !collapsible || ctrl.signal.value;

	// A fold the address names opens, so a section rail's `#id` link, or a page that sends the reader
	// back to this section, lands on its body rather than on a closed header. On arrival it also brings
	// itself into view: a client navigation that falls back to a full load reloads the pushed address,
	// and a reload restores the old scroll position instead of following the `#id`. It scrolls once now
	// and once after `load`, by which time the browser's own restoration is done. A back or forward
	// traversal keeps the position the browser restores.
	const sectionId = props.id;
	useEffect(() => {
		if (!collapsible || !sectionId) return;
		const named = () => globalThis.location?.hash === `#${sectionId}`;
		const openIfNamed = () => {
			if (named() && !ctrl.get()) ctrl.set(true);
		};
		const reveal = () => document.getElementById(sectionId)?.scrollIntoView({ block: "start" });
		const afterLoad = () => setTimeout(reveal, 0);
		let waitsForLoad = false;
		if (named()) {
			openIfNamed();
			const entry = globalThis.performance?.getEntriesByType?.("navigation")[0] as
				| PerformanceNavigationTiming
				| undefined;
			if (entry?.type !== "back_forward") {
				reveal();
				if (document.readyState !== "complete") {
					waitsForLoad = true;
					globalThis.addEventListener("load", afterLoad, { once: true });
				}
			}
		}
		globalThis.addEventListener("hashchange", openIfNamed);
		return () => {
			globalThis.removeEventListener("hashchange", openIfNamed);
			if (waitsForLoad) globalThis.removeEventListener("load", afterLoad);
		};
	}, [collapsible, sectionId]);

	const statusLine = status ? <p class="ui-fold__status" data-tone={statusTone}>{status}</p> : null;

	if (!collapsible) {
		return (
			<section
				{...data}
				id={props.id}
				class={cx("ui-fold", props.class)}
				aria-labelledby={headingId}
				aria-describedby={introId}
			>
				<div class="ui-fold__head">
					<Heading class="ui-fold__title" id={headingId} tabIndex={-1}>{title}</Heading>
					{intro && <HintPopover label={`About ${title.toLowerCase()}`}>{intro}</HintPopover>}
					{intro && <span id={introId} class="ui-visually-hidden">{intro}</span>}
				</div>
				{statusLine}
				<div class="ui-fold__body" id={bodyId}>{children}</div>
			</section>
		);
	}

	return (
		<section
			{...data}
			id={props.id}
			class={cx("ui-fold", "ui-fold--collapsible", open && "ui-fold--open", props.class)}
			aria-labelledby={headingId}
		>
			<Heading class="ui-fold__heading">
				<button
					type="button"
					id={headingId}
					class="ui-fold__toggle"
					aria-expanded={open}
					aria-controls={bodyId}
					onClick={() => ctrl.set(!ctrl.get())}
				>
					<span class="ui-fold__title">{title}</span>
					<Icon class="ui-fold__chev" name="chevron-down" size="sm" />
				</button>
			</Heading>
			{statusLine}
			<div
				class="ui-fold__panel"
				id={bodyId}
				role="region"
				aria-labelledby={headingId}
				inert={!open || undefined}
			>
				<div class="ui-fold__panel-inner">
					<div class="ui-fold__body">
						{intro && <p class="ui-fold__lede">{intro}</p>}
						{children}
					</div>
				</div>
			</div>
		</section>
	);
}
