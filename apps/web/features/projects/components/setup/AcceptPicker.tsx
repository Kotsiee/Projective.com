import type { JSX } from "preact";
import { useMemo, useRef } from "preact/hooks";
import { type TreeNode, TreeSelect, type TreeSelectCreate } from "@projective/ui/fields";
import {
	ACCEPT_TREE,
	type AcceptNode,
	isKnownAcceptToken,
	readAcceptTokens,
	typedExtension,
} from "@projective/types/files";

/** The catalogue in the shape the field reads: a node's token is its key. */
function nodeOf({ token, label, detail, children }: AcceptNode): TreeNode {
	return { key: token, label, detail, children: children?.map(nodeOf) };
}
const CATALOGUE: readonly TreeNode[] = ACCEPT_TREE.map(nodeOf);

/**
 * What a typed file type can become: a new extension, or the reason no upload here would take it.
 *
 * A plain word that found something was a search ("photoshop"), so only one written as an extension, or
 * one nothing answers, is offered.
 */
function offerOf(text: string, found: number): TreeSelectCreate | null {
	if (found > 0 && !text.trim().startsWith(".")) return null;
	const typed = typedExtension(text);
	if (typed === null) return null;
	if ("refused" in typed) return typed;
	return isKnownAcceptToken(typed.token) ? null : { key: typed.token, label: `Add ${typed.token}` };
}

/** Props for {@link AcceptPicker}. */
export interface AcceptPickerProps {
	/** The stage's accept tokens as stored. Empty accepts any file. */
	tokens: readonly string[];
	onChange: (tokens: string[]) => void;
	/** The field's accessible name. */
	label: string;
}

/**
 * AcceptPicker — which files a stage takes: whole categories, parts of them, single extensions, or an
 * extension this platform has never heard of, typed in.
 *
 * An extension of the reader's own stays listed after it is unticked, so a slip is one click to undo.
 */
export function AcceptPicker({ tokens, onChange, label }: AcceptPickerProps): JSX.Element {
	const value = readAcceptTokens(tokens);
	const own = useRef<readonly string[]>([]);
	const unlisted = value.filter((t) => !isKnownAcceptToken(t) && !own.current.includes(t));
	if (unlisted.length > 0) own.current = [...own.current, ...unlisted];

	const typed = own.current;
	const options = useMemo(
		(): readonly TreeNode[] =>
			typed.length === 0 ? CATALOGUE : [
				{
					key: "own",
					label: "Added by you",
					group: true,
					children: typed.map((token) => ({ key: token, label: token })),
				},
				...CATALOGUE,
			],
		[typed],
	);

	return (
		<TreeSelect
			options={options}
			value={value}
			onValueChange={(next: string | string[]) => onChange(next as string[])}
			selectionMode="checkbox"
			placeholder="Any file"
			filter
			filterPlaceholder="Search or add a file type…"
			emptyLabel="No file types match."
			showClear
			createOption={offerOf}
			fluid
			aria-label={label}
		/>
	);
}
