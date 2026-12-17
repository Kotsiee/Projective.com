import { type Signal, useSignal, useSignalEffect } from "@preact/signals";
import type { ComponentChildren, JSX, TargetedKeyboardEvent } from "preact";
import { useEffect, useRef } from "preact/hooks";
import {
	Button,
	DatePicker,
	type DateValue,
	FormControl,
	InputText,
	Password,
	Select,
} from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { MetaLine } from "@projective/ui/display";
import { Tooltip } from "@projective/ui/feedback";
import { GoogleMark } from "@features/shell/components/brand-marks.tsx";
import { ChoiceArt, type ChoiceArtKind } from "./JoinArt.tsx";
import { TagPicker } from "./TagPicker.tsx";
import { googleSignupHref } from "./GoogleContinue.tsx";
import { LegalConsent } from "./LegalConsent.tsx";
import { CaptchaField } from "./CaptchaField.tsx";
import { useCaptcha } from "../hooks/useCaptcha.ts";
import { formatContentDate } from "@projective/types/content/text";
import type { ReacceptDocument } from "@features/legal/core/reaccept.ts";
import { InfoIcon, WarnIcon } from "./icons.tsx";
import type { JoinStore } from "../core/wizardStore.ts";
import {
	browserPreferenceHints,
	buildPayload,
	hasErrors,
	stepOwningError,
	validateStep,
} from "../core/wizardValidation.ts";
import { COUNTRIES as ALL_COUNTRIES } from "@projective/types/finance";
import { chainUnitOf, ENTER_CHAIN_SELECTOR, resolveEnterMove } from "../core/enter-chain.ts";
import {
	AGE_MESSAGES,
	bracketFromDob,
	browserTimeZone,
	ENTERPRISE_OWNER_MINOR_REFUSAL,
	UNDER_MINIMUM_REFUSAL,
} from "@projective/types/auth";
import { lockJoinAge } from "../core/age-lock.ts";
import { sanitizeHandle, suggestHandle } from "../core/validate.ts";
import { COUNTRIES, EMPLOYEE_TIERS, INDUSTRIES } from "../core/options.ts";
import {
	DEPARTMENTS,
	purposeContext,
	PURPOSES,
	skillBoost,
	SKILLS,
} from "../core/onboarding-data.ts";
import { saveJoinResume } from "../core/oauth-resume.ts";
import { AuthService } from "../core/AuthService.ts";
import { safeRedirect, signupDestination, withRedirect } from "../core/redirect.ts";
import { armResendCooldown } from "../core/resend-cooldown.ts";

/**
 * StepForm — the right column of the onboarding experience: the active step's controls (built from
 * `@projective/ui` field components), the step's navigation, and submission. It reads/writes the
 * shared wizard store, so every keystroke is reflected live in the summary on the left. Steps
 * slide/fade on change (keyed remount + `data-dir`), and choice-only steps **auto-advance** the
 * instant a card is pressed — the picked card too, so a reader who stepped Back goes on by pressing
 * their choice again. Individual and Enterprise render different field sets into the same
 * step slots (enterprises follow a client-only path — no "intent" branch, no skills step). A
 * profile-less owner on `/join?complete=owner` gets the owner half of step 1.6 as the only step, and a
 * person on `/join?complete=terms` gets the changed documents and the consent box (Decision #446).
 * Every path's final step carries the consent box, and its submit stays disabled until it is ticked.
 *
 * Layout: two tracks. The body centres the step with the progress strip directly above it (the one
 * progress bar on the page) and, on an optional step, "Skip for now" left-aligned directly below it;
 * it is the only part that may scroll, and only when a step outgrows a short viewport. The footer is
 * pinned and never moves: a circular Back (icon-only, with a tooltip) on the leading edge, Continue on
 * the trailing edge, and "Already have an account? Sign in" under them on every step (Decision #664).
 * An optional step says "Optional" at the end of its field's label row, as meta text.
 *
 * Keyboard: the steps are not a `<form>`, so Enter is given one rule here (`core/enter-chain.ts`) —
 * on a field it moves to the step's next field, on the last field it does what Continue does, and
 * on a choice card it picks the card (which auto-advances) or, once picked, advances; Space on a card
 * presses it, and the arrow keys only move the choice, never the step. A control
 * that claims Enter for itself (a select trigger, an open combobox, a tag draft, an incomplete
 * date) keeps it, because the chain only acts on an event nothing else default-prevented. Focus
 * follows: the first field of a newly-entered step, or the first invalid field when a step refuses.
 */
type Err = Record<string, string | null>;

/** Every assigned country, for the person's own country (the enterprise step keeps its short list). */
const SIGNUP_COUNTRIES = ALL_COUNTRIES.map((c) => ({ value: c.code, label: c.name }));

