import type { JSX, TargetedKeyboardEvent } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { type Signal, useSignal } from "@preact/signals";
import { Dialog } from "@projective/ui/feedback";
import { Button, FormControl, InputText, Password } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { dsConfig } from "@projective/ui/system";
import {
	type AccountLifecycle,
	DELETION_BLOCKER_COPY,
	DELETION_CONFIRMATION,
	type DeletionBlocker,
	type DeletionScope,
	type DeletionWindows,
	type ErasureCheck,
	type ErasureSeat,
} from "@projective/types/org";
import { StepUpDialog } from "@features/auth/components/StepUpDialog.tsx";
import { CaptchaField } from "@features/auth/components/CaptchaField.tsx";
import { useCaptcha } from "@features/auth/hooks/useCaptcha.ts";
import { useStepUp } from "@features/auth/hooks/useStepUp.ts";
import { runWithStepUp } from "@features/auth/core/two-step-client.ts";
import { type GisCredentialResponse, loadGis } from "@features/auth/core/gis-js.ts";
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
	/**
	 * How an erasure asks the person to confirm it is them (the lifecycle's `erasureCheck`, Decision
	 * #743). A switch to client erases nothing and asks nothing.
	 */
	erasureCheck: ErasureCheck;
	/** `claimsStale`: the removal landed but the session could not be re-issued (Decision #193). */
	onScheduled: (lifecycle: AccountLifecycle, claimsStale: boolean) => void;
}

/** Where the Google confirmation stands: loading Google's button, drawn, confirmed, or not offered. */
type GoogleState = "loading" | "ready" | "confirmed" | "unavailable";

const GOOGLE_UNAVAILABLE =
	"Google sign-in isn't available right now. Try again later, or set a password under Password and confirm with that.";

/**
 * RemovalDialog — the high-friction confirmation for switching to client, erasing the freelancer
 * data or deleting the account. It says exactly what goes and what stays and when, lists anything
 * that must be finished first (and keeps the confirm off until it is), and asks the person to type
 * {@link DELETION_CONFIRMATION}. The definer checks the phrase again and sets the window from its dial.
 *
 * An erasure (the account, or the freelancer data) is a sensitive action (Decision #729). The person
 * also confirms it is them, the way their account allows (`erasureCheck`, Decision #743): a recent
 * code from their authenticator (`StepUpDialog`, then one retry); else their current password, with
 * the bot check; else, for an account that only signs in with Google, Google's own button, whose ID
 * token the route checks is for their Google identity. Erasure being a legal right, it is never
 * behind turning two-step on.
 */
