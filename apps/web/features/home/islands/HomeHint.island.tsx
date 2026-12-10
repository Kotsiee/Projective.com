import { HintPopover } from "@projective/ui/feedback";

/**
 * HomeHint — the `?` beside a command-center section's heading (Decision #715): the section's
 * explanation, moved out of the body into an anchored `HintPopover` (portalled, never a side panel), so
 * the body carries one crisp line and the why is one press away.
 *
 * An island because the popover opens on the client; the section itself is server-rendered. The same
 * text stays in the DOM beside the heading (visually hidden, the section's `aria-describedby`), because
 * a portalled panel that is unmounted while closed cannot be a description target.
 */
export interface HomeHintProps {
	/** The trigger's and the panel's accessible name ("About Needs you"). */
	label: string;
	/** The explanation, as plain text. */
	text: string;
}

export default function HomeHint({ label, text }: HomeHintProps) {
	return (
		<HintPopover label={label} placement="bottom-start" openOnHover>
			{text}
		</HintPopover>
	);
}
