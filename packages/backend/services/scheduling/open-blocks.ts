import type { PublicCallOffer } from "@projective/types/scheduling";
import { addDaysLocal, localSlot, startOfDayLocal, weekdayLocal } from "./derive.ts";

/**
 * open-blocks — the open time a visitor can ask for on `/:handle/availability` (Decision #343, ruling
 * C7 (a); ROUTING's `/:handle/availability` row; S-33).
 *
 * The public schedule page used to carry only masked "Busy" spans, so its Book this slot, which opens
 * the call request on the picked day, had no block to sit on outside mock data. An open block is a
 * working-hours band of a day in the window, from now on, with the owner's time off and busy time
 * taken out, and long enough for the shortest call they offer. It is derived from exactly what the
 * page already discloses (the bands, the blackout spans and the free/busy spans), so it reveals
 * nothing new; the request door (`request_discovery_call`) still judges the exact time.
 */

// #region Types
/** One weekly band as the schedule stores it: `weekday` 0 = Sunday … 6 = Saturday, minutes of day. */
export interface WeeklyBand {
	weekday: number;
	startMinute: number;
	endMinute: number;
}

/** A half-open span in epoch ms. */
export interface Span {
	start: number;
	end: number;
}

/** Everything one derivation reads. */
export interface OpenBlockInput {
	rules: readonly WeeklyBand[];
	busy: readonly Span[];
	blackouts: readonly Span[];
	/** The window the page was read over. */
	from: number;
	to: number;
	now: number;
	/** The schedule's IANA zone, in which its bands are kept. */
	timezone: string;
	/** The shortest piece worth offering. */
	minMinutes: number;
}
// #endregion

// #region Derivation
const MINUTE = 60_000;
/** An open block starts on a quarter hour, as the slot picker's times do. */
const STEP = 15 * MINUTE;

/** `span` with every span of `cuts` taken out, in order. */
function subtract(span: Span, cuts: readonly Span[]): Span[] {
	let pieces: Span[] = [span];
	for (const cut of cuts) {
		const next: Span[] = [];
		for (const piece of pieces) {
			if (cut.end <= piece.start || cut.start >= piece.end) {
				next.push(piece);
				continue;
			}
			if (cut.start > piece.start) next.push({ start: piece.start, end: cut.start });
			if (cut.end < piece.end) next.push({ start: cut.end, end: piece.end });
		}
		pieces = next;
	}
	return pieces;
}

/**
 * The open blocks over `[from, to)`: each day's bands in the schedule's zone, clipped to the next
 * quarter hour after `now`, less the blackouts and busy spans, keeping pieces of at least
 * `minMinutes`. Sorted by start.
 */
export function openBlocks(input: OpenBlockInput): Span[] {
	const { timezone: tz } = input;
	const floor = Math.ceil(input.now / STEP) * STEP;
	const from = Math.max(input.from, floor);
	if (from >= input.to || input.rules.length === 0) return [];
	const cuts = [...input.blackouts, ...input.busy].sort((a, b) => a.start - b.start);
	const minLength = Math.max(1, input.minMinutes) * MINUTE;

	const out: Span[] = [];
	for (let day = startOfDayLocal(from, tz); day < input.to; day = addDaysLocal(day, 1, tz)) {
		const weekday = weekdayLocal(day, tz);
		for (const band of input.rules) {
			if (band.weekday !== weekday || band.endMinute <= band.startMinute) continue;
			const slot = localSlot(day, band.startMinute, band.endMinute - band.startMinute, tz);
			const span = { start: Math.max(slot.start, from), end: Math.min(slot.end, input.to) };
			if (span.end - span.start < minLength) continue;
			for (const piece of subtract(span, cuts)) {
				if (piece.end - piece.start >= minLength) out.push(piece);
			}
		}
	}
	return out.sort((a, b) => a.start - b.start);
}

/**
 * The shortest call `offer` takes, in minutes, or `null` when it takes none: no block is drawn for
 * a person who accepts no calls.
 */
export function shortestCallMinutes(offer: PublicCallOffer | null | undefined): number | null {
	if (!offer?.acceptsCalls) return null;
	const lengths = [
		offer.courtesyEnabled ? offer.courtesyDurationMinutes : null,
		offer.paidEnabled ? offer.paidDurationMinutes : null,
	].filter((n): n is number => typeof n === "number" && n > 0);
	return lengths.length ? Math.min(...lengths) : null;
}
// #endregion
