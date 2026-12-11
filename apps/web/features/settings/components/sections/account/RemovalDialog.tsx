import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { type Signal, useSignal } from "@preact/signals";
import { Dialog } from "@projective/ui/feedback";
import { Button, InputText } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import {
	type AccountLifecycle,
	DELETION_BLOCKER_COPY,
	DELETION_CONFIRMATION,
	type DeletionBlocker,
	type DeletionScope,
	type DeletionWindows,
	type ErasureSeat,
} from "@projective/types/org";
import { StepUpDialog } from "@features/auth/components/StepUpDialog.tsx";
import { useStepUp } from "@features/auth/hooks/useStepUp.ts";
import { runWithStepUp } from "@features/auth/core/two-step-client.ts";
import { SettingsService } from "../../../core/SettingsService.ts";

/**
 * The three removals a person can ask for: a switch to client (the freelancer profile waits, and
 * comes back if they return), an explicit erasure of the freelancer data, and an account deletion.
 */
export type RemovalKind = "switch" | "erase_freelancer" | "account";

interface RemovalCopy {
	title: string;
	lede: string;
	consequences: readonly string[];
	verb: string;
}

/** What each removal tells the person before they confirm it, in the windows the dials set. */
function removalCopy(kind: RemovalKind, windows: DeletionWindows): RemovalCopy {
	const keep = windows.freelancerProfileDays;
	const erase = windows.erasureDays;
	switch (kind) {
		case "switch":
			return {
				title: "Switch to a client account",
				lede:
					`We keep your freelancer profile for ${keep} days in case you come back. You stop selling at once.`,
				consequences: [
					"Your services and products are taken down now, and archived for good after the waiting period.",
					"After it, your skills, hire questions and seller details are erased and can't be recovered.",
					"Your reviews, Standing and payment records stay — clients and regulators rely on them.",
					`Changed your mind? Become a freelancer again within ${keep} days and everything comes back.`,
				],
				verb: "Switch to client only",
			};
		case "erase_freelancer":
			return {
				title: "Erase my freelancer data",
				lede:
					`Your freelancer data is erased within ${erase} days. You stop selling at once and stay a client.`,
				consequences: [
					"Your services and products are taken down now, and archived for good when the erasure runs.",
					"Your skills, hire questions and seller details are erased and can't be recovered.",
					"Your reviews, Standing and payment records stay — clients and regulators rely on them.",
					"Until it runs, you can cancel from this page.",
				],
				verb: "Erase freelancer data",
			};
		case "account":
			return {
				title: "Delete your account",
				lede:
					`Your profile is hidden at once, and your account is permanently erased after ${erase} days.`,
				consequences: [
					"Your name, handle, photos, profile and email addresses are erased and can't be recovered.",
					"Your listings are taken down now and archived for good after the waiting period.",
					"If money moved through your account, its records stay, and so do your legal name, date of birth and payout details, encrypted and locked away, for as long as the law requires.",
					`You can cancel any time in the next ${erase} days from this page.`,
				],
				verb: "Delete my account",
			};
	}
}

const SEAT_KIND: Readonly<Record<ErasureSeat["kind"], string>> = {
	team: "team",
	business: "business",
	enterprise: "enterprise",
};

const SCOPE: Readonly<Record<RemovalKind, DeletionScope>> = {
	switch: "freelancer_profile",
	erase_freelancer: "freelancer_profile",
	account: "account",
};

/** Props for {@link RemovalDialog}. */
export interface RemovalDialogProps {
	open: Signal<boolean>;
	kind: RemovalKind;
	/** How long each removal waits, from the lifecycle payload (the dials); never a constant. */
	windows: DeletionWindows;
	/** What would refuse the schedule right now — the confirm stays off while any remain. */
	blockers: readonly DeletionBlocker[];
	/** The seats scheduling leaves at once (IDENTITY ERA3): listed before the typed confirmation. */
	seats: readonly ErasureSeat[];
	/** `claimsStale`: the removal landed but the session could not be re-issued (Decision #193). */
	onScheduled: (lifecycle: AccountLifecycle, claimsStale: boolean) => void;
}

