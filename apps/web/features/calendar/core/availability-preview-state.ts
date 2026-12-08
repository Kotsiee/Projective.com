import { computed, signal, useSignalEffect } from "@preact/signals";
import type { CalendarSlotMark } from "@projective/ui/calendar";
import {
	type SlotPreview,
	type SlotPreviewBooker,
	type SlotPreviewInput,
	SlotPreviewSchema,
} from "@projective/types/scheduling";
import { apiFetch } from "@web/utils/api-client.ts";
import { BACKGROUND_HEADER } from "@web/utils/offline.ts";
import { catalogueApiPath } from "@features/catalogue/core/api-scope.ts";
import { working } from "@features/catalogue/core/availability-store.ts";
import { availabilityFocus, availabilityView } from "./availability-page.ts";
import {
	previewAskOf,
	shownPreview,
	slotMarksOf,
	type SlotPreviewState,
} from "./availability-preview.ts";

/**
 * availability-preview-state — "Preview bookable slots" on `/calendar?view=availability` (Decision
 * #702): the toggle, the chosen booker, the answer, and the one effect that keeps the answer current.
 *
 * With the footer band’s toggle on, the open template — UNSAVED, exactly as Save would send it —
 * goes to `POST /api/scheduling/presets/preview`, where the server runs the booking path’s own slot
 * engine over it and writes nothing. The answer is drawn on the grid as slot marks and spoken by the
 * studio as a count and a per-day list, because a mark on a canvas has no name. Edits are debounced;
 * a newer request supersedes an older one in flight. The pure parts are `availability-preview.ts`.
 */

// #region State
/** The `POST` the preview reads — scoped to a team page's team like every presets call. */
export const SLOT_PREVIEW_API = "/api/scheduling/presets/preview";
/** How long an edit settles before the preview is asked again (ms). */
export const SLOT_PREVIEW_DEBOUNCE_MS = 350;

/** Whether the studio is previewing slots. Off on every visit: it is a lens, not a setting. */
export const slotPreviewOn = signal(false);
/** The booker the reader chose; `null` lets the server pick the first it offers. */
export const slotPreviewBooker = signal<SlotPreviewBooker | null>(null);

/** The preview as last answered. Written only by {@link useSlotPreview}. */
export const slotPreviewState = signal<SlotPreviewState>({ status: "idle" });

// #endregion

// #region Transport
/** Ask the server once. Background traffic: offline it fails quietly, and a lost session never redirects. */
export async function fetchSlotPreview(
	input: SlotPreviewInput,
	signal?: AbortSignal,
): Promise<{ ok: true; preview: SlotPreview } | { ok: false; message: string }> {
	try {
		const res = await apiFetch(catalogueApiPath(SLOT_PREVIEW_API), {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json",
				[BACKGROUND_HEADER]: "1",
			},
			body: JSON.stringify(input),
			signal,
		});
		const body = await res.json().catch(() => null);
		if (body?.ok === true) {
			const parsed = SlotPreviewSchema.safeParse(body.data);
			if (parsed.success) return { ok: true, preview: parsed.data };
		}
		return {
			ok: false,
			message: typeof body?.message === "string" && body.message
				? body.message
				: "The preview could not be drawn just now.",
		};
	} catch {
		return { ok: false, message: "The preview could not be drawn just now." };
	}
}
// #endregion

// #region Hook
/** The request the page's state implies, recomputed only when one of its inputs moves. */
const ask = computed(() =>
	previewAskOf(
		slotPreviewOn.value,
		working.value,
		availabilityView.value,
		availabilityFocus.value || Date.now(),
		slotPreviewBooker.value,
	)
);
/** The request as a value, so a scroll inside the same week asks nothing new. */
const askKey = computed(() => JSON.stringify(ask.value));

/** The marks on the grid: the answer on screen, else none. */
export const slotPreviewMarks = computed<readonly CalendarSlotMark[] | null>(() => {
	if (!slotPreviewOn.value) return null;
	const marks = slotMarksOf(shownPreview(slotPreviewState.value));
	return marks.length > 0 ? marks : null;
});

/**
 * Keep {@link slotPreviewState} answering the page's current request. Mounted once, by the studio.
 * Each new request is debounced, aborts the one before it, and a late answer to a superseded request
 * is dropped.
 */
export function useSlotPreview(): void {
	useSignalEffect(() => {
		askKey.value;
		const next = ask.peek();
		if (next.kind === "skip") {
			slotPreviewState.value = next.reason
				? { status: "error", message: next.reason }
				: { status: "idle" };
			return;
		}
		slotPreviewState.value = { status: "loading", last: shownPreview(slotPreviewState.peek()) };
		const abort = new AbortController();
		const timer = setTimeout(() => {
			void fetchSlotPreview(next.input, abort.signal).then((result) => {
				if (abort.signal.aborted) return;
				slotPreviewState.value = result.ok
					? { status: "ready", preview: result.preview }
					: { status: "error", message: result.message };
			});
		}, SLOT_PREVIEW_DEBOUNCE_MS);
		return () => {
			clearTimeout(timer);
			abort.abort();
		};
	});
}
// #endregion
