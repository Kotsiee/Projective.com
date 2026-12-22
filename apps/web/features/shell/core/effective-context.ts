import { effect, type ReadonlySignal, signal, untracked, useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { ContextRole, ContextType, UserContext } from "@projective/types/auth";
import {
	type DevDiscoveryScore,
	type DevProfileSetup,
	type DevSeamState,
	type DevVerificationStamp,
	personaCapabilities,
	readDevSeam,
	subscribeDevSeam,
} from "@web/utils/dev-seam.ts";

/**
 * effective-context — the shipping-safe bridge that lets the authenticated shell chrome (the global
 * sidebar + the header account popover) react to the DEV-ONLY **Context Switcher** live, without
 * importing the build-excluded `features/devtools/*` code.
 *
 * The SSR {@link UserContext} paints the correct rail/popover in the first byte; but when a developer
 * flips the simulated persona (`data-dev-persona` + the `pj:devcontext` event) the chrome must re-gate
 * with no reload — the same way the `/projects` lane, the messaging inbox, and the session sidebar
 * already consume the seam (`@web/utils/dev-seam.ts`). This module folds the seam's persona into the
 * base context using the **single-sourced** {@link personaCapabilities} map, so the shell agrees with
 * every other seam consumer (notably: a business is buyer-only).
 *
 * Production-safe: {@link readDevSeam}/{@link subscribeDevSeam} degrade to "no override" (the whole
 * dev seam tree-shakes out), so {@link useEffectiveContext} always resolves to the base context there.
 */

// #region Learned facts
/** The account facts a page can learn after it loaded. */
export type LearnedFacts = Pick<
	UserContext,
	"belongsToTeam" | "belongsToBusiness" | "businessHeadroom"
>;

/**
 * What this page has learned about the account since the server painted it. The facts ride in the
 * session token, so they are as old as the page: a team or business created in place has to reach the
 * chrome from here until the next page brings the new token's (Decision #792). Browser only: nothing
 * writes it during a render.
 */
const learnedFacts = signal<LearnedFacts>({});

/** Tell the chrome an account fact changed on this page. */
export function learnAccountFacts(facts: LearnedFacts): void {
	learnedFacts.value = { ...learnedFacts.peek(), ...facts };
}
// #endregion

/** The live-resolved context + whether a dev override is currently shaping it. */
export interface EffectiveContext {
	/** The context to gate chrome on — the SSR base, or the persona-overridden context in dev. */
	context: UserContext;
	/** `true` while a Context-Switcher override is active (so the popover can prefer it over live data). */
	overridden: boolean;
	/**
	 * The simulated setup position of the viewer's own profile (the account popover's ring, nudge and
	 * pip); `"auto"` — use the real read — whenever no override is active.
	 */
	profileSetup: DevProfileSetup;
	/** The simulated verification stamp of the viewer's own profile; `"auto"` without an override. */
	verificationStamp: DevVerificationStamp;
	/**
	 * The simulated Discovery Score of the acting seller (the popover's score row, Decision #675);
	 * `"auto"` without an override.
	 */
	discoveryScore: DevDiscoveryScore;
}

/**
 * Fold a dev-seam persona override into the base {@link UserContext}. A pass-through when `seam` is
 * `null` (no override / production / SSR). Mirrors the devtools `applyDevContext` deriver but with
 * ONLY shipping-safe imports, so the two stay in lockstep via the shared {@link personaCapabilities}.
 */
export function deriveEffectiveContext(base: UserContext, seam: DevSeamState | null): UserContext {
	if (!seam) return base;
	const contextType: ContextType = seam.persona === "team"
		? "team"
		: seam.persona === "business"
		? "business"
		: "personal";
	const role: ContextRole = seam.role === "admin" || seam.role === "manager"
		? "admin"
		: seam.role === "guest"
		? "guest"
		: "member";
	const { isClient, isFreelancer } = personaCapabilities(seam.persona);
	const restricted = !seam.ageRestriction || seam.ageRestriction === "auto"
		? base.restricted
		: seam.ageRestriction !== "adult";
	const isOperator = !seam.operatorMode || seam.operatorMode === "auto"
		? base.isOperator
		: seam.operatorMode === "on";
	return {
		...base,
		contextType,
		role,
		isClient: isClient || isOperator,
		isFreelancer,
		isOperator,
		restricted,
	};
}

/**
 * A reactive {@link EffectiveContext} for an island: seeded from the SSR `base` (so hydration matches
 * the server byte-for-byte), then re-derived on mount, on every {@link subscribeDevSeam} change and
 * whenever the page learns an account fact ({@link learnAccountFacts}). In production the seam is
 * inert, so only a learned fact ever moves it.
 */
export function useEffectiveContext(base: UserContext): ReadonlySignal<EffectiveContext> {
	const sig = useSignal<EffectiveContext>({
		context: base,
		overridden: false,
		profileSetup: "auto",
		verificationStamp: "auto",
		discoveryScore: "auto",
	});
	useEffect(() => {
		const apply = (seam: DevSeamState | null): void => {
			sig.value = {
				context: deriveEffectiveContext({ ...base, ...learnedFacts.peek() }, seam),
				overridden: seam !== null,
				profileSetup: seam?.profileSetup ?? "auto",
				verificationStamp: seam?.verificationStamp ?? "auto",
				discoveryScore: seam?.discoveryScore ?? "auto",
			};
		};
		const stopFacts = effect(() => {
			learnedFacts.value;
			untracked(() => apply(readDevSeam()));
		});
		const stopSeam = subscribeDevSeam(apply);
		return () => {
			stopFacts();
			stopSeam();
		};
		// `base` is a stable SSR prop; re-subscribing on identity churn is unnecessary.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);
	return sig;
}
