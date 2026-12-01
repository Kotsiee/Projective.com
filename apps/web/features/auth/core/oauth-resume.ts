import { readStored, removeStored, SessionKeys, writeStored } from "@web/utils/storage-keys.ts";
import type { UserIntent } from "../types/mod.ts";
import type { JoinStore, StepId, StepMeta } from "./wizardStore.ts";

/**
 * oauth-resume — keeping a reader's place across a mid-flow "Continue with Google" (PRODUCT_SPEC
 * §Onboarding step sequence: authenticating mid-flow returns them to the flow).
 *
 * The press saves the choices that are not identity — the hire/work intent, the purpose and skill tags
 * and the step — to this tab's session storage; the Google return lands on `/join?oauth=google`, whose
 * wizard reads them once and opens on the same step. Nothing about the person is saved: Google
 * supplies the name and email, and the date of birth and the consent are asked for again. A saved
 * place older than {@link RESUME_TTL_MS} is ignored.
 */

// #region Shape
/** What a mid-flow Google press keeps. */
export interface JoinResume {
	intent: UserIntent | "";
	purpose: string[];
	skills: string[];
	/** The step the reader was on. */
	step: StepId;
	/** Epoch ms of the press. */
	savedAt: number;
}

/** How long a saved place stays usable: a Google consent screen takes seconds, not a quarter hour. */
export const RESUME_TTL_MS = 15 * 60 * 1000;

const STEPS: readonly StepId[] = [
	"account",
	"intent",
	"purpose",
	"specialize",
	"identity",
	"credentials",
];
/** The most tags read back per list (the pickers cap at five); each tag at most 40 characters. */
const MAX_TAGS = 5;
const MAX_TAG_LENGTH = 40;
// #endregion

// #region Pure
/** The saved form of a place. */
export function encodeResume(resume: JoinResume): string {
	return JSON.stringify(resume);
}

function tags(raw: unknown): string[] {
	if (!Array.isArray(raw)) return [];
	return raw
		.filter((t): t is string => typeof t === "string" && t.trim() !== "")
		.map((t) => t.slice(0, MAX_TAG_LENGTH))
		.slice(0, MAX_TAGS);
}

/**
 * Read a saved place back: `null` for nothing saved, a shape this code did not write, or a place
 * older than {@link RESUME_TTL_MS} (or dated in the future) at `now`.
 */
export function decodeResume(raw: string | null, now: number): JoinResume | null {
	if (!raw) return null;
	let data: Record<string, unknown>;
	try {
		data = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!data || typeof data !== "object") return null;
	const savedAt = data.savedAt;
	if (typeof savedAt !== "number" || savedAt > now || now - savedAt > RESUME_TTL_MS) return null;
	const step = STEPS.find((s) => s === data.step);
	if (!step) return null;
	const intent = data.intent === "client" || data.intent === "freelancer" ? data.intent : "";
	return { intent, purpose: tags(data.purpose), skills: tags(data.skills), step, savedAt };
}

/**
 * Where a saved step lands in the Google path, which has no account-type step and no credentials
 * step: the same step when the path has it, the first step for the account choice, and the last step
 * (identity, which then carries the date of birth and the consent) for anything later.
 */
export function resumeIndex(steps: readonly StepMeta[], step: StepId): number {
	const at = steps.findIndex((s) => s.id === step);
	if (at >= 0) return at;
	return step === "account" ? 0 : Math.max(0, steps.length - 1);
}
// #endregion

// #region Browser
/** Save the reader's place just before the browser leaves for Google. */
export function saveJoinResume(store: JoinStore, now = Date.now()): void {
	if (store.isEnterprise.peek()) return;
	writeStored(
		"session",
		SessionKeys.JOIN_RESUME,
		encodeResume({
			intent: store.intent.peek(),
			purpose: [...store.purpose.peek()],
			skills: [...store.skills.peek()],
			step: store.current.peek().id,
			savedAt: now,
		}),
	);
}

/**
 * On the Google return, put the saved choices back and open the saved step; the place is read once
 * and removed whatever it held. Returns whether anything was restored.
 */
export function restoreJoinResume(store: JoinStore, now = Date.now()): boolean {
	const resume = decodeResume(readStored("session", SessionKeys.JOIN_RESUME), now);
	removeStored("session", SessionKeys.JOIN_RESUME);
	if (!resume || !store.isOAuth) return false;
	if (resume.intent) store.intent.value = resume.intent;
	store.purpose.value = resume.purpose;
	store.skills.value = resume.intent === "freelancer" ? resume.skills : [];
	store.direction.value = 1;
	store.stepIndex.value = resumeIndex(store.steps.peek(), resume.step);
	return true;
}
// #endregion
