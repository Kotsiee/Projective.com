import type { JSX, RefObject } from "preact";
import { useSignal } from "@preact/signals";
import { Tooltip } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { ActionMenu, type MenuItem } from "@projective/ui/navigation";
import { BlockDialog } from "@features/blocks/components/BlockDialog.tsx";
import { blockedNow } from "@features/blocks/core/blocks-store.ts";
import type { ProfileBlockFacts } from "@features/blocks/types/blocks-types.ts";
import { ReportDialog } from "@features/reports/components/ReportDialog.tsx";

/** Props for {@link ProfileMoreMenu}. */
export interface ProfileMoreMenuProps {
	/** The person and the viewer's own block on them (`core/blocks-ssr.ts`). */
	block: ProfileBlockFacts;
	/** The person's user id: the report's subject. */
	userId: string;
	/** The rig's control size: `md` in the hero, `sm` in the band. */
	size: "sm" | "md";
}

const SHELL_AVOID = [".ui-app-shell__sidebar"] as const;

/**
 * ProfileMoreMenu — the overflow (`…`) at the end of a person's profile rig, in the hero and in the
 * sticky header band that takes the rig over (Decision #749 (E)): **Report profile** and **Block** /
 * **Unblock {name}**. The rig renders it only for a signed-in visitor of another person's profile.
 * Block or Unblock follows the viewer's own block, as the page rendered it and as any other control on
 * the page has since moved it (`blocks-store`); each row opens its shared dialog.
 */
export function ProfileMoreMenu(props: ProfileMoreMenuProps): JSX.Element {
	const { block, size } = props;
	const blockOpen = useSignal(false);
	const reportOpen = useSignal(false);
	/** The action the open dialog asks for, fixed at the press so the done state cannot flip it. */
	const action = useSignal<"block" | "unblock">("block");
	const blocked = blockedNow(block.handle, block.blocked) === true;

	const model: MenuItem[] = [
		{
			key: "report",
			label: "Report profile",
			icon: "flag",
			command: () => (reportOpen.value = true),
		},
		{
			key: "block",
			label: blocked ? `Unblock ${block.name}` : `Block ${block.name}`,
			icon: "user-minus",
			danger: !blocked,
			command: () => {
				action.value = blocked ? "unblock" : "block";
				blockOpen.value = true;
			},
		},
	];
	const trigger =
		`ui-button ui-button--neutral ui-button--outlined ui-button--size-${size} ui-button--rounded ui-button--icon-only`;

	return (
		<>
			<ActionMenu
				model={model}
				placement="bottom-end"
				avoid={SHELL_AVOID}
				aria-label={`More for ${block.name}`}
				trigger={(api) => (
					<Tooltip content="More" placement="bottom">
						<button
							type="button"
							ref={api.ref as RefObject<HTMLButtonElement | null>}
							class={`${trigger} pf-rig__cta pf-rig__cta--neutral pf-rig__cta--icon pf-rig__cta--more`}
							aria-label={`More for ${block.name}`}
							aria-haspopup="menu"
							aria-expanded={api.expanded}
							aria-controls={api.panelId}
							onClick={api.toggle}
						>
							<span class="ui-button__icon">
								<Icon name="kebab-horizontal" size="sm" aria-hidden />
							</span>
						</button>
					</Tooltip>
				)}
			/>
			<BlockDialog
				open={blockOpen}
				target={{ handle: block.handle, name: block.name }}
				action={action.value}
			/>
			<ReportDialog
				open={reportOpen}
				subject={{ subjectType: "profile", subjectId: props.userId }}
			/>
		</>
	);
}
