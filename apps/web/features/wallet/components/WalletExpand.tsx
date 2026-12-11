import type { JSX } from "preact";
import { Button } from "@projective/ui/fields";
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
 * section large in a dialog: the ledger's through the `walletDialog` signal, so it never stacks on
 * another (§B.10.9). It is optional and never a hand-off: finance documents have no `/inspect` page.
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
