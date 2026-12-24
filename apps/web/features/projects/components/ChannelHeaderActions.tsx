import type { ComponentChildren, JSX } from "preact";
import { useIsMobile } from "@projective/ui/hooks";
import { PHONE_ACTIONS_ID } from "@projective/ui/navigation";
import { BodyPortal } from "@projective/ui/overlay";

/** Props for {@link ChannelHeaderActions}. */
export interface ChannelHeaderActionsProps {
	/** The room's action buttons, in order. */
	children: ComponentChildren;
}

/**
 * ChannelHeaderActions — where a room's own actions stand: at the end of its header band, and on a phone
 * in the top bar beside its name (DESIGN_SYSTEM.md §D.3). They are moved, never drawn twice: a phone's
 * band keeps the room's tabs alone (`.chan-header--in-bar`), which hides the server's copy until the
 * island picks the place.
 *
 * Shared by the three rooms that wear the `.chan-*` chrome: a project's, a conversation's and a team's or
 * business's channel.
 */
export function ChannelHeaderActions({ children }: ChannelHeaderActionsProps): JSX.Element {
	const phone = useIsMobile();
	return phone
		? <BodyPortal slotId={PHONE_ACTIONS_ID}>{children}</BodyPortal>
		: <div class="chan-header__actions">{children}</div>;
}
