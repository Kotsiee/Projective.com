import type { JSX, TargetedMouseEvent } from "preact";
import type { Signal } from "@preact/signals";
import { Dialog } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { openSettings } from "@features/settings/core/settings-bridge.ts";
import { settingsHref } from "@features/settings/core/settings-registry.ts";
import type { CreateRefusal } from "../core/create-refusal.ts";

/** Props for {@link CreateRefusalDialog}. */
export interface CreateRefusalDialogProps {
	/** Whether it is open. A `Signal`, because `Dialog` writes its own dismissal into it. */
	open: Signal<boolean>;
	refusal: CreateRefusal;
	onClose: () => void;
}

/**
 * CreateRefusalDialog — says why this account can't create what was just asked for, over the page the
 * reader is on, with the one step that would change the answer when there is one (Decision #792).
 * Closing it leaves everything as it was; the step is a link the reader chooses to follow. Opened by
 * the create host alone.
 */
export function CreateRefusalDialog(props: CreateRefusalDialogProps): JSX.Element {
	const { fix, title, message } = props.refusal;

	/** Settings opens over the page too, so a plain press does not leave it. */
	function onFix(event: TargetedMouseEvent<HTMLElement>): void {
		if (fix?.kind !== "settings") return;
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
			return;
		}
		event.preventDefault();
		props.onClose();
		openSettings(fix.section, fix.anchor);
	}

	return (
		<Dialog
			visible={props.open}
			onVisibleChange={(visible) => {
				if (!visible) props.onClose();
			}}
			header={title}
			modal
			width="27rem"
			initialFocus="title"
			footer={
				<>
					<Button
						variant="text"
						label={fix ? "Not now" : "Close"}
						onClick={props.onClose}
					/>
					{fix && (
						<Button
							structural
							label={fix.label}
							href={fix.kind === "link" ? fix.href : settingsHref(fix.section, fix.anchor)}
							onClick={onFix}
						/>
					)}
				</>
			}
		>
			<p>{message}</p>
		</Dialog>
	);
}
