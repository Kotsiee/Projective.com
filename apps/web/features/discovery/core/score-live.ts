import { signal } from "@preact/signals";
import type { DiscoveryScore } from "@projective/types/explore";
import {
	isSnapshot,
	type ScoreCelebration,
	scoreCelebration,
	type ScoreSnapshot,
	snapshotOf,
} from "./score-gains.ts";

/**
 * score-live — the Discovery Score's one client-side state (Decision #687): the latest real reading,
 * whether the score's modal is open, and the celebration a rise produced. Every surface that draws
 * the score reads it — the account popover's host (which owns the one modal and the one toast), the
 * strip on `/home`, the owner's utility bar on `/[handle]` — so one save moves all of them at once.
 *
 * Module-level signals are per document on the client. Nothing here runs during server rendering:
 * every writer is an effect or an event handler, so no request ever shares this state.
 *
 * A save that may move the score (an owner's inline editor, a new photo) calls
 * {@link requestDiscoveryRefresh}; the host re-reads `GET /api/user/discovery` and
 * {@link publishScore} compares it with this device's last reading, so a completion made anywhere is
 * celebrated once, where the score is next seen. A first reading only records the baseline.
 */

// #region State
/** Whose score a refresh reads: the person's own, or a team's. */
export type LiveSubject = { type: "freelancer" } | { type: "team"; teamId: string };

/** The latest REAL reading (a Dev Context Switcher simulation never lands here). */
export const liveScore = signal<DiscoveryScore | null>(null);

/** The subject the latest reading was for, so a refresh re-reads the same one. */
export const liveSubject = signal<LiveSubject | null>(null);

/** Whether the Discovery Score modal is open (one modal per document, owned by the host). */
export const discoveryModalOpen = signal(false);

/** The latest rise to celebrate; `seq` makes two identical rises two events. */
export const celebration = signal<{ seq: number; value: ScoreCelebration } | null>(null);

/** Whether a read for the modal is under way, and its refusal sentence if it failed. */
export const liveRead = signal<{ busy: boolean; note: string | null }>({ busy: false, note: null });

/** The document event a save dispatches when it may have moved the score. */
export const DISCOVERY_REFRESH_EVENT = "pj:discovery-refresh";
// #endregion

// #region Baseline
const BASELINE_PREFIX = "pj.discovery.seen:";

function baselineKey(s: Pick<ScoreSnapshot, "subjectType" | "handle">): string {
	return `${BASELINE_PREFIX}${s.subjectType}:${s.handle}`;
}

function readBaseline(key: string): ScoreSnapshot | null {
	try {
		const raw = globalThis.localStorage?.getItem(key);
		if (!raw) return null;
		const parsed: unknown = JSON.parse(raw);
		return isSnapshot(parsed) ? parsed : null;
	} catch {
		return null;
	}
}

function writeBaseline(key: string, snap: ScoreSnapshot): void {
	try {
		globalThis.localStorage?.setItem(key, JSON.stringify(snap));
	} catch {
		// Storage blocked or full: the next reading simply records the baseline again.
	}
}
// #endregion

// #region Writers
let seq = 0;
/** This document's own last reading per key, for when storage is unavailable. */
const session = new Map<string, ScoreSnapshot>();

/**
 * Take a real reading: celebrate any rise over this device's last one, keep it as the new baseline,
 * and make it the live score every surface draws.
 */
export function publishScore(score: DiscoveryScore, subject?: LiveSubject): void {
	const snap = snapshotOf(score);
	const key = baselineKey(snap);
	const prev = readBaseline(key) ?? session.get(key) ?? null;
	session.set(key, snap);
	writeBaseline(key, snap);
	if (subject) liveSubject.value = subject;
	liveScore.value = score;
	if (!prev) return;
	const rise = scoreCelebration(prev, score);
	if (rise) celebration.value = { seq: ++seq, value: rise };
}

/** Read the caller's own score afresh and publish it; `null` when there is none to show. */
export async function fetchOwnScore(subject: LiveSubject): Promise<DiscoveryScore | null> {
	liveRead.value = { busy: true, note: null };
	try {
		const query = subject.type === "team" ? `?team=${encodeURIComponent(subject.teamId)}` : "";
		const res = await fetch(`/api/user/discovery${query}`, {
			credentials: "same-origin",
			headers: { accept: "application/json" },
		});
		const body = await res.json().catch(() => null) as
			| { ok: boolean; score?: DiscoveryScore | null; message?: string }
			| null;
		if (!res.ok || !body?.ok) {
			liveRead.value = {
				busy: false,
				note: body?.message ?? "Your Discovery Score is unavailable right now.",
			};
			return null;
		}
		liveRead.value = { busy: false, note: null };
		if (body.score) publishScore(body.score, subject);
		return body.score ?? null;
	} catch {
		liveRead.value = { busy: false, note: "Your Discovery Score is unavailable right now." };
		return null;
	}
}

/** How many hosts are mounted — the account popover's island mounts one for a seller. */
let hosts = 0;

/** A host registers while mounted; the returned function unregisters it. */
export function registerDiscoveryHost(): () => void {
	hosts += 1;
	return () => {
		hosts = Math.max(0, hosts - 1);
	};
}

/**
 * Open the Discovery Score modal on the current page. With no host mounted (a page whose account
 * island is not a seller's), the control still does something: it goes to the full view on Home.
 */
export function openDiscoveryScore(): void {
	if (hosts > 0) {
		const active = globalThis.document?.activeElement;
		opener = globalThis.HTMLElement && active instanceof HTMLElement ? active : null;
		discoveryModalOpen.value = true;
		return;
	}
	if (globalThis.location && globalThis.location.pathname !== "/home") {
		globalThis.location.assign("/home#discovery-score");
	}
}

/** The control that last opened the modal (the strip, or the popover's row). */
let opener: HTMLElement | null = null;

/**
 * Where focus returns when the modal closes, for the `Dialog`'s `returnFocusRef`: `null` while the
 * opener is still on the page (the dialog's own default returns there), else `fallback`. The
 * account popover's row is gone by the time the modal closes, so its fallback is the popover's
 * own trigger and focus never falls to `<body>`.
 */
export function discoveryReturnTarget(fallback: HTMLElement | null): HTMLElement | null {
	if (opener?.isConnected) return null;
	return fallback?.isConnected ? fallback : null;
}

/** Ask the host to re-read the score — a save that may have moved it calls this. */
export function requestDiscoveryRefresh(): void {
	globalThis.document?.dispatchEvent(new CustomEvent(DISCOVERY_REFRESH_EVENT));
}
// #endregion