/**
 * RemovalDialog — the high-friction confirmation for switching to client, erasing the freelancer
 * data or deleting the account. It says exactly what goes and what stays and when, lists anything
 * that must be finished first (and keeps the confirm off until it is), and asks the person to type
 * {@link DELETION_CONFIRMATION} — a phrase every account can type, including one that only signs in
 * with Google. The definer checks the phrase again and sets the window from its dial.
 *
 * An erasure (the account, or the freelancer data) is a sensitive action (Decision #729): a person
 * with an authenticator is asked for a recent code (`StepUpDialog`, then one retry); a person without
 * one goes on, erasure being a legal right.
 */
export function RemovalDialog(props: RemovalDialogProps): JSX.Element {
	const copy = removalCopy(props.kind, props.windows);
	const scope = SCOPE[props.kind];
	const typed = useSignal("");
	const busy = useSignal(false);
	const stepUp = useStepUp();
	const error = useSignal<string | null>(null);
	const fieldRef = useRef<HTMLDivElement>(null);
	const inputId = `stg-removal-${props.kind}`;

	useEffect(() => {
		if (!props.open.value) return;
		typed.value = "";
		error.value = null;
	}, [props.open.value]);

	const blocked = props.blockers.length > 0;
	const ready = !blocked && typed.value.trim() === DELETION_CONFIRMATION;

	async function confirm(): Promise<void> {
		if (!ready || busy.value) return;
		busy.value = true;
		error.value = null;
		const confirmation = typed.value.trim();
		const res = await runWithStepUp(() =>
			SettingsService.scheduleDeletion({
				scope,
				confirmation,
				...(props.kind === "erase_freelancer" ? { explicit: true } : {}),
			}), stepUp.request);
		busy.value = false;
		if (!res.ok) {
			error.value = res.message;
			return;
		}
		props.open.value = false;
		props.onScheduled(res.data.lifecycle, res.data.claimsStale === true);
	}

	return (
		<Dialog
			visible={props.open}
			role="alertdialog"
			header={copy.title}
			width="var(--overlay-w-md)"
			class="stg-removal"
			initialFocusRef={fieldRef}
			footer={
				<div class="stg-removal__actions">
					<Button
						label="Keep everything"
						variant="text"
						severity="secondary"
						onClick={() => (props.open.value = false)}
					/>
					<Button
						label={copy.verb}
						severity="danger"
						loading={busy.value}
						disabled={!ready}
						onClick={confirm}
					/>
				</div>
			}
		>
			<div class="stg-removal__body">
				<p class="stg-removal__lede">
					<Icon name="warning" size="sm" aria-hidden="true" />
					{copy.lede}
				</p>
				<ul class="stg-removal__list">
					{copy.consequences.map((line) => <li key={line}>{line}</li>)}
				</ul>
				{props.seats.length > 0
					? (
						<div class="stg-removal__seats">
							<p class="stg-removal__seats-title">Scheduling leaves these seats</p>
							<ul class="stg-removal__list">
								{props.seats.map((seat) => (
									<li key={`${seat.kind}:${seat.handle}`}>
										{seat.name} · {SEAT_KIND[seat.kind]}
									</li>
								))}
							</ul>
							<p class="stg-removal__seats-note">
								Cancelling later won't give these seats back. Your stake in a team's payouts goes to
								its other members, by the team's split rule.
							</p>
						</div>
					)
					: null}
				{blocked
					? (
						<div class="stg-removal__blockers" role="status">
							<p class="stg-removal__blockers-title">Finish these first</p>
							<ul class="stg-removal__list">
								{props.blockers.map((code) => <li key={code}>{DELETION_BLOCKER_COPY[code]}</li>)}
							</ul>
						</div>
					)
					: (
						<div class="stg-field" ref={fieldRef}>
							<label class="stg-field__label" for={inputId}>
								Type <strong>{DELETION_CONFIRMATION}</strong> to confirm
							</label>
							<InputText
								id={inputId}
								value={typed}
								fluid
								autoComplete="off"
								aria-describedby={error.value ? `${inputId}-error` : undefined}
								onValueChange={(value: string) => (typed.value = value)}
								onKeyDown={(event: JSX.TargetedKeyboardEvent<HTMLInputElement>) => {
									if (event.key === "Enter") {
										event.preventDefault();
										void confirm();
									}
								}}
							/>
						</div>
					)}
				{error.value
					? (
						<p id={`${inputId}-error`} class="stg-field__hint stg-field__hint--error" role="alert">
							{error.value}
						</p>
					)
					: null}
				<StepUpDialog controller={stepUp} action={copy.verb.toLowerCase()} />
			</div>
		</Dialog>
	);
}