export function RemovalDialog(props: RemovalDialogProps): JSX.Element {
	const copy = removalCopy(props.kind, props.windows);
	const scope = SCOPE[props.kind];
	const typed = useSignal("");
	const busy = useSignal(false);
	const stepUp = useStepUp();
	const captcha = useCaptcha();
	const error = useSignal<string | null>(null);
	const password = useSignal("");
	const passwordError = useSignal<string | null>(null);
	const googleCredential = useSignal<string | null>(null);
	const googleState = useSignal<GoogleState>("loading");
	const googleHost = useRef<HTMLDivElement | null>(null);
	const fieldRef = useRef<HTMLDivElement>(null);
	const inputId = `stg-removal-${props.kind}`;
	const check = props.kind === "switch" ? null : props.erasureCheck;

	useEffect(() => {
		if (!props.open.value) return;
		typed.value = "";
		error.value = null;
		password.value = "";
		passwordError.value = null;
		googleCredential.value = null;
		// Each opening asks Google afresh: the host's next ref draws the button again.
		googleState.value = "loading";
		googleHost.current = null;
	}, [props.open.value]);

	const blocked = props.blockers.length > 0;
	const proved = check === "password"
		? password.value !== ""
		: check === "google"
		? googleCredential.value !== null
		: true;
	const ready = !blocked && typed.value.trim() === DELETION_CONFIRMATION && proved;

	function onGoogle(response: GisCredentialResponse): void {
		if (!response?.credential) return;
		googleCredential.value = response.credential;
		googleState.value = "confirmed";
		error.value = null;
	}

	/**
	 * Draw Google's button into its host once per mount. Google Identity Services is an external DOM
	 * library, so it is started from the host's ref (root CLAUDE.md §3), with the client id and the
	 * hashed nonce the route minted for this browser.
	 */
	async function mountGoogle(host: HTMLDivElement): Promise<void> {
		googleState.value = "loading";
		try {
			const [gis, begun] = await Promise.all([loadGis(), SettingsService.erasureGoogleSignIn()]);
			if (!begun.ok || googleHost.current !== host) {
				if (!begun.ok) googleState.value = "unavailable";
				return;
			}
			gis.initialize({
				client_id: begun.data.clientId,
				nonce: begun.data.nonce,
				context: "use",
				callback: onGoogle,
				auto_select: false,
				itp_support: true,
				ux_mode: "popup",
			});
			gis.renderButton(host, {
				type: "standard",
				theme: dsConfig.peek().mode === "dark" ? "filled_black" : "outline",
				size: "large",
				text: "continue_with",
				shape: "rectangular",
				logo_alignment: "left",
			});
			googleState.value = "ready";
		} catch {
			googleState.value = "unavailable";
		}
	}

	function googleHostRef(host: HTMLDivElement | null): void {
		if (!host || googleHost.current === host) return;
		googleHost.current = host;
		void mountGoogle(host);
	}

	/** What the erasure carries to confirm it is the person, on the path their account allows. */
	async function proof(): Promise<
		{ password?: string; captchaToken?: string; googleCredential?: string }
	> {
		if (check === "password") {
			return { password: password.value, captchaToken: await captcha.take() };
		}
		if (check === "google" && googleCredential.value) {
			return { googleCredential: googleCredential.value };
		}
		return {};
	}

	async function confirm(): Promise<void> {
		if (!ready || busy.value) return;
		busy.value = true;
		error.value = null;
		passwordError.value = null;
		const confirmation = typed.value.trim();
		const confirmedWith = await proof();
		const res = await runWithStepUp(() =>
			SettingsService.scheduleDeletion({
				scope,
				confirmation,
				...(props.kind === "erase_freelancer" ? { explicit: true } : {}),
				...confirmedWith,
			}), stepUp.request);
		busy.value = false;
		if (check === "password") captcha.reset();
		if (!res.ok) {
			if (res.errors?.password) passwordError.value = res.errors.password;
			else error.value = res.message;
			// A Google token is spent once (its nonce is cleared); a retry asks Google again.
			if (check === "google") {
				googleCredential.value = null;
				googleState.value = "ready";
			}
			return;
		}
		props.open.value = false;
		props.onScheduled(res.data.lifecycle, res.data.claimsStale === true);
	}

	function onEnter(event: TargetedKeyboardEvent<HTMLInputElement>): void {
		if (event.key === "Enter") {
			event.preventDefault();
			void confirm();
		}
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
								onKeyDown={onEnter}
							/>
						</div>
					)}
				{!blocked && check === "password"
					? (
						<>
							<FormControl
								label="Your current password"
								hint="We ask for it so nobody else can delete your account from a device you left signed in."
								error={passwordError.value ?? undefined}
								status={passwordError.value ? "invalid" : "default"}
							>
								{({ id, describedBy }) => (
									<Password
										id={id}
										aria-describedby={describedBy}
										value={password}
										toggleMask
										autoComplete="current-password"
										status={passwordError.value ? "invalid" : "default"}
										fluid
										onKeyDown={onEnter}
									/>
								)}
							</FormControl>
							<CaptchaField controller={captcha} action="login" />
						</>
					)
					: null}
				{!blocked && check === "google"
					? (
						<div class="stg-removal__google">
							<p class="stg-removal__google-lede">
								{googleState.value === "confirmed"
									? "Google confirmed it's you. Press the button below to finish."
									: "Confirm it's you by signing in with Google again, with the Google account you use here."}
							</p>
							{googleState.value === "unavailable"
								? <p class="stg-removal__google-note" role="status">{GOOGLE_UNAVAILABLE}</p>
								: googleState.value === "confirmed"
								? null
								: <div class="stg-removal__google-button" ref={googleHostRef} />}
						</div>
					)
					: null}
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
