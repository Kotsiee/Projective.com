import type { JSX } from "preact";
import { StatusDot } from "@projective/ui/display";
import { Tooltip } from "@projective/ui/feedback";
import { UserAvatar } from "@web/components/UserAvatar.tsx";
import type { PresenceTone } from "@web/features/shell/core/account-setup.ts";

// #region Geometry
/**
 * The ring's SVG geometry per avatar size, in the avatar's own pixel grid at the base type scale: the
 * box is the avatar plus `--space-1` on every side (a 2-unit gap and a 2-unit stroke), so the ring
 * scales with the avatar under text zoom rather than drifting onto its face.
 */
const RING = {
	sm: { box: 36, stroke: 2 },
	md: { box: 48, stroke: 2 },
} as const;

/**
 * The avatar's own diameter at the base type scale (`--avatar-size` for `sm` · `md`: 1.75rem ·
 * 2.5rem) — the picture's intrinsic `width`/`height`, so it decodes at its box size with no reflow.
 */
const AVATAR_PX = { sm: 28, md: 40 } as const;
// #endregion

/** Props for {@link ProfileProgressAvatar}. */
export interface ProfileProgressAvatarProps {
	/** The person's display name (the avatar's accessible name and initials). */
	label: string;
	/** The profile photo URL, if any. */
	image?: string;
	/** `sm` for the header trigger, `md` for the popover's identity block. */
	size: "sm" | "md";
	/**
	 * Profile completeness, `0`–`100`; `null` draws NO ring — an unmeasured profile is not a 0% one.
	 */
	percent: number | null;
	/**
	 * The status dot's tone; `null` draws none — nothing to say (no status and no published hours), or
	 * a status its owner hides (Decision #701: a hidden status draws no dot at all, even for its owner).
	 */
	presence: PresenceTone | null;
	/**
	 * The status in words ("Busy · Until 3:00 PM · In a workshop"): the dot's tooltip, opened by
	 * hovering it. Absent, the dot has no tooltip and its host's own name says the status.
	 */
	presenceLabel?: string;
	/** Plays the one-shot milestone stamp on the ring (Decision #155). */
	celebrate?: boolean;
}

/**
 * ProfileProgressAvatar — the person's avatar inside a profile-completion ring, with a status dot at
 * its bottom-left (Decision #701), cut out of the ground with a ring of the surface it sits on.
 *
 * The ring is two concentric circles on a `pathLength` of 100, so `stroke-dashoffset` IS the missing
 * percentage: the track in a quiet neutral, the arc in `--primary`, turning `--success` once complete.
 * Its offset transitions on `--ease-standard`, collapsed to a jump under both reduced-motion channels.
 *
 * Wholly decorative (`aria-hidden`): the percentage and the presence are SPOKEN by the control that
 * hosts this — the header trigger folds them into its label, the popover's nudge is a real
 * `progressbar` — because a second progressbar inside a button announces twice and nests badly.
 */
export function ProfileProgressAvatar(props: ProfileProgressAvatarProps): JSX.Element {
	const { label, image, size, percent, presence, presenceLabel, celebrate = false } = props;
	const { box, stroke } = RING[size];
	const r = (box - stroke) / 2;
	const pct = percent === null ? null : Math.min(100, Math.max(0, percent));

	return (
		<span
			class="shell-ring"
			data-size={size}
			data-celebrate={celebrate ? "true" : undefined}
			data-ring={pct === null
				? undefined
				: pct >= 100
				? "complete"
				: pct <= 0
				? "empty"
				: "partial"}
		>
			{pct !== null && (
				<svg
					class="shell-ring__svg"
					viewBox={`0 0 ${box} ${box}`}
					aria-hidden="true"
					focusable="false"
				>
					<circle
						class="shell-ring__track"
						cx={box / 2}
						cy={box / 2}
						r={r}
						fill="none"
						stroke-width={stroke}
						pathLength={100}
					/>
					<circle
						class="shell-ring__arc"
						cx={box / 2}
						cy={box / 2}
						r={r}
						fill="none"
						stroke-width={stroke}
						pathLength={100}
						stroke-dasharray={100}
						stroke-dashoffset={100 - pct}
					/>
				</svg>
			)}
			{
				/* Eager + synchronous decode: this picture is first-paint chrome, and a header that shows
				   the ring a frame before the face it surrounds is the pop-in this component exists to
				   avoid. */
			}
			<UserAvatar
				label={label}
				image={image}
				size={size}
				loading="eager"
				decoding="sync"
				intrinsicSize={AVATAR_PX[size]}
			/>
			{presence && (presenceLabel
				? (
					<span class="shell-ring__pip">
						<Tooltip content={presenceLabel} placement="bottom-start" density="compact">
							<StatusDot status={presence} size={size} cutout />
						</Tooltip>
					</span>
				)
				: (
					<span class="shell-ring__pip">
						<StatusDot status={presence} size={size} cutout />
					</span>
				))}
		</span>
	);
}
