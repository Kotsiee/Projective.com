import type { ComponentChildren, JSX } from "preact";
import { useEffect } from "preact/hooks";
import { useSignal } from "@preact/signals";

// #region Stylesheet carrier
import "../styles/verification.css";
import "../styles/settings.css";
// #endregion

import { Alert, Toast, useToast } from "@projective/ui/feedback";
import { Button, FormControl, Select } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import type {
	DevVerificationStep,
	TaxDocuments,
	VerificationStatus,
} from "@projective/types/finance";
import type { EarnedVerificationStamp } from "@projective/types/org";
import { PaymentsService } from "@features/payments/core/PaymentsService.ts";
import { StepUpDialog } from "@features/auth/components/StepUpDialog.tsx";
import { useStepUp } from "@features/auth/hooks/useStepUp.ts";
import { runWithStepUp } from "@features/auth/core/two-step-client.ts";
import { requestDiscoveryRefresh } from "@features/discovery/core/score-live.ts";
import { type MarkTone, StatusMark } from "../components/SettingsParts.tsx";
import { TaxDocumentsSection } from "../components/TaxDocumentsSection.tsx";
import {
	isMockAccount,
	kybCopy,
	kycCopy,
	nextVerificationStep,
	PAYOUT_COUNTRIES,
	payoutCopy,
	type StatusCopy,
	verificationStamps,
} from "../core/verification-model.ts";

/** Props for {@link VerificationConsole}. */
export interface VerificationConsoleProps {
	/** The SSR read; `null` when it could not be made (with `error` saying why). */
	initial: VerificationStatus | null;
	error: string | null;
	/** A notice from a return out of a Stripe-hosted flow, resolved server-side. */
	notice: { tone: "info" | "success" | "warning"; text: string } | null;
	/**
	 * DEVELOPMENT ONLY: offer the mock completions (`POST /api/finance/verify/force`), Decision #691 —
	 * the route's `DevVerificationBackendService.sandboxAvailable()`. Always false in production.
	 */
	sandbox: boolean;
	/** The seller's tax documents (LEGAL LG6); `null` when they could not be read (`taxError` says why). */
	taxDocuments: TaxDocuments | null;
	taxError: string | null;
}

/**
 * How a section's action is weighted (DESIGN_SYSTEM §B.8.1, Decision #157): `accent` is the tier-1
 * amber pill (the payout setup — it starts the account money lands in), `primary` the tier-3 teal
 * fill (the identity check), `utility` the tier-4 neutral outlined button every other action takes.
 */
type ActionWeight = "accent" | "primary" | "utility";

/** How often, and how many times, the page re-asks Stripe after landing back from the identity flow. */
const IDENTITY_POLL_MS = 5_000;
const IDENTITY_POLL_TRIES = 12;

/**
 * VerificationConsole — Settings → Verification & payouts (root CLAUDE.md §8 Decision #126).
 *
 * Three checks and the seller's tax documents, each a group card (Decision #691) with its status and
 * at most one next step:
 *
 * 1. **Identity (Level 2 KYC)** — a freelancer's Stripe Identity check (`#identity-check`, the anchor
 *    the Discovery Score's identity step links to), the half of the earning gate
 *    `org.freelancer_profiles.kyc_status` records. A client never needs it. Started through
 *    `POST /api/finance/verify/kyc`, returning here with `?identity=returned`.
 * 2. **Payouts** (`#payouts`) — the Stripe Connect account withdrawals are transferred to
 *    (`POST /api/finance/connect/onboarding`), the other half (`payout_ready`). Stripe's `return_url`
 *    and `refresh_url` are `/api/finance/connect/return|refresh`, which re-read the account from Stripe
 *    and land back here with `?payouts=<status>`.
 * 3. **Tax documents** (sellers; LEGAL LG6, Decision #527) — {@link TaxDocumentsSection}.
 * 4. **Businesses (Level 3 KYB)** — each client business the person belongs to, verified through its own
 *    Connect onboarding (`POST /api/finance/verify/kyb`), landing back with `?kyb=<status>`.
 *
 * Every start NAVIGATES to Stripe's hosted flow — identity documents and bank details are entered with
 * Stripe, never on this page. Statuses change only on Stripe's word: the webhook, the re-read on
 * return, or **Refresh status**, which pulls every check from Stripe (`GET /api/finance/verify/status
 * ?sync=1`), so a local environment with no webhook still sees its result. After an identity return
 * that Stripe is still processing, the page re-asks for up to a minute. Every action reports its
 * outcome as a toast — a refusal carries the server's own sentence, never a silent no-op — and any
 * change to identity or payouts asks the Discovery Score to re-read (`requestDiscoveryRefresh`), which
 * is what celebrates the step and opens the Phase 2 modal when it completes the phase.
 *
 * In development the sandbox ({@link VerificationConsoleProps.sandbox}) adds a "Complete mock …"
 * action to each personal check, completing it through the same database doors the real flow uses.
 * The first paint comes from the route's SSR read; the island never touches Supabase or Stripe's
 * server API: it calls the thin {@link PaymentsService}.
 */
