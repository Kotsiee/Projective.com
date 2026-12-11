import type { JoinStore, StepId } from "./wizardStore.ts";
import { preferenceHints } from "@projective/types/org";
import {
	AGE_MESSAGES,
	bracketFromDob,
	browserTimeZone,
	ENTERPRISE_OWNER_MINOR_REFUSAL,
	LEGAL_ACCEPTANCE_REQUIRED,
} from "@projective/types/auth";
import {
	confirmError,
	emailError,
	passwordError,
	phoneError,
	requiredError,
	usernameError,
	websiteError,
} from "./validate.ts";

/**
 * Per-step validation and payload assembly for the onboarding wizard. Each step validates only the
 * fields it renders (so a partial wizard never reports errors for steps the user hasn't reached),
 * and the same six step slots carry either Individual or Enterprise field sets.
 */
/**
 * Date-of-birth validation shared by every place it can live: the (email) credentials step for a
 * standard signup, the identity step for an OAuth signup (where it folds up because there is no
 * separate credentials step), and an enterprise owner's step 1.6. Under 13 is refused everywhere; an
 * `owner` must also be 18 or over, because the owner holds the enterprise's seat (Decision #208).
 */
function dobError(store: JoinStore, owner = false): string | null {
	if (!store.dob.value) return "Date of birth is required.";
	const bracket = bracketFromDob(store.dob.value, browserTimeZone());
	if (bracket === "blocked") return AGE_MESSAGES.blocked;
	return owner && bracket === "restricted" ? ENTERPRISE_OWNER_MINOR_REFUSAL : null;
}

/**
 * One step's errors, keyed as the payload is. The final step of every path also carries the consent
 * box (Decision #446), mirroring the `acceptTerms` literal the join schemas require.
 */
export function validateStep(store: JoinStore, id: StepId): Record<string, string | null> {
	const errors = fieldErrors(store, id);
	if (store.steps.value.at(-1)?.id !== id) return errors;
	return { ...errors, acceptTerms: store.acceptTerms.value ? null : LEGAL_ACCEPTANCE_REQUIRED };
}

function fieldErrors(store: JoinStore, id: StepId): Record<string, string | null> {
	const enterprise = store.isEnterprise.value;
	switch (id) {
		case "account":
			return {};
		case "intent":
			return { intent: store.intent.value ? null : "Choose how you'll use Projective." };
		case "purpose":
			// Individual: optional. Enterprise: this slot carries the required scale baselines.
			return enterprise
				? {
					employeeTier: store.employeeTier.value ? null : "Select a headcount range.",
					industry: store.industry.value ? null : "Select an industry.",
					// "Other" reveals a required free-text specifier; validate it only when chosen.
					industryOther: store.industry.value === "other"
						? requiredError(store.industryOther.value, "Industry")
						: null,
					website: websiteError(store.website.value),
				}
				: {};
		case "specialize":
			// Individual: skills are optional. Enterprise: registered address is required.
			return enterprise
				? {
					street: requiredError(store.street.value, "Street"),
					city: requiredError(store.city.value, "City"),
					postcode: requiredError(store.postcode.value, "Postcode / ZIP"),
					country: store.country.value ? null : "Select a country.",
				}
				: {};
		case "identity":
			return enterprise
				? {
					legalName: requiredError(store.legalName.value, "Legal company name"),
					handle: usernameError(store.handle.value),
				}
				: {
					firstName: requiredError(store.firstName.value, "First name"),
					lastName: requiredError(store.lastName.value, "Last name"),
					username: usernameError(store.username.value),
					// The person confirms their country; it prices what they create (ruling M5 (b)).
					country: store.country.value ? null : "Select your country.",
					// OAuth signups have no credentials step — DoB is captured here instead.
					...(store.isOAuth ? { dob: dobError(store) } : {}),
				};
		case "credentials":
			if (store.termsCompletion) return {};
			// A profile-less owner gives only the owner half; the keys are the completion body's.
			if (store.ownerCompletion) {
				return {
					firstName: requiredError(store.firstName.value, "First name"),
					lastName: requiredError(store.lastName.value, "Last name"),
					dob: dobError(store, true),
				};
			}
			// The owner is a person (Decision #336, ruling I2). Their keys are the payload's, so a field
			// error the route returns lands on the field that caused it.
			if (enterprise) {
				return {
					ownerFirstName: requiredError(store.firstName.value, "First name"),
					ownerLastName: requiredError(store.lastName.value, "Last name"),
					dob: dobError(store, true),
					corpEmail: emailError(store.corpEmail.value),
					phone: phoneError(store.phone.value),
					password: passwordError(store.password.value),
					confirm: confirmError(store.password.value, store.confirm.value),
				};
			}
			return {
				email: emailError(store.email.value),
				dob: dobError(store),
				password: store.isOAuth ? null : passwordError(store.password.value),
				confirm: store.isOAuth ? null : confirmError(store.password.value, store.confirm.value),
			};
	}
}

