import type { ComponentChildren, JSX } from "preact";
import "../styles/phone-header.css";
import type { PhoneHeader } from "../core/phone-header.ts";
import { NavIcon } from "../core/nav-icons.tsx";

/** Props for {@link PhoneHeaderLead}. */
export interface PhoneHeaderLeadProps {
	header: PhoneHeader;
	/** The control that stands in for the plain title: a project's switcher. */
	switcher?: ComponentChildren;
}

/**
 * PhoneHeaderLead — the start of a phone's top bar (DESIGN_SYSTEM.md §D.3): a top-level page's title, or
 * the way back and the page's name on a drill-down one. The name is not a heading: the page under the bar
 * keeps its own `h1`. Server-rendered and hidden by CSS from `--bp-md` up, so it costs no script and is
 * in the first byte.
 */
export function PhoneHeaderLead({ header, switcher }: PhoneHeaderLeadProps): JSX.Element {
	if (header.mode === "top") return <p class="shell-phone__title">{header.title}</p>;
	return (
		<>
			{header.back
				? (
					<a
						class="shell-util__btn shell-phone__back"
						href={header.back.href}
						aria-label={header.back.label}
					>
						<NavIcon name="arrowLeft" />
					</a>
				)
				: null}
			{switcher ?? (header.title
				? (
					<div class="shell-phone__name">
						<p class="shell-phone__title">{header.title}</p>
						{header.context ? <p class="shell-phone__context">{header.context}</p> : null}
					</div>
				)
				: null)}
		</>
	);
}
