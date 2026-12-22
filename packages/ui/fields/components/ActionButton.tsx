import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import { cx } from "../../core/cx.ts";
import { Icon, type IconName } from "../../icons/components/Icon.tsx";
import type { ButtonBaseProps } from "../types/button.ts";
import { Button } from "./Button.tsx";

// #region Props
/** Props for {@link ActionButton}: a Button's own behaviour, with none of its shape or tone. */
export interface ActionButtonProps extends
	Omit<
		ButtonBaseProps,
		| "label"
		| "icon"
		| "iconPos"
		| "iconOnly"
		| "size"
		| "raised"
		| "rounded"
		| "fluid"
		| "badge"
		| "children"
	> {
	/** What pressing it does, verb first ("Add stage"). */
	label: string;
	/** The leading glyph, or none for an action that only opens something to read. */
	icon?: IconName;
}

/** Props for {@link FilePickButton}. */
export interface FilePickButtonProps extends Omit<ActionButtonProps, "onClick" | "href"> {
	/** The file types offered, as an `<input accept>` list. */
	accept?: string;
	/** Allow more than one file in a single pick. */
	multiple?: boolean;
	/** The picked files, never empty. */
	onFiles: (files: File[]) => void;
}
// #endregion

/**
 * ActionButton — the one add, attach or upload control inside a form (Decision #793): the tier-4
 * neutral outlined `Button` as a pill, at one height, padding, glyph size, gap and weight.
 *
 * It takes no `size`, `variant` or `class`-level shape on purpose. "Add role", "Add stage", "Add from
 * your files" and "Upload" had drifted to three heights and two typefaces because each surface dressed
 * its own; a call site here can say what the action is and nothing about how it looks.
 *
 * It is not a dialog's footer button, a retry, or a row's Remove: those are plain `Button`s.
 */
export function ActionButton(props: ActionButtonProps): JSX.Element {
	const { icon, class: className, ...rest } = props;
	return (
		<Button
			{...rest}
			severity="neutral"
			variant="outlined"
			rounded
			class={cx("ui-button--action", className as string)}
			icon={icon ? <Icon name={icon} size="xs" /> : undefined}
		/>
	);
}

/**
 * FilePickButton — an {@link ActionButton} that opens the device's file picker. A real `<button>`, so
 * it matches the one beside it and answers Enter and Space; the input is only the picker behind it.
 */
export function FilePickButton(props: FilePickButtonProps): JSX.Element {
	const { accept, multiple, onFiles, icon = "upload", ...rest } = props;
	const input = useRef<HTMLInputElement>(null);
	return (
		<>
			<ActionButton {...rest} icon={icon} onClick={() => input.current?.click()} />
			<input
				ref={input}
				type="file"
				hidden
				accept={accept}
				multiple={multiple}
				onChange={(event) => {
					const files = Array.from(event.currentTarget.files ?? []);
					// Cleared, so picking the same file again after removing it still fires a change.
					event.currentTarget.value = "";
					if (files.length > 0) onFiles(files);
				}}
			/>
		</>
	);
}