/** Max interactive tags a person can pick per cluster (purpose / skills). */
const MAX_TAGS = 5;
/** Departments allow more entries than the tag clusters — presets plus custom-typed team names. */
const MAX_DEPARTMENTS = 12;
/** How long the picked card's active state lingers before the auto-advance slide (feels deliberate). */
const AUTO_ADVANCE_MS = 240;

function toISO(d: Date): string {
	const m = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * Focus a freshly-entered step's first field. On a choice step that is the PICKED card when there
 * is one (a reader who stepped Back and presses Enter means "go on", not "pick the first card"),
 * else the first card; elsewhere the first control of the Enter chain.
 */
function focusFirstField(root: HTMLElement): void {
	const first = root.querySelector<HTMLElement>('input[type="radio"]:checked') ??
		root.querySelector<HTMLElement>(`${ENTER_CHAIN_SELECTOR}, input[type="radio"]`);
	first?.focus();
}

// #region Small field wrappers (FormControl + @projective/ui control)
function TextRow(props: {
	label: string;
	value: Signal<string>;
	error?: string | null;
	required?: boolean;
	type?: string;
	autoComplete?: string;
	placeholder?: string;
	readOnly?: boolean;
}): JSX.Element {
	const status = props.error ? "invalid" : "default";
	return (
		<FormControl
			label={props.label}
			error={props.error ?? undefined}
			status={status}
			required={props.required}
		>
			{({ id, describedBy }) => (
				<InputText
					id={id}
					aria-describedby={describedBy}
					value={props.value}
					type={props.type ?? "text"}
					placeholder={props.placeholder}
					autoComplete={props.autoComplete}
					readOnly={props.readOnly}
					status={status}
					variant="filled"
					fluid
				/>
			)}
		</FormControl>
	);
}

function PassRow(props: {
	label: string;
	value: Signal<string>;
	error?: string | null;
	feedback?: boolean;
}): JSX.Element {
	const status = props.error ? "invalid" : "default";
	return (
		<FormControl label={props.label} error={props.error ?? undefined} status={status} required>
			{({ id, describedBy }) => (
				<Password
					id={id}
					aria-describedby={describedBy}
					value={props.value}
					toggleMask
					feedback={props.feedback}
					autoComplete="new-password"
					status={status}
					variant="filled"
					fluid
				/>
			)}
		</FormControl>
	);
}

function PickRow(props: {
	label: string;
	value: Signal<string>;
	options: readonly { value: string; label: string }[];
	error?: string | null;
	placeholder?: string;
}): JSX.Element {
	const status = props.error ? "invalid" : "default";
	return (
		<FormControl label={props.label} error={props.error ?? undefined} status={status} required>
			{({ id, describedBy }) => (
				<Select
					id={id}
					aria-describedby={describedBy}
					value={props.value}
					options={props.options as { value: string; label: string }[]}
					placeholder={props.placeholder ?? "Select…"}
					status={status}
					fluid
				/>
			)}
		</FormControl>
	);
}
// #endregion

/**
 * A large, illustration-led choice card. The SVG is the focal point (no boxed icon); the whole card
 * is the hit target. A press — pointer, Space, or Enter through the chain — selects it and advances,
 * whether or not it was already the selection: a radio fires no `change` for the checked option, so
 * the advance rides `click`, and `change` only keeps the selection in step when the arrow keys move
 * it (the step root tells `onPress` to hold still for those). `neutral` renders the initial
 * un-chosen state where nothing is highlighted.
 */
function ChoiceCard(props: {
	name: string;
	value: string;
	active: boolean;
	neutral?: boolean;
	art: ChoiceArtKind;
	title: string;
	desc: string;
	/** Make this card the selection (idempotent). */
	onSelect: () => void;
	/** The card was pressed: select it and move on. */
	onPress: () => void;
}): JSX.Element {
	return (
		<label
			class={`auth-choice${props.active ? " is-active" : ""}${props.neutral ? " is-neutral" : ""}`}
		>
			<input
				class="auth-choice__native"
				type="radio"
				name={props.name}
				value={props.value}
				checked={props.active}
				onChange={props.onSelect}
				onClick={() => {
					props.onSelect();
					props.onPress();
				}}
			/>
			<span class="auth-choice__art" aria-hidden="true">
				<ChoiceArt kind={props.art} />
			</span>
			<span class="auth-choice__title">{props.title}</span>
			<span class="auth-choice__desc">{props.desc}</span>
		</label>
	);
}

function Row({ children }: { children: ComponentChildren }): JSX.Element {
	return <div class="auth-field-row">{children}</div>;
}

/**
 * The date-of-birth control. It sits in its own row on the individual paths, and beside the corporate
 * phone on an enterprise owner's step 1.6, so the live note ({@link AgeNote}) renders apart from it.
 */
function DobControl(
	{ store, dobDate, label = "Date of birth" }: {
		store: JoinStore;
		dobDate: Signal<DateValue>;
		label?: string;
	},
): JSX.Element {
	const e = store.errors.value as Err;
	return (
		<FormControl
			label={label}
			error={e.dob ?? undefined}
			status={e.dob ? "invalid" : "default"}
			required
		>
			{({ id: fid, describedBy }) => (
				<DatePicker
					id={fid}
					aria-describedby={describedBy}
					value={dobDate}
					selectionMode="single"
					maxDate={new Date()}
					dateFormat="dd M yy"
					showIcon
					status={e.dob ? "invalid" : "default"}
					fluid
					onValueChange={(v) => {
						store.dob.value = v instanceof Date ? toISO(v) : "";
					}}
				/>
			)}
		</FormControl>
	);
}

/**
 * The live age-bracket note under a date of birth. Under 13 is refused on every path. An individual
 * aged 13–17 is told what a limited account means. An enterprise `owner` must be 18 or over, because
 * the owner holds the enterprise's seat (Decision #208), so for them that bracket is a refusal; once
 * Continue puts the same sentence on the field, the note steps aside.
 */
function AgeNote(
	{ store, owner = false }: { store: JoinStore; owner?: boolean },
): JSX.Element | null {
	if (!store.dob.value) return null;
	const bracket = bracketFromDob(store.dob.value, browserTimeZone());
	const refused = bracket === "blocked"
		? AGE_MESSAGES.blocked
		: owner && bracket === "restricted" && !(store.errors.value as Err).dob
		? ENTERPRISE_OWNER_MINOR_REFUSAL
		: null;
	if (refused) {
		return (
			<div class="auth-agenote auth-agenote--blocked" role="alert">
				<span class="auth-agenote__icon">{WarnIcon()}</span>
				<span>{refused}</span>
			</div>
		);
	}
	if (owner || bracket !== "restricted") return null;
	return (
		<div class="auth-agenote auth-agenote--restricted" role="status">
			<span class="auth-agenote__icon">{InfoIcon()}</span>
			<span>{AGE_MESSAGES.restricted}</span>
		</div>
	);
}

/**
 * Date-of-birth control + the live age-bracket note, in a row of their own. Shared between the
 * identity step (OAuth signups, where DoB folds up because there's no credentials step), the
 * credentials step (standard signup) and a profile-less owner's completion step.
 */
function DobField(
	{ store, dobDate, owner = false }: {
		store: JoinStore;
		dobDate: Signal<DateValue>;
		owner?: boolean;
	},
): JSX.Element {
	return (
		<>
			<Row>
				<DobControl store={store} dobDate={dobDate} />
			</Row>
			<AgeNote store={store} owner={owner} />
		</>
	);
}

/** Render the fields for one step slot, branching Individual vs Enterprise. */
function StepFields(
	{ store, dobDate, onChoose }: {
		store: JoinStore;
		dobDate: Signal<DateValue>;
		/** Called when a choice card is pressed, so the wizard can auto-advance. */
		onChoose: () => void;
	},
): JSX.Element {
	const e = store.errors.value as Err;
	const enterprise = store.isEnterprise.value;
	const chosen = store.accountChosen.value;
	const id = store.current.value.id;

	if (id === "account") {
		return (
			<>
				<div class="auth-choices auth-choices--2">
					<ChoiceCard
						name="accountType"
						value="individual"
						active={chosen && !enterprise}
						neutral={!chosen}
						art="individual"
						title="Individual"
						desc="Freelancer or client — one personal account."
						onSelect={() => {
							// Coming back from Enterprise, whose pick pinned "client": step 1.2 opens neutral.
							if (store.accountType.peek() === "enterprise") store.intent.value = "";
							store.accountType.value = "individual";
							store.accountChosen.value = true;
						}}
						onPress={onChoose}
					/>
					<ChoiceCard
						name="accountType"
						value="enterprise"
						active={chosen && enterprise}
						neutral={!chosen}
						art="enterprise"
						title="Enterprise"
						desc="A company workspace that hires talent."
						onSelect={() => {
							store.accountType.value = "enterprise";
							store.accountChosen.value = true;
							// Enterprises are buyers only — pin the client persona, no intent branch.
							store.intent.value = "client";
						}}
						onPress={onChoose}
					/>
				</div>
				<div class="auth-divider">
					<span>or</span>
				</div>
				<Button
					href={googleSignupHref(store.redirectTo)}
					severity="neutral"
					variant="outlined"
					fluid
					icon={<GoogleMark class="auth-google__mark" />}
					label="Sign up with Google"
					data-provider="google"
					class="auth-google auth-google--full"
					onClick={() => saveJoinResume(store)}
				/>
			</>
		);
	}

	if (id === "intent") {
		// Individual-only step (enterprises skip straight past — they're always the client).
		return (
			<>
				<div class="auth-choices auth-choices--2">
					<ChoiceCard
						name="intent"
						value="client"
						active={store.intent.value === "client"}
						neutral={store.intent.value === ""}
						art="client"
						title="I want to hire"
						desc="Post work and bring on brilliant talent."
						onSelect={() => {
							store.intent.value = "client";
						}}
						onPress={onChoose}
					/>
					<ChoiceCard
						name="intent"
						value="freelancer"
						active={store.intent.value === "freelancer"}
						neutral={store.intent.value === ""}
						art="freelancer"
						title="I want to work"
						desc="Offer your services and get hired."
						onSelect={() => {
							store.intent.value = "freelancer";
						}}
						onPress={onChoose}
					/>
				</div>
				{e.intent ? <p class="auth-fielderror">{e.intent}</p> : null}
			</>
		);
	}

	if (id === "purpose") {
		return enterprise
			? (
				// The tight stack: an empty hint row takes no room, so the scale step fits the fixed frame.
				<div class="auth-form__stack">
					<Row>
						<PickRow
							label="Estimated number of employees"
							value={store.employeeTier}
							options={EMPLOYEE_TIERS}
							error={e.employeeTier}
							placeholder="Select a range…"
						/>
					</Row>
					<Row>
						<PickRow
							label="Primary industry / sector"
							value={store.industry}
							options={INDUSTRIES}
							error={e.industry}
							placeholder="Select an industry…"
						/>
					</Row>
					{/* "Other" reveals a required free-text specifier directly beneath the picker. */}
					{store.industry.value === "other"
						? (
							<Row>
								<TextRow
									label="Tell us your industry"
									value={store.industryOther}
									error={e.industryOther}
									placeholder="e.g. Renewable energy"
									required
								/>
							</Row>
						)
						: null}
					<Row>
						<TextRow
							label="Website / corporate domain"
							value={store.website}
							error={e.website}
							type="url"
							autoComplete="url"
							placeholder="acme.com"
						/>
					</Row>
				</div>
			)
			: (
				<Row>
					<FormControl
						label="What are you here to do?"
						labelAside={<MetaLine as="span" size="xs" items={["Optional"]} />}
						hint={`Optional — pick up to ${MAX_TAGS}, or add your own.`}
						collapseHint
					>
						{({ id: fid, describedBy }) => (
							<TagPicker
								id={fid}
								describedBy={describedBy}
								value={store.purpose}
								pool={PURPOSES}
								{...purposeContext(store.intent.value)}
								max={MAX_TAGS}
								placeholder="Add a goal…"
							/>
						)}
					</FormControl>
				</Row>
			);
	}

	if (id === "specialize") {
		return enterprise
			? (
				// The tight stack: four rows and the departments picker fit the frame unscrolled at 1280×800.
				<div class="auth-form__stack">
					<Row>
						<TextRow
							label="Registered address"
							value={store.street}
							error={e.street}
							placeholder="Street address"
							required
						/>
					</Row>
					<div class="auth-form__grid">
						<TextRow label="City" value={store.city} error={e.city} required />
						<TextRow label="Postcode / ZIP" value={store.postcode} error={e.postcode} required />
					</div>
					<Row>
						<PickRow
							label="Country"
							value={store.country}
							options={COUNTRIES}
							error={e.country}
							placeholder="Select a country…"
						/>
					</Row>
					<Row>
						<FormControl
							label="Initial departments"
							hint="Optional — tap a preset or type your own team names."
						>
							{({ id: fid, describedBy }) => (
								<TagPicker
									id={fid}
									describedBy={describedBy}
									value={store.departments}
									pool={DEPARTMENTS}
									max={MAX_DEPARTMENTS}
									compact
									placeholder="Add a department…"
								/>
							)}
						</FormControl>
					</Row>
				</div>
			)
			: (
				<Row>
					<FormControl
						label="Skills & interests"
						labelAside={<MetaLine as="span" size="xs" items={["Optional"]} />}
						hint={`Optional — pick up to ${MAX_TAGS} so the right clients find you.`}
						collapseHint
					>
						{({ id: fid, describedBy }) => (
							<TagPicker
								id={fid}
								describedBy={describedBy}
								value={store.skills}
								pool={SKILLS}
								boost={skillBoost(store.purpose.value)}
								max={MAX_TAGS}
								placeholder="Add a skill…"
							/>
						)}
					</FormControl>
				</Row>
			);
	}

	if (id === "identity") {
		return enterprise
			? (
				<>
					<Row>
						<TextRow
							label="Legal company name"
							value={store.legalName}
							error={e.legalName}
							autoComplete="organization"
							required
						/>
					</Row>
					<Row>
						<TextRow
							label="Trading / brand name"
							value={store.tradingName}
							placeholder="If different from legal name"
						/>
					</Row>
					<div class="auth-form__grid">
						<TextRow
							label="Handle"
							value={store.handle}
							error={e.handle}
							placeholder="yourcompany"
							required
						/>
						<TextRow label="Reg. no. / Tax ID" value={store.crn} placeholder="CRN, EIN, VAT…" />
					</div>
				</>
			)
			: (
				// The tight stack: an OAuth sign-up's 1.5 is its final step, and carries the date of birth and
				// the consent box, so it must fit the fixed frame unscrolled at 390 px.
				<div class="auth-form__stack">
					<div class="auth-form__grid auth-form__grid--pair">
						<TextRow
							label="First name"
							value={store.firstName}
							error={e.firstName}
							autoComplete="given-name"
							required
						/>
						<TextRow
							label="Last name"
							value={store.lastName}
							error={e.lastName}
							autoComplete="family-name"
							required
						/>
					</div>
					<div class="auth-form__grid auth-form__grid--pair">
						<TextRow
							label="Username"
							value={store.username}
							error={e.username}
							placeholder="yourhandle"
							autoComplete="username"
							required
						/>
						<PickRow
							label="Country"
							value={store.country}
							options={SIGNUP_COUNTRIES}
							error={e.country}
							placeholder="Select a country…"
						/>
					</div>
					{store.isOAuth ? <DobField store={store} dobDate={dobDate} /> : null}
				</div>
			);
	}

	// credentials
	if (store.termsCompletion) return <ReacceptSummary docs={store.reaccept} />;

	if (store.ownerCompletion) {
		// A signed-in owner with no profile: the owner half of step 1.6, and nothing else.
		return (
			<>
				<div class="auth-form__grid auth-form__grid--pair">
					<TextRow
						label="First name"
						value={store.firstName}
						error={e.firstName}
						autoComplete="given-name"
						required
					/>
					<TextRow
						label="Last name"
						value={store.lastName}
						error={e.lastName}
						autoComplete="family-name"
						required
					/>
				</div>
				<DobField store={store} dobDate={dobDate} owner />
			</>
		);
	}

	if (enterprise) {
		// Seven fields in a tight stack of paired rows, so the step fits the fixed frame without scrolling
		// at 390 px. The owner is a person (Decision #336, ruling I2): their name and date of birth first.
		return (
			<div class="auth-form__stack">
				<div class="auth-form__grid auth-form__grid--pair">
					<TextRow
						label="Your first name"
						value={store.firstName}
						error={e.ownerFirstName}
						autoComplete="given-name"
						required
					/>
					<TextRow
						label="Your last name"
						value={store.lastName}
						error={e.ownerLastName}
						autoComplete="family-name"
						required
					/>
				</div>
				<div class="auth-form__grid auth-form__grid--pair">
					<DobControl store={store} dobDate={dobDate} label="Your date of birth" />
					<TextRow
						label="Corporate phone"
						value={store.phone}
						error={e.phone}
						type="tel"
						autoComplete="tel"
						required
					/>
				</div>
				<AgeNote store={store} owner />
				<Row>
					<TextRow
						label="Corporate email"
						value={store.corpEmail}
						error={e.corpEmail}
						type="email"
						autoComplete="email"
						required
					/>
				</Row>
				<div class="auth-form__grid auth-form__grid--pair">
					<PassRow label="Admin password" value={store.password} error={e.password} feedback />
					<PassRow label="Confirm password" value={store.confirm} error={e.confirm} />
				</div>
			</div>
		);
	}

	// The tight stack with the passwords paired, as on the enterprise step: the final step carries the
	// consent box and must fit the fixed frame unscrolled at 390 px.
	return (
		<div class="auth-form__stack">
			<Row>
				<TextRow
					label="Email"
					value={store.email}
					error={e.email}
					type="email"
					autoComplete="email"
					placeholder="you@example.com"
					readOnly={store.isOAuth}
				/>
			</Row>
			<DobField store={store} dobDate={dobDate} />
			{store.isOAuth ? null : (
				<div class="auth-form__grid auth-form__grid--pair">
					<PassRow label="Password" value={store.password} error={e.password} feedback />
					<PassRow label="Confirm password" value={store.confirm} error={e.confirm} />
				</div>
			)}
		</div>
	);
}

function ReacceptSummary({ docs }: { docs: readonly ReacceptDocument[] }): JSX.Element {
	return (
		<ul class="auth-reaccept">
			{docs.map((doc) => (
				<li key={doc.slug} class="auth-reaccept__item">
					<a
						class="auth-link auth-reaccept__title"
						href={`/legal/${doc.slug}`}
						target="_blank"
						rel="noopener noreferrer"
					>
						{doc.title}
					</a>
					<p class="auth-reaccept__meta">
						Version {doc.version} · in effect from{" "}
						<time dateTime={doc.effectiveDate}>{formatContentDate(doc.effectiveDate)}</time>
					</p>
					<p class="auth-reaccept__summary">{doc.changeSummary}</p>
				</li>
			))}
		</ul>
	);
}

export function StepForm(
	{ store, captchaSiteKey = null }: { store: JoinStore; captchaSiteKey?: string | null },
): JSX.Element {
	const captcha = useCaptcha();
	const dobDate = useSignal<DateValue>(null);
	/** Guards the auto-advance timer so a rapid double-click can't skip a step. */
	const advancing = useSignal(false);
	/** The last handle we auto-derived from the name — lets us stop once the user customises it. */
	const autoHandle = useSignal("");
	/** The mounted step's root — the Enter chain and the focus rules are scoped to it. */
	const stepRef = useRef<HTMLDivElement>(null);
	/** The step id the focus effect last saw; `null` until the first render has settled. */
	const seenStep = useRef<string | null>(null);
	/**
	 * True from an arrow key on a choice card until its default action has run: the arrows move a
	 * radio group's selection (and some engines dispatch `click` for it), which must not advance.
	 */
	const arrowing = useRef(false);

	// The browser SUGGESTS a person's country (time zone, then language region); it only pre-fills the
	// field, which the person confirms or changes (Decision #337, ruling M5 (b)). `navigator` is a
	// browser API, so this runs once after hydration.
	useEffect(() => {
		if (store.isEnterprise.peek() || store.country.peek()) return;
		const suggested = browserPreferenceHints().country;
		if (suggested && SIGNUP_COUNTRIES.some((c) => c.value === suggested)) {
			store.country.value = suggested;
		}
	}, []);

	// Intelligent handle autofill (individuals): derive the username from First + Last name, and keep
	// it in sync until the user edits the handle directly. `peek()` reads the current handle WITHOUT
	// subscribing, so this only re-runs when the name changes — never clobbering a customised handle.
	useSignalEffect(() => {
		if (store.isEnterprise.value) return;
		const suggestion = suggestHandle(store.firstName.value, store.lastName.value);
		const current = store.username.peek();
		if (current === "" || current === autoHandle.value) {
			if (suggestion !== current) store.username.value = suggestion;
			autoHandle.value = suggestion;
		}
	});

	// Instant sanitisation: whatever lands in the handle fields (typed or autofilled) is coerced to a
	// legal handle on the spot — lowercase, spaces → hyphens, illegal characters stripped. The write
	// only fires when the value actually changes, so the effect converges immediately.
	useSignalEffect(() => {
		const raw = store.username.value;
		const clean = sanitizeHandle(raw);
		if (clean !== raw) store.username.value = clean;
	});
	useSignalEffect(() => {
		const raw = store.handle.value;
		const clean = sanitizeHandle(raw);
		if (clean !== raw) store.handle.value = clean;
	});
	const step = store.current.value;
	const last = store.stepIndex.value === store.stepCount.value - 1;
	const submitting = store.submitting.value;
	const errors = store.errors.value;
	// The anonymous sign-ups `/api/auth/join` verifies itself (Decision #447); OAuth and both
	// completion states are already signed in.
	const botCheck = !store.isOAuth && !store.ownerCompletion && !store.termsCompletion;

	// Focus follows the wizard: a step the reader has just ENTERED gets its first field (the picked
	// card on a choice step, so Enter there advances rather than re-picks), and a step that has just
	// REFUSED gets its first invalid field, wherever the reader was. An effect rather than a call in
	// `goNext`, so it runs after the commit and the `aria-invalid` the controls write is already in
	// the DOM. The initial render is left alone — nobody asked for focus by loading the page.
	useEffect(() => {
		const root = stepRef.current;
		const arrived = seenStep.current !== null && seenStep.current !== step.id;
		seenStep.current = step.id;
		if (!root) return;
		const invalid = root.querySelector<HTMLElement>('[aria-invalid="true"]');
		if (invalid) {
			invalid.focus();
			return;
		}
		if (arrived) focusFirstField(root);
	}, [step.id, errors]);

	function commitStep(index: number, dir: 1 | -1) {
		store.direction.value = dir;
		store.stepIndex.value = index;
	}

	function goNext() {
		store.formError.value = null;
		const errs = validateStep(store, step.id);
		store.errors.value = errs;
		if (errs.dob === AGE_MESSAGES.blocked) return lockForAge();
		if (hasErrors(errs)) return;
		if (!last) commitStep(store.stepIndex.value + 1, 1);
		else void submit();
	}

	function lockForAge() {
		lockJoinAge();
		store.ageLocked.value = true;
	}

	function goPrev() {
		store.formError.value = null;
		store.errors.value = {};
		if (store.stepIndex.value > 0) commitStep(store.stepIndex.value - 1, -1);
	}

	function skip() {
		store.formError.value = null;
		store.errors.value = {};
		if (!last) commitStep(store.stepIndex.value + 1, 1);
	}

	async function submit() {
		store.formError.value = null;
		const steps = store.steps.value;
		for (let i = 0; i < steps.length; i++) {
			const errs = validateStep(store, steps[i].id);
			if (hasErrors(errs)) {
				store.errors.value = errs;
				commitStep(i, i < store.stepIndex.value ? -1 : 1);
				return;
			}
		}
		store.submitting.value = true;
		const captchaToken = botCheck ? await captcha.take() : undefined;
		const result = await AuthService.join({ ...buildPayload(store), captchaToken });
		captcha.reset();
		store.submitting.value = false;
		if (result.errors?.dob === UNDER_MINIMUM_REFUSAL) return lockForAge();
		if (!result.ok) {
			if (result.errors) store.errors.value = { ...store.errors.value, ...result.errors };
			store.formError.value = result.message ??
				"We couldn't complete sign-up. Please review your details and retry.";
			// A field refused on an earlier step (a name, PRD-D24) is shown on that step.
			const owning = result.errors ? stepOwningError(store, result.errors) : -1;
			if (owning >= 0 && owning !== store.stepIndex.value) {
				commitStep(owning, owning < store.stepIndex.value ? -1 : 1);
			}
			return;
		}
		// A new account that began on the front page or the explore landing goes to `/home` (#664 (F));
		// the two completion states return to the page they interrupted.
		const completion = store.ownerCompletion || store.termsCompletion;
		const back = safeRedirect(result.redirectTo, store.redirectTo);
		const dest = completion ? back : signupDestination(back);
		if (store.isOAuth || !result.requiresVerification) {
			globalThis.location.href = dest;
			return;
		}
		const email = store.isEnterprise.value
			? store.corpEmail.value.trim()
			: store.email.value.trim();
		if (result.verificationSent === true) armResendCooldown();
		const failed = result.verificationSent === false ? "&sent=0" : "";
		globalThis.location.href = withRedirect(
			`/verify?email=${encodeURIComponent(email)}${failed}`,
			dest,
		);
	}

	/**
	 * Auto-advance for choice-only steps: after a short, deliberate pause (so the picked card's active
	 * state is *seen*), validate and slide to the next step. Idempotent per press via the guard signal;
	 * an arrow-key move of the selection is not a press.
	 */
	function autoAdvance() {
		if (arrowing.current || advancing.value || store.submitting.value) return;
		advancing.value = true;
		setTimeout(() => {
			advancing.value = false;
			goNext();
		}, AUTO_ADVANCE_MS);
	}

	/** Whether a step change may be started right now (not mid auto-advance, not mid submit). */
	function mayAdvance(): boolean {
		return !advancing.value && !store.submitting.value;
	}

	/**
	 * The Enter chain (`core/enter-chain.ts`), delegated from the step root so every field the step
	 * mounts is covered by one handler. It acts only on an Enter nothing else claimed — a select
	 * trigger is a button and never reaches the `<input>` test; a tag draft and an incomplete date
	 * arrive `defaultPrevented`; an open combobox is choosing, not moving on.
	 *
	 * On a choice card, Enter and Space are both a press: an unpicked card is picked (its `click`
	 * advances), the picked one advances — a browser fires no `click` for Space on a radio that is
	 * already checked, so the handler cannot leave Space to it. The arrows only move the choice.
	 */
	function onStepKeyDown(e: TargetedKeyboardEvent<HTMLDivElement>) {
		const target = e.target;
		const card = target instanceof HTMLInputElement && target.type === "radio" ? target : null;
		if (card && e.key.startsWith("Arrow")) {
			arrowing.current = true;
			setTimeout(() => (arrowing.current = false), 0);
			return;
		}
		const press = e.key === "Enter" || (card !== null && e.key === " ");
		if (!press || e.defaultPrevented || e.isComposing) return;
		if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
		if (card) {
			e.preventDefault();
			if (!card.checked) card.click();
			else if (mayAdvance()) goNext();
			return;
		}
		if (!(target instanceof HTMLInputElement)) return;
		if (target.getAttribute("aria-expanded") === "true") return;

		const root = stepRef.current;
		if (!root) return;
		const fields = [...root.querySelectorAll<HTMLElement>(ENTER_CHAIN_SELECTOR)];
		const move = resolveEnterMove(fields.map(chainUnitOf), chainUnitOf(target));
		if (move.kind === "outside") return;
		e.preventDefault();
		if (move.kind === "next") fields[move.index].focus();
		else if (mayAdvance()) goNext();
	}

	const continueLabel = !last
		? "Continue"
		: store.termsCompletion
		? "Accept and continue"
		: store.ownerCompletion
		? "Finish setting up"
		: store.isEnterprise.value
		? "Create enterprise"
		: "Create account";

	// Choice steps auto-advance on first pick, but ALSO carry a visible "Continue" so a user who
	// stepped Back (their selection stays highlighted) can move forward again without re-picking.
	const choiceStep = step.id === "account" || step.id === "intent";
	// Whether the choice step has a selection yet — gates its Continue button.
	const choiceReady = step.id === "account"
		? store.accountChosen.value
		: step.id === "intent"
		? store.intent.value !== ""
		: true;
	// The way back to sign-in, on every step of a sign-up; the two completion states are signed in.
	const showSignIn = !store.ownerCompletion && !store.termsCompletion;

	return (
		<div class="auth-wizard">
			{/* Body: the progress strip, the step centred under it, and Skip below an optional step. */}
			<div class="auth-wizard__body">
				<div class="auth-wizard__content">
					<div
						class="auth-crumbs"
						role="progressbar"
						aria-label="Sign-up progress"
						aria-valuemin={1}
						aria-valuemax={store.steps.value.length}
						aria-valuenow={store.stepIndex.value + 1}
						aria-valuetext={`Step ${store.stepIndex.value + 1} of ${store.steps.value.length}`}
					>
						{store.steps.value.map((s, i) => (
							<span
								key={s.id}
								class={`auth-crumbs__tick${i === store.stepIndex.value ? " is-active" : ""}${
									i < store.stepIndex.value ? " is-done" : ""
								}`}
							/>
						))}
					</div>

					<div
						class="auth-step"
						data-dir={store.direction.value}
						key={step.id}
						ref={stepRef}
						onKeyDown={onStepKeyDown}
					>
						<StepFields store={store} dobDate={dobDate} onChoose={autoAdvance} />
						{last
							? (
								<LegalConsent
									value={store.acceptTerms}
									error={store.acceptTerms.value ? null : errors.acceptTerms}
								/>
							)
							: null}
					</div>

					{step.optional
						? (
							<Button
								variant="text"
								severity="secondary"
								label="Skip for now"
								class="auth-skip"
								onClick={skip}
							/>
						)
						: null}

					{last && botCheck
						? <CaptchaField controller={captcha} siteKey={captchaSiteKey} action="join" />
						: null}

					{store.formError.value
						? (
							<div class="auth-banner auth-banner--error" role="alert">
								<span class="auth-banner__icon">{WarnIcon()}</span>
								<span>{store.formError.value}</span>
							</div>
						)
						: null}
				</div>
			</div>

			{/* Foot: Back and Continue, then the way to sign in — pinned, never moving between steps. */}
			<div class="auth-wizard__foot">
				<div class="auth-actions auth-actions--between">
					<div class="auth-actions__lead">
						{store.stepIndex.value > 0
							? (
								<Tooltip content="Back" placement="top">
									<Button
										variant="text"
										severity="secondary"
										rounded
										iconOnly
										icon={<Icon name="chevron-left" />}
										aria-label="Back"
										class="auth-back"
										onClick={goPrev}
									/>
								</Tooltip>
							)
							: null}
					</div>
					<div class="auth-actions__trail">
						<Button
							variant="filled"
							severity="primary"
							label={continueLabel}
							loading={submitting}
							disabled={advancing.value || (choiceStep && !choiceReady) ||
								(last && !store.acceptTerms.value)}
							onClick={goNext}
						/>
					</div>
				</div>

				{showSignIn
					? (
						<p class="auth-alt">
							Already have an account?{" "}
							<a class="auth-link" href={withRedirect("/login", store.redirectTo)}>Sign in</a>
						</p>
					)
					: null}
			</div>
		</div>
	);
}
