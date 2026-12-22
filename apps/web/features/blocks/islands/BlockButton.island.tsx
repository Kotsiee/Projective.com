import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import "../styles/blocks.css";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { BlockDialog } from "../components/BlockDialog.tsx";
import { blockedNow } from "../core/blocks-store.ts";

/** Props for {@link BlockButton}. */
export interface BlockButtonProps {
	/** The person's handle (with or without `@`). */
	handle: string;
	/** The person's display name, for the control's name and the dialog. */
	name: string;
	/** Whether the viewer had blocked them when the page was rendered. */
	blocked: boolean;
}

/**
 * BlockButton — the Block entry point at a profile's foot, beside Report (Decision #749 (E)). The
 * caller renders it only for a signed-in visitor of another PERSON's profile (a team or business has
 * no person to block), decided where the profile's owner is known. Block or Unblock follows the
 * viewer's own block, as the page rendered it and as any other control on the page has since moved it;
 * either opens the shared {@link BlockDialog}.
 */
export default function BlockButton(props: BlockButtonProps): JSX.Element {
	const open = useSignal(false);
	/** The action the open dialog asks for, fixed at the press so the done state cannot flip it. */
	const action = useSignal<"block" | "unblock">("block");
	const blocked = blockedNow(props.handle, props.blocked) === true;

	return (
		<span class="blk-entry">
			<Button
				label={blocked ? "Unblock" : "Block"}
				reserveLabels={["Block", "Unblock"]}
				severity="secondary"
				variant="text"
				size="sm"
				icon={<Icon name="user-minus" />}
				aria-label={blocked ? `Unblock ${props.name}` : `Block ${props.name}`}
				onClick={() => {
					action.value = blocked ? "unblock" : "block";
					open.value = true;
				}}
			/>
			<BlockDialog
				open={open}
				target={{ handle: props.handle, name: props.name }}
				action={action.value}
			/>
		</span>
	);
}
