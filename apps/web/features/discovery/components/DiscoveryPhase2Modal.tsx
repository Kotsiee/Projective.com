import type { JSX } from "preact";
import { type Signal, useSignal, useSignalEffect } from "@preact/signals";
import { Dialog } from "@projective/ui/feedback";
import { Button, SelectButton } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { styleVars } from "@ui/core/style.ts";
import type { ProfileVisibility } from "@projective/types/profile";
import { ProfileService } from "@features/profile/core/ProfileService.ts";
import {
	VISIBILITY_DEFINITIONS,
	VisibilityHelp,
} from "@features/profile/components/VisibilityHelp.tsx";
import { requestDiscoveryRefresh } from "../core/score-live.ts";

/**
 * DiscoveryPhase2Modal — the moment Profile & trust is finished (Decision #690): a compact
 * celebratory modal, opened by the Discovery Score host on the ONE reading that completes Phase 2
 * (`ScoreCelebration.trustComplete`) and never again. A sparkle with a one-shot teal micro-burst,
 * `Phase 2 complete`, what Phase 3 unlocks, and the one choice that matters now that the profile is
 * real: who can find it. The house `Dialog` (BodyPortal, the overlay stack, focus trap, Escape) at
 * 480px (`--discovery-phase2-w`).
 *
 * The Profile Visibility choice is a `SelectButton` defaulting to Public, with the shared `?`
 * ({@link VisibilityHelp}) defining all three. An under-18 account cannot be Public (Decision #208),
 * so it is offered Unlisted (its default) and Private only. Saving goes through the profile's own
 * route (`ProfileService.save` → `org.save_profile`) — one write path with `/settings/profile` — and
 * asks the score to re-read, since visibility is one of the Explore gate's conditions.
 */
export interface DiscoveryPhase2ModalProps {
	/** Bound visibility — a Signal (the `Dialog` contract). */
	visible: Signal<boolean>;
	/** The person's username, whose profile the choice saves to. */
	handle: string;
	/** An under-18 account: Public is not offered (Decision #208). */
	restricted: boolean;
}

const TITLE_ID = "discovery-phase2-title";
const DESC_ID = "discovery-phase2-visibility-desc";
const SPARKS = 8;

const OPTIONS = [
	{ label: "Public", value: "public" },
	{ label: "Unlisted", value: "unlisted" },
	{ label: "Private", value: "private" },
];

export function DiscoveryPhase2Modal(props: DiscoveryPhase2ModalProps): JSX.Element {
	const { visible, handle, restricted } = props;
	const fallback: ProfileVisibility = restricted ? "unlisted" : "public";
	const choice = useSignal<string>(fallback);
	const busy = useSignal(false);
	const error = useSignal<string | null>(null);

	// Each opening starts from the default, with no stale refusal.
	useSignalEffect(() => {
		if (!visible.value) return;
		choice.value = fallback;
		error.value = null;
		busy.value = false;
	});

	async function save(): Promise<void> {
		if (busy.peek()) return;
		busy.value = true;
		error.value = null;
		const res = await ProfileService.save(handle, {
			visibility: choice.peek() as ProfileVisibility,
		});
		busy.value = false;
		if (!res.ok) {
			error.value = res.message ?? "Your visibility couldn't be saved. Try again.";
			return;
		}
		visible.value = false;
		requestDiscoveryRefresh();
	}

	const current = choice.value as ProfileVisibility;
	return (
		<Dialog
			visible={visible}
			width="var(--discovery-phase2-w)"
			class="discovery-phase2"
			labelledBy={TITLE_ID}
			footer={
				<div class="discovery-phase2__actions">
					<Button
						variant="text"
						severity="secondary"
						label="Not now"
						onClick={() => (visible.value = false)}
						disabled={busy.value}
					/>
					<Button
						label="Save and continue"
						onClick={() => void save()}
						loading={busy.value}
					/>
				</div>
			}
		>
			<div class="discovery-phase2__body">
				<span class="discovery-phase2__burst" aria-hidden="true">
					<Icon name="sparkle" class="discovery-phase2__glyph" />
					{Array.from({ length: SPARKS }, (_, i) => (
						<span
							key={i}
							class="discovery-phase2__spark"
							style={styleVars({ "--spark-i": String(i) })}
						/>
					))}
				</span>
				<h2 id={TITLE_ID} class="discovery-phase2__title">
					Phase 2 complete <span class="discovery-phase2__sep" aria-hidden="true">·</span>{" "}
					<span class="discovery-phase2__unlocked">Phase 3 unlocked</span>
				</h2>
				<p class="discovery-phase2__lead">
					Your profile, identity and payouts are in. Publish a service, a digital product or a
					proposal to go live.
				</p>
				<div class="discovery-phase2__choice">
					<p class="discovery-phase2__label">
						<span id="discovery-phase2-visibility-label">Profile visibility</span>
						<VisibilityHelp />
					</p>
					<SelectButton
						options={restricted ? OPTIONS.filter((o) => o.value !== "public") : OPTIONS}
						value={choice}
						disabled={busy.value}
						aria-label="Profile visibility"
						aria-describedby={DESC_ID}
						onValueChange={(next) => (choice.value = next as string)}
					/>
					<p id={DESC_ID} class="discovery-phase2__desc">
						{VISIBILITY_DEFINITIONS[current] ?? VISIBILITY_DEFINITIONS[fallback]}
					</p>
					{error.value ? <p class="discovery-phase2__error" role="alert">{error.value}</p> : null}
				</div>
			</div>
		</Dialog>
	);
}
