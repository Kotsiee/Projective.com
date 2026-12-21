import type { JSX } from "preact";
import "../styles/empty-state.css";
import { EmptyStateMarkup, type EmptyStateProps } from "../core/empty-state.tsx";

export type { EmptyStateProps } from "../core/empty-state.tsx";

/**
 * EmptyState — a zero-JS placeholder for empty collections, zero-result searches, and first-run
 * screens, in a lane and on the canvas alike. An optional icon, a title, supporting copy of at most
 * three lines, an optional body (`children`) and an actions slot, centred on both axes in whatever
 * space the container gives it and drawn straight on its ground (§B.4).
 * Announced as a `status` region so assistive tech reads the reason a view is empty. The markup is the
 * stylesheet-free `core/empty-state.tsx`, so its slot order is unit-tested.
 */
export function EmptyState(props: EmptyStateProps): JSX.Element {
	return EmptyStateMarkup(props);
}