export default function VerificationConsole(props: VerificationConsoleProps): JSX.Element {
	const status = useSignal(props.initial);
	const notice = useSignal(props.notice);
	const busy = useSignal<string | null>(null);
	const payoutCountry = useSignal("GB");
	const businessCountry = useSignal<Record<string, string>>({});
	/** A payout-account change asks for a recent authenticator code (Decision #729). */
	const stepUp = useStepUp();
	/** Mount our own toast stack only when no other island already put one up (one module store). */
	const ownToasts = useSignal(false);
	const toast = useToast();

	const say = (
		severity: "success" | "info" | "warning" | "danger",
		summary: string,
		detail?: string,
	) => {
		toast.show({
			id: "vrf-outcome",
			severity,
			summary,
			detail,
			life: severity === "danger" ? 8_000 : 4_500,
		});
	};

	/** Take a newer picture; a moved identity or payout gate re-reads the Discovery Score. */
	const adopt = (next: VerificationStatus): boolean => {
		const prev = status.peek();
		status.value = next;
		const moved = !prev || prev.kycStatus !== next.kycStatus ||
			prev.payoutReady !== next.payoutReady ||
			prev.payoutAccount?.status !== next.payoutAccount?.status ||
			prev.businesses.some((b, i) => b.kybStatus !== next.businesses[i]?.kybStatus);
		if (moved) requestDiscoveryRefresh();
		return moved;
	};

	useEffect(() => {
		if (!document.querySelector(".ui-toast")) ownToasts.value = true;

		// Landing back from the identity flow while Stripe is still checking: ask again for a minute.
		const returned = new URL(globalThis.location.href).searchParams.get("identity") === "returned";
		const waiting = () => {
			const kyc = status.peek()?.kycStatus;
			return kyc !== "verified" && kyc !== "rejected";
		};
		if (!returned || !status.peek()?.processorConnected || !waiting()) return;
		let tries = 0;
		let stopped = false;
		const timer = setInterval(async () => {
			tries += 1;
			if (stopped || busy.peek() !== null) return;
			const res = await PaymentsService.verificationStatus({ sync: true });
			if (stopped || !res.ok || !res.data) return;
			adopt(res.data);
			if (!waiting()) {
				stopped = true;
				clearInterval(timer);
				const verified = res.data.kycStatus === "verified";
				notice.value = verified ? { tone: "success", text: "Your identity is verified." } : {
					tone: "warning",
					text: "Stripe couldn't confirm your identity this time. You can try again below.",
				};
				say(
					verified ? "success" : "warning",
					verified ? "Identity verified" : "Identity check needs another try",
				);
			} else if (tries >= IDENTITY_POLL_TRIES) {
				stopped = true;
				clearInterval(timer);
			}
		}, IDENTITY_POLL_MS);
		return () => {
			stopped = true;
			clearInterval(timer);
		};
		// Mount-once: the poll reads signals through `peek`, so nothing here has a render identity.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const go = async (
		key: string,
		failedSummary: string,
		start: () => Promise<
			{ ok: boolean; message?: string; data?: { url: string | null } | { url: string } }
		>,
	) => {
		busy.value = key;
		let res: Awaited<ReturnType<typeof start>>;
		try {
			res = await start();
		} catch {
			res = { ok: false, message: "The request didn't reach Projective. Check your connection." };
		}
		const url = res.ok ? res.data?.url : null;
		if (url) {
			globalThis.location.assign(url);
			return;
		}
		busy.value = null;
		say("danger", failedSummary, res.message ?? "Stripe didn't return a page to continue on.");
	};

	const refresh = async () => {
		busy.value = "refresh";
		const res = await PaymentsService.verificationStatus({ sync: true });
		busy.value = null;
		if (!res.ok || !res.data) {
			say("danger", "Couldn't refresh your status", res.message ?? "Try again in a moment.");
			return;
		}
		const moved = adopt(res.data);
		say(
			moved ? "success" : "info",
			moved ? "Status updated" : "Already up to date",
			moved ? undefined : "Stripe has nothing new for these checks yet.",
		);
	};

	const mock = async (step: DevVerificationStep) => {
		busy.value = `mock:${step}`;
		const res = await PaymentsService.forcePayoutReady(step);
		busy.value = null;
		if (!res.ok || !res.data) {
			say("danger", "The mock step didn't complete", res.message ?? "See the server log.");
			return;
		}
		adopt(res.data);
		notice.value = null;
		say("success", res.message ?? "Done.");
	};

	const s = status.value;
	const locked = !s?.processorConnected;
	const kyc = kycCopy(s?.kycStatus ?? "unverified");
	const payoutBase = payoutCopy(s?.payoutAccount ?? null);
	const mockAccount = isMockAccount(s?.payoutAccount ?? null);
	// Payouts not set up is an action a freelancer owes (amber); for a client it is merely available.
	const payout: StatusCopy = mockAccount
		? {
			...payoutBase,
			detail: "A development stand-in account (sandbox or seed) takes the place of Stripe here.",
			action: null,
		}
		: s?.isFreelancer && payoutBase.tone === "neutral" && payoutBase.action
		? { ...payoutBase, tone: "warning" }
		: payoutBase;
	const step = s ? nextVerificationStep(s) : null;
	const stamps = s ? verificationStamps(s) : { identity: null, payouts: null };
	const anyBusy = busy.value !== null;

	return (
		<section class="vrf" aria-labelledby="vrf-title">
			<header class="vrf__head">
				<h1 id="vrf-title" class="vrf__title">Verification &amp; payouts</h1>
				<p class="vrf__lede">
					Paying on Projective never needs an ID check. Earning does: freelancers verify their
					identity and add a payout account, and a business verifies its registration before its
					vault can operate.
				</p>
			</header>

			{notice.value && (
				<Alert severity={notice.value.tone} description={notice.value.text} class="vrf__banner" />
			)}
			{locked && s && (
				<Alert
					severity="info"
					description={props.sandbox
						? "Stripe isn't connected in this environment. The development sandbox on each check below completes it without Stripe."
						: "Verification runs through our payment processor, which isn't connected in this environment."}
					class="vrf__banner"
				/>
			)}
			{props.error && !s && (
				<Alert severity="danger" description={props.error} class="vrf__banner" />
			)}

			{s && (
				<>
					<CheckCard
						anchor="identity-check"
						title="Identity"
						subtitle="Level 2 · for freelancers"
						copy={s.isFreelancer ? kyc : {
							label: "Not needed",
							tone: "neutral",
							detail:
								"You're paying, not earning — no identity check is needed. It becomes available if you start selling.",
							action: null,
						}}
						stamp={stamps.identity}
						weight={step === "kyc" ? "primary" : "utility"}
						onAction={s.isFreelancer && kyc.action && !locked
							? () =>
								void go(
									"kyc",
									"Couldn't start the identity check",
									() => PaymentsService.startKyc(),
								)
							: null}
						busy={busy.value === "kyc"}
						disabled={anyBusy}
						sandbox={props.sandbox && s.isFreelancer && s.kycStatus !== "verified"
							? {
								label: "Complete mock verification",
								busy: busy.value === "mock:identity",
								onRun: () => void mock("identity"),
							}
							: null}
					/>

					<CheckCard
						anchor="payouts"
						title="Payouts"
						subtitle="Where your earnings are paid"
						copy={payout}
						stamp={stamps.payouts}
						weight={step === "payouts" ? "accent" : "utility"}
						onAction={payout.action && !locked
							? () =>
								void go("payouts", "Couldn't open payout setup", () =>
									runWithStepUp(() =>
										PaymentsService.startPayoutOnboarding({
											scope: "personal",
											country: payoutCountry.value,
											returnTo: "settings",
										}), stepUp.request))
							: null}
						busy={busy.value === "payouts"}
						disabled={anyBusy}
						sandbox={props.sandbox && s.isFreelancer && !s.payoutReady
							? {
								label: "Complete mock payout setup",
								busy: busy.value === "mock:payouts",
								onRun: () => void mock("payouts"),
							}
							: null}
					>
						{!s.payoutAccount?.accountId && payout.action && !locked && (
							<CountryField
								id="vrf-payout-country"
								label="Country your bank is in"
								value={payoutCountry.value}
								onChange={(v) => (payoutCountry.value = v)}
							/>
						)}
					</CheckCard>

					{s.isFreelancer && (
						<TaxDocumentsSection
							initial={props.taxDocuments}
							error={props.taxError}
							hasPayoutAccount={!!s.payoutAccount?.accountId}
						/>
					)}

					{s.businesses.length > 0 && (
						<section class="vrf__group" aria-labelledby="vrf-biz">
							<h2 id="vrf-biz" class="vrf__h">Businesses</h2>
							<p class="vrf__sub">Level 3 · business verification (KYB)</p>
							<ul class="vrf__list">
								{s.businesses.map((b) => {
									const copy = kybCopy(b.kybStatus, b.canManage);
									const country = businessCountry.value[b.id] ?? "GB";
									return (
										<li key={b.id} class="vrf__row">
											<BusinessRow
												name={b.name}
												copy={copy}
												stamp={b.kybStatus === "verified" ? "corporate_verified" : null}
												onAction={copy.action && !locked
													? () =>
														void go(
															`kyb:${b.id}`,
															"Couldn't open business verification",
															() => PaymentsService.startKyb({ businessId: b.id, country }),
														)
													: null}
												busy={busy.value === `kyb:${b.id}`}
												disabled={anyBusy}
											>
												{copy.action && !locked && b.kybStatus === "unverified" && (
													<CountryField
														id={`vrf-kyb-${b.id}`}
														label="Country the business is registered in"
														value={country}
														onChange={(
															v,
														) => (businessCountry.value = { ...businessCountry.value, [b.id]: v })}
													/>
												)}
											</BusinessRow>
										</li>
									);
								})}
							</ul>
						</section>
					)}

					<p class="vrf__foot">
						<Button
							severity="neutral"
							variant="outlined"
							size="sm"
							label="Refresh status"
							icon={<Icon name="refresh" size="sm" />}
							loading={busy.value === "refresh"}
							disabled={anyBusy}
							onClick={() => void refresh()}
						/>
						<span class="vrf__foot-note">Asks Stripe for the latest on every check.</span>
					</p>
				</>
			)}
			{ownToasts.value && <Toast />}
			<StepUpDialog controller={stepUp} action="change where your earnings are paid" />
		</section>
	);
}

/** The status glyph a tone wears (Decision #691): a check for done, a triangle for owed. */
function markGlyph(tone: MarkTone) {
	return tone === "success"
		? "success" as const
		: tone === "warning"
		? "warning" as const
		: undefined;
}

/** The one action, weighted by the matrix tier the page assigned it. */
function ActionButton(
	props: {
		weight: ActionWeight;
		label: string;
		busy: boolean;
		disabled: boolean;
		onClick: () => void;
	},
): JSX.Element {
	const common = {
		label: props.label,
		loading: props.busy,
		disabled: props.disabled,
		onClick: props.onClick,
	};
	if (props.weight === "accent") return <Button severity="accent" rounded {...common} />;
	if (props.weight === "primary") return <Button severity="primary" {...common} />;
	return <Button severity="neutral" variant="outlined" {...common} />;
}

/**
 * One personal check as a group card: its name and status (inline Meta text with a glyph, or its crest
 * once earned), the explanation, at most one step, and — in development — the sandbox's mock
 * completion under a hairline. `anchor` is the fragment a link lands on (`#identity-check`,
 * `#payouts`).
 */
function CheckCard(
	props: {
		anchor: string;
		title: string;
		subtitle?: string;
		copy: StatusCopy;
		stamp: EarnedVerificationStamp | null;
		weight: ActionWeight;
		onAction: (() => void) | null;
		busy: boolean;
		disabled: boolean;
		sandbox: { label: string; busy: boolean; onRun: () => void } | null;
		children?: ComponentChildren;
	},
): JSX.Element {
	const titleId = `vrf-${props.anchor}-title`;
	const label = props.copy.action;
	return (
		<section class="vrf__group" id={props.anchor} aria-labelledby={titleId}>
			<div class="vrf__line">
				<h2 id={titleId} class="vrf__h">{props.title}</h2>
				<StatusMark
					tone={props.copy.tone}
					label={props.copy.label}
					glyph={markGlyph(props.copy.tone)}
					stamp={props.stamp ?? undefined}
				/>
			</div>
			{props.subtitle && <p class="vrf__sub">{props.subtitle}</p>}
			<p class="vrf__detail">{props.copy.detail}</p>
			{props.children}
			{props.onAction && label && (
				<div class="vrf__actions">
					<ActionButton
						weight={props.weight}
						label={label}
						busy={props.busy}
						disabled={props.disabled}
						onClick={props.onAction}
					/>
				</div>
			)}
			{props.sandbox && (
				<div class="vrf__sandbox">
					<span class="vrf__sandbox-label">
						<Icon name="code-brackets" size="xs" aria-hidden="true" />
						Development sandbox · no Stripe
					</span>
					<Button
						severity="neutral"
						variant="outlined"
						size="sm"
						label={props.sandbox.label}
						loading={props.sandbox.busy}
						disabled={props.disabled}
						onClick={props.sandbox.onRun}
					/>
				</div>
			)}
		</section>
	);
}

/** One client business's KYB, a row of the Businesses card (never a card of its own). */
function BusinessRow(
	props: {
		name: string;
		copy: StatusCopy;
		stamp: EarnedVerificationStamp | null;
		onAction: (() => void) | null;
		busy: boolean;
		disabled: boolean;
		children?: ComponentChildren;
	},
): JSX.Element {
	return (
		<div class="vrf__biz">
			<div class="vrf__line">
				<h3 class="vrf__h vrf__h--row">{props.name}</h3>
				<StatusMark
					tone={props.copy.tone}
					label={props.copy.label}
					glyph={markGlyph(props.copy.tone)}
					stamp={props.stamp ?? undefined}
				/>
			</div>
			<p class="vrf__detail">{props.copy.detail}</p>
			{props.children}
			{props.onAction && props.copy.action && (
				<div class="vrf__actions">
					<ActionButton
						weight="utility"
						label={props.copy.action}
						busy={props.busy}
						disabled={props.disabled}
						onClick={props.onAction}
					/>
				</div>
			)}
		</div>
	);
}

/** The ISO country a Stripe account is created for (fixed at creation, so asked explicitly). */
function CountryField(
	props: { id: string; label: string; value: string; onChange: (value: string) => void },
): JSX.Element {
	return (
		<FormControl label={props.label}>
			{({ id }) => (
				<Select
					id={id ?? props.id}
					options={PAYOUT_COUNTRIES.map((c) => ({ label: c.label, value: c.value }))}
					value={props.value}
					onValueChange={(v) => props.onChange(v)}
				/>
			)}
		</FormControl>
	);
}
