import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import { Button } from "@projective/ui/fields";
import { Tooltip } from "@projective/ui/feedback";
import { Icon, type IconName } from "@projective/ui/icons";

/** How long a copy's outcome stays in its tooltip and glyph. */
const COPIED_MS = 1_800;

/**
 * CopyButton — an icon-only copy with the outcome in its own tooltip and glyph, and in a live region
 * for a reader who sees neither. A failed copy says so: the clipboard is refused on an insecure origin.
 * Each names what it copies in its glyph, because two buttons with one mark can only be told apart by
 * hovering. Shared by the inspector (`EventSummary`) and the event modal's meeting field.
 */
export function CopyButton(
	props: { text: string; label: string; done: string; icon: IconName },
): JSX.Element {
	const state = useSignal<"idle" | "copied" | "failed">("idle");
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

	async function copy(): Promise<void> {
		try {
			await globalThis.navigator.clipboard.writeText(props.text);
			state.value = "copied";
		} catch {
			state.value = "failed";
		}
		if (timer.current !== null) clearTimeout(timer.current);
		timer.current = setTimeout(() => (state.value = "idle"), COPIED_MS);
	}

	const said = state.value === "copied"
		? props.done
		: state.value === "failed"
		? "Couldn’t reach the clipboard"
		: props.label;

	return (
		<>
			<Tooltip content={said} density="compact">
				<Button
					variant="outlined"
					severity="neutral"
					size="sm"
					iconOnly
					icon={<Icon name={state.value === "copied" ? "check" : props.icon} size="sm" />}
					aria-label={props.label}
					onClick={() => void copy()}
				/>
			</Tooltip>
			<span class="ui-visually-hidden" role="status">{state.value === "idle" ? "" : said}</span>
		</>
	);
}
