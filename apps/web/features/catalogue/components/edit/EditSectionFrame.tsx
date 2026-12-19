import type { ComponentChildren, JSX } from "preact";
import { type Signal, signal } from "@preact/signals";
import { motionReduced, SectionFold } from "@projective/ui/display";
import { COLLAPSED_SECTIONS, type EditSection } from "@projective/types/catalogue";
import { SECTION_LABELS, sectionHeadingId } from "../../core/workspace-model.ts";
import { setWorkspaceUrl, workspaceUrl } from "../../core/workspace-store.ts";

const FOLDS = new Map<EditSection, Signal<boolean>>();

/** The open state of a folded section, kept outside the frame so a jump from anywhere can open it. */
function foldOf(section: EditSection): Signal<boolean> {
	let fold = FOLDS.get(section);
	if (!fold) {
		fold = signal(false);
		FOLDS.set(section, fold);
	}
	return fold;
}

function unfold(section: EditSection): void {
	if (COLLAPSED_SECTIONS.includes(section)) foldOf(section).value = true;
}

/** Props for {@link EditSectionFrame}. */
export interface EditSectionFrameProps {
	section: EditSection;
	/** One sentence saying what the section decides, behind a "?" beside the heading. */
	intro?: string;
	children: ComponentChildren;
}

/** The DOM id of a section, which the scroll-spy observes and `#cat-sec-<section>` scrolls to. */
export function sectionDomId(section: EditSection): string {
	return `cat-sec-${section}`;
}

/**
 * Scroll a section to the top and move focus to its heading, so the reader lands on its name. A
 * folded section opens first.
 *
 * `clearance` is a viewport line the section's top must land below — the lower edge of the section
 * nav while it is the strip docked under the header band (Decision #776), which the section's own
 * `scroll-margin` does not know about.
 */
export function revealSection(section: EditSection, clearance = 0): void {
	unfold(section);
	const target = document.getElementById(sectionDomId(section));
	target?.scrollIntoView({ block: "start" });
	if (target && clearance > 0) {
		const short = clearance - target.getBoundingClientRect().top;
		if (short > 0) globalThis.scrollBy({ top: -short, behavior: "auto" });
	}
	document.getElementById(sectionHeadingId(section))?.focus({ preventScroll: true });
}

function glideToSection(section: EditSection): void {
	unfold(section);
	document.getElementById(sectionDomId(section))?.scrollIntoView({
		block: "start",
		behavior: motionReduced() ? "auto" : "smooth",
	});
	document.getElementById(sectionHeadingId(section))?.focus({ preventScroll: true });
}

/**
 * Take the seller to an Edit section from outside the canvas (the footer's locked Publish, the
 * header's progress ring): in place on the Edit tab, else by switching to it first.
 */
export function goToSection(section: EditSection): void {
	if (workspaceUrl.peek().tab === "edit") {
		setWorkspaceUrl({ section }, "replace");
		glideToSection(section);
		return;
	}
	setWorkspaceUrl({ tab: "edit", section }, "push");
	setTimeout(() => requestAnimationFrame(() => glideToSection(section)), 0);
}

/**
 * EditSectionFrame — one Edit section, drawn by the shared `SectionFold` (Decision #779) so a listing's
 * sections and a project's carry one header: the section-header register, separated from their
 * neighbours by spacing alone (no box, §3.6). What the section decides sits behind a "?" beside the
 * heading (Decision #305). The heading takes focus (`tabindex="-1"`) when `?section=` or the section
 * rail brings the section into view.
 *
 * A section in `COLLAPSED_SECTIONS` (SEO & reach, Decision #525) folds behind the same header with the
 * chevron at the end; its open state is a module signal, so a jump to it opens it first. Its header is
 * a button that cannot hold a "?", so its intro opens the body in the meta register.
 */
export function EditSectionFrame(props: EditSectionFrameProps): JSX.Element {
	const collapsible = COLLAPSED_SECTIONS.includes(props.section);
	return (
		<SectionFold
			id={sectionDomId(props.section)}
			headingId={sectionHeadingId(props.section)}
			data-section={props.section}
			class="cat-sec"
			title={SECTION_LABELS[props.section]}
			intro={props.intro}
			collapsible={collapsible}
			open={collapsible ? foldOf(props.section) : undefined}
		>
			{props.children}
		</SectionFold>
	);
}
