/**
 * Elements that keep their state when Preact is handed their vnode a second time (Decision #773 (C)).
 *
 * A vnode comes back unchanged whenever a component re-renders by itself and returns the `children` it
 * was given: the body of a dialog, a panel, or the server HTML in an island's slot. Preact skips an
 * unchanged component, but compares an unchanged element again, and two kinds of element lose
 * something then:
 *
 * - **A form control.** Preact compares `value` and `checked` with the live element, so it writes the
 *   vnode's value back over what the reader typed, ticked or picked.
 * - **An element with a signal for an attribute.** `@preact/signals` replaced the signal in the vnode's
 *   props with the signal's value on the first render. It finds none on the second, so it drops the
 *   binding and the attribute never follows the signal again.
 *
 * So in the browser these elements are rendered by a component of their own, one per tag, and an
 * unchanged vnode is skipped like any other component's. A new vnode from a re-render of whatever wrote
 * the element is compared as usual. The DOM is the same either way, and the server needs none of it.
 */

import { type ComponentType, h, type VNode } from "preact";
import { Signal } from "@preact/signals";

/** The controls whose state the reader changes. */
const FORM_CONTROLS = new Set(["input", "select", "textarea"]);

/** The component that renders each tag. One per tag, so two renders of one element still match. */
const HOSTS = new Map<string, ComponentType>();

/** True while a host makes its own element, which is the one left as it is. */
let hosting = false;

function hostOf(tag: string): ComponentType {
	let host = HOSTS.get(tag);
	if (host === undefined) {
		host = (props) => {
			hosting = true;
			try {
				return h(tag, props);
			} finally {
				hosting = false;
			}
		};
		host.displayName = tag;
		HOSTS.set(tag, host);
	}
	return host;
}

function bindsSignal(props: Record<string, unknown>): boolean {
	for (const name in props) {
		if (name !== "children" && props[name] instanceof Signal) return true;
	}
	return false;
}

/**
 * Hands a form control or a signal-bound element to its tag's host component. Called from the client's
 * `options.vnode` hook (`boot.ts`), after every rule that reads the tag.
 */
export function keepElement(vnode: VNode): void {
	const tag = vnode.type;
	if (hosting || typeof tag !== "string") return;
	const props = vnode.props as Record<string, unknown>;
	if (!FORM_CONTROLS.has(tag) && !bindsSignal(props)) return;
	vnode.type = hostOf(tag);
	// An element's ref sits on its vnode and a component's in its props.
	if (vnode.ref) {
		props.ref = vnode.ref;
		vnode.ref = null;
	}
}
