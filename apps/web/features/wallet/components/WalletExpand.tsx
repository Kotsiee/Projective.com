import type { ComponentChildren, JSX, VNode } from "preact";
import type { Signal } from "@preact/signals";
import { Dialog } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { useIsMobile } from "@projective/ui/hooks";
import { Icon } from "@projective/ui/icons";

// #region Expand control
/** Props for {@link ExpandButton}. */
export interface ExpandButtonProps {
	/** What expands, in words, completing the control's name: "Expand {what}". */
	what: string;
	onExpand: () => void;
	disabled?: boolean;
}

/**
 * The wallet's Expand (Decision #337, ruling E3 FA (h)): a tier-5 ghost in a section's head, its
 * visible word "Expand" leading its accessible name ("Expand recent transactions"), opening the
 * section large in an {@link ExpandDialog}. It is optional and never a hand-off: finance documents
 * have no `/inspect` page.
 */
export function ExpandButton(props: ExpandButtonProps): JSX.Element {
	return (
		<Button
			variant="text"
			severity="secondary"
			size="sm"
			label="Expand"
			icon={<Icon name="expand" size="sm" />}
			aria-label={`Expand ${props.what}`}
			aria-haspopup="dialog"
			disabled={props.disabled}
			onClick={props.onExpand}
		/>
	);
}
// #endregion

// #region Expand dialog
/** Props for {@link ExpandDialog}. */
export interface ExpandDialogProps {
	/** Open state; a Signal, as `Dialog` requires. */
	visible: Signal<boolean>;
	title: string;
	footer?: VNode;
	children: ComponentChildren;
}

/**
 * One `Dialog` hosting a wallet section at full width — the same chart or table the page draws, never
 * a different document (Decision #337, ruling E3 FA (h)). It is a bottom sheet on a phone and centred
 * at `--overlay-w-xl` above. Nothing inside it opens a second dialog, so it never stacks on another
 * (§B.10.9); it opens only from a control on the page, which takes focus back when it closes.
 */
export function ExpandDialog(props: ExpandDialogProps): JSX.Element {
	const mobile = useIsMobile();
	return (
		<Dialog
			visible={props.visible}
			header={props.title}
			footer={props.footer}
			position={mobile ? "bottom" : "center"}
			width="var(--overlay-w-xl)"
			class="wlt-expand-dlg"
		>
			{props.children}
		</Dialog>
	);
}
// #endregion
