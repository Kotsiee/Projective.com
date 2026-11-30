import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { Button } from "@projective/ui/fields";
import { InlineNotice } from "@projective/ui/feedback";
import { twoStepEnabled, type TwoStepFactor, type TwoStepState } from "@projective/types/auth";
import { StepUpDialog } from "@features/auth/components/StepUpDialog.tsx";
import { useStepUp } from "@features/auth/hooks/useStepUp.ts";
import { runWithStepUp, TwoStepClient } from "@features/auth/core/two-step-client.ts";
import {
	IDLE,
	type SaveState,
	SaveStatus,
	SettingsBlock,
	SettingsRow,
} from "../../SettingsParts.tsx";
import { longDate } from "../../../core/settings-dates.ts";
import { TwoStepEnrollDialog } from "./TwoStepEnrollDialog.tsx";

/**
 * The six actions that ask for the code once two-step verification guards them (Decision #336,
 * ruling I3; the sign-in address by Decision #451). MFA2 builds the guard; the copy names them now so
 * the person knows what turning it on means.
 */
export const STEP_UP_ACTIONS = [
	"withdrawing money",
	"changing your payout account",
	"transferring a workspace's ownership",
	"giving someone co-owner rights",
	"deleting your account",
	"changing the address you sign in with",
] as const;

/** Props for {@link TwoStepBlock}. */
export interface TwoStepBlockProps {
	/** The authenticators and the session's level, or `null` when they couldn't be read. */
	state: TwoStepState | null;
	locale: string;
}

/**
 * Two-step verification (Decision #336, ruling I3 (a); Decision #612): turn it on with an
 * authenticator app, add a backup (offered while there is only one, so a lost phone isn't a lock-out),
 * and remove one. Removing a verified authenticator needs a fresh code: the route answers `stepUp`,
 * the StepUpDialog asks for it, and the removal is retried once.
 */
export function TwoStepBlock(props: TwoStepBlockProps): JSX.Element {
	const factors = useSignal<TwoStepFactor[] | null>(props.state?.factors ?? null);
	const enrollOpen = useSignal(false);
	const removing = useSignal<string | null>(null);
	const status = useSignal<SaveState>(IDLE);
	const stepUp = useStepUp();

	const verified = (factors.value ?? []).filter((f) => f.status === "verified");
	const on = twoStepEnabled(factors.value ?? []);

	async function reload(): Promise<void> {
		const res = await TwoStepClient.state();
		if (res.ok && res.data) factors.value = res.data.factors;
	}

	async function remove(factor: TwoStepFactor): Promise<void> {
		removing.value = factor.id;
		status.value = { tone: "busy", text: "Removing…" };
		const res = await runWithStepUp(() => TwoStepClient.unenroll(factor.id), stepUp.request);
		removing.value = null;
		if (!res.ok) {
			status.value = res.stepUp
				? IDLE
				: { tone: "error", text: res.message ?? "That didn't work." };
			return;
		}
		factors.value = res.data?.factors ?? factors.value;
		const left = (res.data?.factors ?? []).some((f) => f.status === "verified");
		status.value = {
			tone: "saved",
			text: left ? `${factor.name} removed.` : "Two-step verification is off.",
		};
	}

	const actions = `${STEP_UP_ACTIONS.slice(0, -1).join(", ")} or ${STEP_UP_ACTIONS.at(-1)}`;

	return (
		<SettingsBlock
			anchor="two-step"
			title="Two-step verification"
			description={`A code from an authenticator app when you sign in, and before ${actions}.`}
		>
			{factors.value === null
				? <InlineNotice align="start" text="Two-step verification couldn't be loaded just now." />
				: (
					<>
						<SettingsRow
							label={on ? "On" : "Off"}
							descId="stg-two-step-desc"
							description={on
								? verified.length === 1
									? "Add a backup — a password manager or a second device — so losing your phone doesn't lock you out."
									: `${verified.length} authenticators can give you a code.`
								: "Anyone with your password could sign in. Add an authenticator app to ask for a code too."}
							control={on
								? (
									<Button
										severity="neutral"
										variant="outlined"
										size="sm"
										label="Add a backup"
										onClick={() => (enrollOpen.value = true)}
									/>
								)
								: <Button size="sm" label="Turn on" onClick={() => (enrollOpen.value = true)} />}
						/>
						{verified.length
							? (
								<ul class="stg-two-step" aria-label="Your authenticators">
									{verified.map((factor) => (
										<li key={factor.id} class="stg-two-step__item">
											<div class="stg-two-step__text">
												<span class="stg-two-step__name">{factor.name}</span>
												<span class="stg-two-step__meta">
													{factor.createdAt
														? `Added ${longDate(factor.createdAt, props.locale)}`
														: "Authenticator app"}
												</span>
											</div>
											<Button
												label="Remove"
												variant="text"
												severity="danger"
												size="sm"
												loading={removing.value === factor.id}
												aria-label={`Remove ${factor.name}`}
												onClick={() => remove(factor)}
											/>
										</li>
									))}
								</ul>
							)
							: null}
					</>
				)}
			<SaveStatus state={status.value} />
			<TwoStepEnrollDialog
				open={enrollOpen}
				second={on}
				onAdded={(message) => {
					status.value = { tone: "saved", text: message };
					void reload();
				}}
			/>
			<StepUpDialog controller={stepUp} action="remove an authenticator" factors={verified} />
		</SettingsBlock>
	);
}
