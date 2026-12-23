import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import { keyLines, LineListEditor, type LineListItem } from "@projective/ui/fields";

/** Props for {@link ScopeChecklist}. */
export interface ScopeChecklistProps {
	/** The lines as the seller is editing them, one still blank included. */
	lines: readonly string[];
	onChange: (lines: readonly string[]) => void;
	/** Names the list ("What's included", "Stage 2 deliverables"). */
	label: string;
	/** What one line is ("item", "deliverable"), in the names of its controls. */
	itemLabel: string;
	max: number;
	maxLength: number;
	placeholder: string;
}

/**
 * ScopeChecklist — what a buyer gets, one line per thing: the shared {@link LineListEditor} over an
 * offer's plain list of strings. An offer stores no line ids, so they are minted here and live as long
 * as the editor does.
 */
export function ScopeChecklist(
	{ lines, onChange, ...rest }: ScopeChecklistProps,
): JSX.Element {
	const minted = useRef(0);
	const newId = () => `line-${++minted.current}`;
	const keyed = useRef<LineListItem[]>([]);
	keyed.current = keyLines(keyed.current, lines, newId);

	return (
		<LineListEditor
			{...rest}
			lines={keyed.current}
			newId={newId}
			onChange={(next) => {
				keyed.current = next;
				onChange(next.map((line) => line.text));
			}}
		/>
	);
}
