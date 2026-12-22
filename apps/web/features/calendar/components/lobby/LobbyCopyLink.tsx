import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";

/** How long a copy's outcome stays on the button. */
const COPIED_MS = 1_800;

/**
 * LobbyCopyLink — the lobby top bar's labelled "Copy lobby link" (Decision #703). The label carries the
 * outcome ("Copied" or "Couldn't copy"), and a live region says it to a reader who sees neither. The
 * icon-only copies inside the page are `CopyButton`'s; this one sits in a bar with room for its words.
 */
export function LobbyCopyLink(props: { text: string }): JSX.Element {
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

	const label = state.value === "copied"
		? "Copied"
		: state.value === "failed"
		? "Couldn’t copy"
		: "Copy lobby link";

	return (
		<>
			<Button
				variant="outlined"
				severity="neutral"
				size="sm"
				icon={<Icon name={state.value === "copied" ? "check" : "link"} size="sm" />}
				label={label}
				reserveLabels={["Copy lobby link", "Couldn’t copy"]}
				onClick={() => void copy()}
			/>
			<span class="ui-visually-hidden" role="status">
				{state.value === "copied" ? "Lobby link copied" : state.value === "failed" ? label : ""}
			</span>
		</>
	);
}