/** True if an errors map has any non-null message. */
export function hasErrors(errors: Record<string, string | null>): boolean {
	return Object.values(errors).some(Boolean);
}

/**
 * The index of the first step that renders a field the server refused, or -1. Every step's keys are
 * the payload's, so a refusal the route names (a name the public-copy floor refuses, PRD-D24) is
 * shown under the field that caused it, on its own step.
 */
export function stepOwningError(
	store: JoinStore,
	errors: Readonly<Record<string, string | null | undefined>>,
): number {
	return store.steps.value.findIndex((s) =>
		Object.keys(validateStep(store, s.id)).some((key) => errors[key])
	);
}

/**
 * The browser's hints: a locale, a display currency and a SUGGESTED country, which only pre-fills the
 * country field for the person to confirm (Decision #337, ruling M5 (b)).
 */
export function browserPreferenceHints() {
	return preferenceHints(
		navigator.languages?.length ? navigator.languages : [navigator.language],
		browserTimeZone(),
	);
}

/** The locale and display-currency hints sent with a sign-up: the suggested country is not sent. */
function signupHints() {
	const { country: _suggested, ...hints } = browserPreferenceHints();
	return hints;
}

/** Assemble the API payload from the completed wizard state. */
export function buildPayload(store: JoinStore): Record<string, unknown> {
	if (store.termsCompletion) {
		return { type: "terms", acceptTerms: store.acceptTerms.value, redirectTo: store.redirectTo };
	}
	if (store.ownerCompletion) {
		return {
			type: "owner",
			firstName: store.firstName.value.trim(),
			lastName: store.lastName.value.trim(),
			dob: store.dob.value,
			timeZone: browserTimeZone(),
			...signupHints(),
			acceptTerms: store.acceptTerms.value,
			redirectTo: store.redirectTo,
		};
	}
	if (store.isEnterprise.value) {
		return {
			type: "enterprise",
			// Enterprises are buyers on Projective — the client persona is implicit, never a choice.
			intent: "client",
			legalName: store.legalName.value.trim(),
			tradingName: store.tradingName.value.trim(),
			handle: store.handle.value.trim(),
			registrationNumber: store.crn.value.trim(),
			website: store.website.value.trim(),
			corporateEmail: store.corpEmail.value.trim(),
			phone: store.phone.value.trim(),
			address: {
				street: store.street.value.trim(),
				city: store.city.value.trim(),
				postcode: store.postcode.value.trim(),
				country: store.country.value,
			},
			employeeTier: store.employeeTier.value,
			industry: store.industry.value,
			// Only meaningful for the "other" catch-all; empty otherwise.
			industryOther: store.industry.value === "other" ? store.industryOther.value.trim() : "",
			departments: store.departments.value,
			purpose: store.purpose.value,
			...signupHints(),
			ownerFirstName: store.firstName.value.trim(),
			ownerLastName: store.lastName.value.trim(),
			dob: store.dob.value,
			timeZone: browserTimeZone(),
			password: store.password.value,
			acceptTerms: store.acceptTerms.value,
			redirectTo: store.redirectTo,
		};
	}
	return {
		type: "individual",
		intent: store.intent.value,
		firstName: store.firstName.value.trim(),
		lastName: store.lastName.value.trim(),
		username: store.username.value.trim(),
		email: store.email.value.trim(),
		dob: store.dob.value,
		timeZone: browserTimeZone(),
		password: store.isOAuth ? undefined : store.password.value,
		oauth: store.isOAuth,
		purpose: store.purpose.value,
		skills: store.skills.value,
		...signupHints(),
		country: store.country.value,
		acceptTerms: store.acceptTerms.value,
		redirectTo: store.redirectTo,
	};
}
