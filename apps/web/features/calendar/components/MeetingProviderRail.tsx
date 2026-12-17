import type { JSX, TargetedKeyboardEvent } from "preact";
import { Tooltip } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { MEETING_PROVIDER_LABEL, type MeetingProvider } from "@projective/types/scheduling";
import { GoogleMark, MicrosoftMark } from "@features/shell/components/brand-marks.tsx";

/**
 * MeetingProviderRail — which tool the room is made with, as one segmented rail of marks.
 *
 * A WAI-ARIA radiogroup: one tab stop on the checked segment, Arrow keys move and select, Home/End
 * jump to the ends. Each segment is named by `aria-label` and shows the same name on its portal
 * `Tooltip`, because a mark alone is not a name (§B.6). The marks are `aria-hidden`.
 *
 * Zoom has no brand artwork in `brand-marks.tsx`, so it draws the registry's video glyph; Teams
 * draws the Microsoft mark and Meet the Google mark, which name the vendor rather than the product.
 *
 * **None comes first and is a word, not a mark** (Decision #700): a meeting is opt-in, so "no video
 * meeting" is the rail's resting answer and has to read as one at a glance.
 */
export interface MeetingProviderRailProps {
	/** The provider picked, or `null` for no video meeting. */
	value: MeetingProvider | null;
	onChange: (provider: MeetingProvider | null) => void;
	/** The id of the visible label this group is named by. */
	labelledBy: string;
}

const NONE_LABEL = "No video meeting";

const RAIL: { value: MeetingProvider | null; mark: () => JSX.Element }[] = [
	{ value: null, mark: () => <span class="evm-providers__word">None</span> },
	{ value: "google", mark: () => <GoogleMark class="evm-providers__mark" /> },
	{ value: "zoom", mark: () => <Icon name="video-camera" size="sm" class="evm-providers__mark" /> },
	{ value: "microsoft_teams", mark: () => <MicrosoftMark class="evm-providers__mark" /> },
	{ value: "custom", mark: () => <Icon name="link" size="sm" class="evm-providers__mark" /> },
];

/** A provider's mark as the rail draws it, for a line that names the room it made. */
export function MeetingProviderMark(props: { provider: MeetingProvider }): JSX.Element | null {
	const entry = RAIL.find((r) => r.value === props.provider);
	return entry ? entry.mark() : null;
}

export function MeetingProviderRail(props: MeetingProviderRailProps): JSX.Element {
	const checked = RAIL.findIndex((r) => r.value === props.value);

	function onKeyDown(e: TargetedKeyboardEvent<HTMLButtonElement>, i: number): void {
		const n = RAIL.length;
		const next = e.key === "ArrowRight" || e.key === "ArrowDown"
			? (i + 1) % n
			: e.key === "ArrowLeft" || e.key === "ArrowUp"
			? (i - 1 + n) % n
			: e.key === "Home"
			? 0
			: e.key === "End"
			? n - 1
			: -1;
		if (next < 0) return;
		e.preventDefault();
		props.onChange(RAIL[next].value);
		// `closest`, not `parentElement`: each segment sits inside its Tooltip's anchor span.
		e.currentTarget.closest('[role="radiogroup"]')
			?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
	}

	return (
		<div class="evm-providers" role="radiogroup" aria-labelledby={props.labelledBy}>
			{RAIL.map((r, i) => {
				const label = r.value ? MEETING_PROVIDER_LABEL[r.value] : NONE_LABEL;
				const on = i === checked;
				return (
					<Tooltip key={r.value ?? "none"} content={label} density="compact">
						<button
							type="button"
							role="radio"
							class="evm-providers__opt"
							data-word={r.value ? undefined : "true"}
							aria-checked={on ? "true" : "false"}
							aria-label={label}
							tabIndex={on || (checked < 0 && i === 0) ? 0 : -1}
							onClick={() => props.onChange(r.value)}
							onKeyDown={(e) => onKeyDown(e, i)}
						>
							{r.mark()}
						</button>
					</Tooltip>
				);
			})}
		</div>
	);
}
