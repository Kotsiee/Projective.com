import type { JSX } from "preact";
import "../styles/publish.css";
import type { WorkspaceKind } from "@projective/types/workspace";
import { Button } from "@projective/ui/fields";
import { ConfirmDialog } from "@projective/ui/feedback";
import { usePublishFlow } from "../hooks/usePublishFlow.ts";

/**
 * PublishWorkspaceButton — a draft team's or business's Publish (Decisions #719, #720), offered where
 * `publishAction` says: the console lane's header and the command center hero. It is the primary
 * workflow commit (tier 3, §B.8.1). Pressing it runs {@link usePublishFlow}: while the profile has a
 * part left it opens that part's editor; once nothing is left it asks in a `ConfirmDialog` what
 * publishing does, and only the dialog's accept writes `active`, after which the page reloads. A
 * refusal is said beside the control, and nothing changes.
 */
export interface PublishWorkspaceButtonProps {
	kind: WorkspaceKind;
	id: string;
	/** `Publish team`. */
	label: string;
	/** Fill the line (the lane's header). */
	fluid?: boolean;
	class?: string;
}

export function PublishWorkspaceButton(props: PublishWorkspaceButtonProps): JSX.Element {
	const flow = usePublishFlow({ kind: props.kind, id: props.id });
	const confirm = flow.confirm.value;
	const className = [
		"wsp-publish",
		props.fluid ? "wsp-publish--fluid" : null,
		props.class,
	].filter(Boolean).join(" ");
	return (
		<div class={className}>
			<Button
				size="sm"
				label={props.label}
				loading={flow.busy.value}
				fluid={props.fluid}
				onClick={() => void flow.start()}
			/>
			{flow.failure.value
				? <p class="wsp-publish__error" role="alert">{flow.failure.value}</p>
				: null}
			{confirm && (
				<ConfirmDialog
					visible={flow.open}
					header={confirm.header}
					message={confirm.message}
					acceptLabel={confirm.accept}
					rejectLabel={confirm.reject}
					onAccept={() => void flow.accept()}
				/>
			)}
		</div>
	);
}
