import type { JSX } from "preact";
import type { Signal } from "@preact/signals";
import "../../styles/contract-terms.css";
import { Dialog } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { useIsMobile } from "@projective/ui/hooks";
import type { ProjectAttachment } from "../../types/projects-types.ts";
import { CUSTOM_TERMS_DISCLAIMER, CUSTOM_TERMS_LIMITS } from "../../core/contract-terms.ts";

/**
 * CustomTermsDialog — the custom-terms statement shown before a client's own contract is attached
 * (Decision #778). It lists what a custom contract cannot override (the law that applies, Projective's
 * Terms and Escrow Terms, human rights, working-time and labour standards) and says plainly that
 * Projective does not review, approve or certify the contract. Confirming it performs the attach it
 * was opened for, and the save stores who confirmed and when; cancelling uploads and attaches nothing.
 *
 * Opened for one document at a time, named in the first line, because the confirmation is stored
 * against that document and a replacement is confirmed again. A bottom sheet on a phone, like the
 * stage-archive confirmation. Static content, never boxed (§B.4): a lede, a plain list, a meta line.
 */

/** What confirming the statement does: upload a file, attach a picked one, or confirm a held one. */
export type PendingContract =
	| { kind: "upload"; name: string; file: File }
	| { kind: "pick"; name: string; doc: ProjectAttachment }
	| { kind: "held"; name: string };

/** Props for {@link CustomTermsDialog}. */
export interface CustomTermsDialogProps {
	/** Whether the dialog is open. A Signal, as every `Dialog` needs. */
	open: Signal<boolean>;
	/** The contract the statement is being confirmed for; cleared when the dialog closes. */
	pending: Signal<PendingContract | null>;
	/** Carry out the attach the dialog was opened for. */
	onConfirm: (pending: PendingContract) => void;
}

export function CustomTermsDialog(
	{ open, pending, onConfirm }: CustomTermsDialogProps,
): JSX.Element {
	const mobile = useIsMobile();
	const current = pending.value;
	const close = () => {
		open.value = false;
		pending.value = null;
	};
	return (
		<Dialog
			visible={open}
			position={mobile ? "bottom" : "center"}
			header="Before you use your own contract"
			class="psu-statement"
			width="min(34rem, calc(100vw - 2rem))"
			onVisibleChange={(visible) => {
				if (!visible) pending.value = null;
			}}
			footer={
				<div class="psu-terms__actions">
					<Button label="Cancel" severity="secondary" variant="text" onClick={close} />
					<Button
						label={current?.kind === "held" ? "I understand" : "I understand, attach it"}
						disabled={current === null}
						onClick={() => {
							if (!current) return;
							close();
							onConfirm(current);
						}}
					/>
				</div>
			}
		>
			<div class="psu-statement__body">
				<p class="psu-statement__lede">
					{current
						? (
							<>
								<strong>{current.name}</strong>{" "}
								will govern the work between you and the people you hire. It cannot override:
							</>
						)
						: "Your contract will govern the work between you and the people you hire. It cannot override:"}
				</p>
				<ul class="psu-statement__limits">
					{CUSTOM_TERMS_LIMITS.map((line) => <li key={line}>{line}</li>)}
				</ul>
				<p class="psu-statement__meta">{CUSTOM_TERMS_DISCLAIMER}</p>
			</div>
		</Dialog>
	);
}
