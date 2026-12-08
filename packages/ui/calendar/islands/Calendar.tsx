/**
 * @projective/ui/calendar — the composed Calendar & Schedule island (DESIGN_SYSTEM.md §C.1). The ONE
 * hydrated entry: it owns the view state (mode · focus date · zoom · search · filters), wires the
 * gesture continuum (Ctrl+wheel zooms in place AND transitions Day↔Week↔Month across thresholds), and
 * lays out the two-panel structure — a narrow left panel (mini-map mini-map + availability summary)
 * and the main viewport (header + Day/Week time grid or Month grid). It is CONTROLLED: the consumer
 * owns the events/availability and reacts to {@link CalendarProps.onSelectRange} /
 * {@link CalendarProps.onOpenEvent}; the engine owns navigation + gestures. Portable + token-only.
 */
import type { JSX } from "preact";
import { useComputed, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "../styles/calendar.css";
import { cx } from "../../core/cx.ts";
import { clampZoom, PX_PER_DAY_DEFAULT } from "../../gantt/core/time-scale.ts";
import { SPRING_SNAPPY } from "../../core/motion.ts";
import type { ZoomToOptions } from "../hooks/useCalendarViewport.ts";
import {
	calendarStateAt,
	calendarZoomFor,
	type CalendarZoomMode,
	DEFAULT_PPH,
	MAX_PPH,
	MIN_PPH,
	MONTH_WEEKS_DEFAULT,
	MONTH_WEEKS_MAX,
	MONTH_WEEKS_MIN,
	onCalendarTick,
	snapPph,
	timelinePxPerDayAt,
	timelineZoomFor,
	wheelZoomFactor,
	ZOOM_STEP,
} from "../core/zoom.ts";
import type {
	CalendarEvent,
	CalendarEventKind,
	CalendarProps,
	CalendarRange,
	CalendarViewMode,
} from "../core/types.ts";
import {
	addZonedDays,
	addZonedMonths,
	fmtDayLabel,
	fmtFullDate,
	fmtMonthYear,
	localTimezone,
	startOfDay,
	weekDays,
} from "../core/time.ts";
import { CALENDAR_KIND_LABEL } from "../core/kinds.ts";
import { spanLoaded, viewSpan } from "../core/coverage.ts";
import { useNowTick } from "../hooks/useNowTick.ts";
import { MiniMonth } from "../components/MiniMonth.tsx";
import { AvailabilityPanel } from "../components/AvailabilityPanel.tsx";
import { CalendarHeader } from "../components/CalendarHeader.tsx";
import { TimeGrid } from "../components/TimeGrid.tsx";
import { DayTimeline } from "../components/DayTimeline.tsx";
import { MonthGrid } from "../components/MonthGrid.tsx";
import { TimelineView } from "../components/TimelineView.tsx";
import { EventPopoverLayer } from "../components/EventPopoverLayer.tsx";
import type { EventPopoverState } from "../components/EventPopoverLayer.tsx";

/**
 * How long the hand must be still — no wheel, no pointer movement, Ctrl / Cmd up — before a zoom
 * counts as released and settles. Longer than a pause between notches or a pinch's re-grip.
 */
const ZOOM_SNAP_DELAY_MS = 400;
/** Pointer jitter (px) that does not count as the hand moving while a release is awaited. */
const POINTER_SLOP_PX = 4;
/**
 * The bounds the interpolating spring and the pinch gesture clamp into.
 *
 * The same pair the threshold continuum reads, handed to the viewport rather than restated inside it:
 * a spring allowed past MAX_PPH would sail through the week→day threshold the continuum is watching
 * for, and the crossing would be decided by whichever of the two noticed first.
 */
const ZOOM_RANGE: readonly [number, number] = [MIN_PPH, MAX_PPH];
/**
 * The layout zones the popover must never sit on top of, as live CSS selectors.
 *
 * They are re-measured on every reposition rather than captured once, so a collapsing rail or a
 * dragged lane stays honoured. The engine names the SHELL's zones rather than its own because a
 * popover anchored to a card near the inline start would otherwise open straight onto the site
 * navigation — which is a higher-level surface than anything this package owns.
 */
const POPOVER_AVOID = [".ui-app-shell__sidebar", ".ui-middle-nav__lane"] as const;

/**
 * The "nothing is expanded" set, shared rather than minted per read.
 *
 * `useComputed` notifies on every new VALUE, and a fresh empty `Set` is a new value every time — which
 * would re-run the placement engine for every day on screen on any unrelated popover change. One
 * frozen instance makes the common case genuinely free.
 */
const EMPTY_CLUSTERS: ReadonlySet<string> = new Set<string>();

function sameEvent(a: CalendarEvent, b: CalendarEvent): boolean {
	if (a === b) return true;
	const keys = Object.keys(a) as (keyof CalendarEvent)[];
	return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

export default function Calendar(props: CalendarProps): JSX.Element {
	const tz = props.timezone ?? props.availability?.timezone ?? localTimezone();
	const hour12 = true;

	const view = useSignal<CalendarViewMode>(props.view ?? "week");
	const focusMs = useSignal<number>(props.focus ?? Date.now());
	const monthMs = useSignal<number>(props.focus ?? Date.now());
	const pph = useSignal<number>(DEFAULT_PPH);
	/** Week rows the Month view shows — its own zoom, between six and ten. */
	const weeks = useSignal<number>(MONTH_WEEKS_DEFAULT);
	/** A one-shot request for the Month view to centre a day rather than frame its month. */
	const monthCenter = useSignal<number | null>(null);
	/** The timeline's scale (px per day), the host's signal when it owns one. */
	const ownTimelineZoom = useSignal<number>(PX_PER_DAY_DEFAULT);
	const timelineZoom = props.timelineZoom ?? ownTimelineZoom;
	/** The calendar view to come back to from the timeline. */
	const lastCalendarView = useRef<"day" | "week" | "month">(
		props.view && props.view !== "timeline" ? props.view : "week",
	);
	const query = useSignal("");
	const filtersOpen = useSignal(false);
	const hiddenKinds = useSignal<Set<CalendarEventKind>>(new Set());
	/**
	 * Which overlap clusters the reader has opened, and the popover the whole engine writes into.
	 *
	 * Both live HERE rather than in a view, because the Week grid and the Day timeline are two
	 * renderings of the same day: a fold the reader opened in one has not closed itself by the time
	 * they switch to the other, and a popover owned by a view would be torn down by the very view
	 * switch a zoom threshold triggers.
	 */
	const popover = useSignal<EventPopoverState | null>(null);
	/**
	 * The event a row in the overlap-list popover is currently under the pointer, published BY the
	 * panel and read by both grids so they can ring the block it stands for.
	 *
	 * It cannot be the grid's own hover: the panel is body-portalled, so travelling into it fires the
	 * grid viewport's `pointerleave` and clears that channel — on the very card the row stands for.
	 */
	const highlight = useSignal<string | null>(null);
	/**
	 * The live DRAFT: a range the reader has begun creating and has not committed, drawn on the grid
	 * as a dashed block they can still drag and resize while its quick-create popover is open.
	 */
	const draft = useSignal<CalendarRange | null>(null);
	/**
	 * Whether a drag gets the draft block and its composer. Only when the host can act on them
	 * (`onQuickCreate` or `onExpandCreate`): a composer with neither is a popover whose Create does
	 * nothing, so such a host is only TOLD about the range through `onSelectRange` — the
	 * availability scheduler, whose drag has already painted the band by the time it would open.
	 */
	const composes = Boolean(props.onQuickCreate || props.onExpandCreate);
	/**
	 * Raised while a pointer is held on the draft BLOCK, so the composer beside it survives the press.
	 *
	 * The block is painted pixels, not an element, so the overlay-containment model reads a press on it
	 * as a click-away and closes the very panel the reader is dragging it for. Written by the grid,
	 * read by the layer — one fact, one writer.
	 */
	const pointerGuard = useSignal(false);

	/**
	 * WHICH OVERLAP CLUSTER IS EXPANDED — derived from the popover rather than held beside it.
	 *
	 * The two used to be separate facts and they disagreed: the `+N` chip expanded a cluster silently
	 * while pressing the merged card opened a list that expanded nothing, so the reader had two ways
	 * to ask the same question and got a different half of the answer from each. Deriving it means
	 * "the cluster is open" and "its list is open" cannot come apart, and it is what makes §1's
	 * collapse rules free rather than three more code paths: a click outside, an Escape and a
	 * committed pick all dismiss the popover, and the cluster refolds with it because there is nothing
	 * else holding it open.
	 *
	 * Kept as a `useComputed` over a `Set` so the props both grids already take are unchanged, and so
	 * a consumer's `onUnfoldChange` still hears about it.
	 */
	const unfolded = useComputed<ReadonlySet<string>>(() => {
		const p = popover.value;
		return p?.kind === "stack" ? new Set([p.clusterId]) : EMPTY_CLUSTERS;
	});
	const lastUnfold = useRef<string>("");
	useSignalEffect(() => {
		const set = unfolded.value;
		const key = Array.from(set).join(",");
		if (key === lastUnfold.current) return;
		lastUnfold.current = key;
		props.onUnfoldChange?.(set);
	});

	/**
	 * Refold a cluster — the "show fewer" control the Day timeline draws on an open cluster.
	 *
	 * Expanding is not routed through here: pressing a merged card or its `+N` chip goes through the
	 * grid's own `openCard`, which opens the list AND expands the cluster in one move. This handles
	 * only the other direction, and it does it by closing the popover, because the popover is what
	 * holds the cluster open.
	 */
	function toggleUnfold(clusterId: string): void {
		if (popover.peek()?.kind === "stack") popover.value = null;
		else if (clusterId) popover.value = null;
	}

	useEffect(() => {
		const open = popover.peek();
		if (!open || open.kind === "create") return;
		const byId = new Map(props.events.map((e) => [e.id, e]));
		if (open.kind === "event") {
			const fresh = byId.get(open.event.id);
			if (!fresh) popover.value = null;
			else if (!sameEvent(fresh, open.event)) popover.value = { ...open, event: fresh };
			return;
		}
		const fresh = open.events
			.map((e) => byId.get(e.id))
			.filter((e): e is CalendarEvent => e !== undefined);
		if (fresh.length !== open.events.length) {
			popover.value = null;
			return;
		}
		if (fresh.some((e, i) => !sameEvent(e, open.events[i]))) {
			popover.value = { ...open, events: fresh };
		}
	}, [props.events]);

	/**
	 * Commit the quick-create, then clear the draft.
	 *
	 * The draft is cleared HERE rather than left to the popover, because the draft belongs to the grid
	 * and the popover belongs to the panel: a committed event arrives through `props.events` on the
	 * next render, and a dashed block still sitting on top of it would be the same event drawn twice,
	 * once as provisional and once as real.
	 */
	function quickCreate(range: CalendarRange, title: string): void {
		draft.value = null;
		props.onQuickCreate?.(range, title);
	}

	/** Hand the composer's contents to the full creation surface, and take the draft off the grid. */
	function expandCreate(range: CalendarRange, title: string): void {
		draft.value = null;
		props.onExpandCreate?.(range, title);
	}

	/*
	 * A DISMISSED popover takes the draft with it (§3: "Escape cancels creation and removes the draft
	 * block from the grid").
	 *
	 * Watched here rather than handled inside the panel's own `close`, because there are three ways a
	 * create popover ends — Escape, an outside pointer, and a committed submit — and the first two are
	 * `useDismiss`'s to fire. One watcher on the fact they all produce is one code path instead of
	 * three that have to agree.
	 */
	useSignalEffect(() => {
		if (popover.value === null && draft.peek() !== null) draft.value = null;
	});

	/*
	 * THE RETURN LEG of `onExpandCreate` — a host minimising its full surface back into the composer.
	 *
	 * The anchor is deliberately EMPTY here. The composer is anchored to the draft BLOCK, and only the
	 * grid knows where that block currently is (it depends on the zoom, the scroll offset and which
	 * day column the range falls in) — so the grid re-anchors it on its next frame, which is also what
	 * keeps the panel attached while the reader drags the block around. Guessing a rect here would put
	 * the panel in the right place exactly once.
	 *
	 * The request is CLEARED as it is consumed: it is a message, not a second copy of the composer's
	 * state, and a host that kept holding it would be typing over the reader on every render.
	 */
	useSignalEffect(() => {
		const req = props.compose?.value;
		if (!req) return;
		props.compose!.value = null;
		draft.value = req.range;
		popover.value = {
			kind: "create",
			range: req.range,
			anchor: { x: 0, y: 0, w: 0, h: 0 },
			title: req.title,
		};
	});

	const { now, mounted } = useNowTick(60_000, props.focus ?? 0);
	/**
	 * The clock, QUANTISED to a day. `now` itself is never read in this render body: doing so made a
	 * minute tick re-render the header, the 42-button mini-map, the availability panel and every day
	 * column — re-running `packDayEvents` and re-rendering every event block — to move one 2px rule.
	 * A computed only notifies its subscribers when its VALUE changes, so this is silent until midnight
	 * while the raw signal travels on to the two leaves that genuinely need a minute: the now-line
	 * ({@link NowIndicator}) and the availability panel's clock.
	 */
	const todayMs = useComputed(() => (mounted.value ? startOfDay(now.value, tz) : null));
	const mainRef = useRef<HTMLDivElement>(null);

	// #region Persistence (optional)
	/**
	 * The engine persists only what it OWNS.
	 *
	 * A host that passes {@link CalendarProps.view} owns the view — it drives it from its own control
	 * and its own store — so restoring one from storage here would be a second owner: the load effect
	 * below restores the reader's last choice, the host-tracking effect further down then immediately
	 * writes the host's value over it, and the reader's preference is silently lost while the write
	 * effect keeps dutifully saving it. Zoom has no such competing owner and is always persisted.
	 */
	const hostOwnsView = props.view !== undefined;
	const hostOwnsZoom = props.zoom !== undefined;
	const hostOwnsTimeline = props.timelineZoom !== undefined;

	useEffect(() => {
		if (!props.storageKey || typeof localStorage === "undefined") return;
		try {
			if (!hostOwnsView) {
				const v = localStorage.getItem(`${props.storageKey}:view`);
				if (v === "day" || v === "week" || v === "month" || v === "timeline") view.value = v;
			}
			if (!hostOwnsZoom) {
				const z = Number(localStorage.getItem(`${props.storageKey}:zoom`));
				if (z > 0) pph.value = Math.max(MIN_PPH, Math.min(MAX_PPH, z));
				const w = Number(localStorage.getItem(`${props.storageKey}:weeks`));
				if (w > 0) weeks.value = Math.max(MONTH_WEEKS_MIN, Math.min(MONTH_WEEKS_MAX, w));
			}
			if (!hostOwnsTimeline) {
				const t = Number(localStorage.getItem(`${props.storageKey}:timeline:zoom`));
				if (t > 0) ownTimelineZoom.value = clampZoom(t);
			}
		} catch { /* storage unavailable */ }
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);
	// A signal effect, not deps read in the render body: reading `pph.value` there subscribed the whole
	// island to the zoom, so every live zoom tick re-rendered it and every grid beneath it.
	useSignalEffect(() => {
		const v = view.value;
		const scale = pph.value;
		const w = weeks.value;
		if (!props.storageKey || typeof localStorage === "undefined") return;
		try {
			if (!hostOwnsView) localStorage.setItem(`${props.storageKey}:view`, v);
			if (!hostOwnsZoom) {
				localStorage.setItem(`${props.storageKey}:zoom`, String(Math.round(scale)));
				localStorage.setItem(`${props.storageKey}:weeks`, String(Math.round(w)));
			}
		} catch { /* no-op */ }
	});

	const timelinePersist = useRef<ReturnType<typeof setTimeout> | null>(null);
	useSignalEffect(() => {
		const ppd = ownTimelineZoom.value;
		if (hostOwnsTimeline || !props.storageKey || typeof localStorage === "undefined") return;
		if (timelinePersist.current !== null) clearTimeout(timelinePersist.current);
		timelinePersist.current = setTimeout(() => {
			try {
				localStorage.setItem(`${props.storageKey}:timeline:zoom`, String(ppd));
			} catch { /* no-op */ }
		}, 200);
	});
	useEffect(() => () => {
		if (timelinePersist.current !== null) clearTimeout(timelinePersist.current);
	}, []);
	// #endregion

	// #region Host-driven view state
	/*
	 * `view` and `focus` were read ONCE, as signal seeds, which made the engine controlled on its data
	 * and uncontrolled on its navigation: a host that moved either prop after mount saw nothing
	 * happen. That is fine while the engine draws its own header, and impossible for a host that has
	 * hoisted the period trail and the view switch into a shell band and now owns them.
	 *
	 * Tracking them costs a consumer passing a constant nothing — the dependency never changes, so
	 * the effect runs once and writes the value the signal was already seeded with.
	 *
	 * They compare with `peek()`: a re-render that arrives before these effects have flushed runs them
	 * at its own start, inside the HOST's signal tracking, so a `.value` read here would subscribe the
	 * host to the engine's own signal that the next line writes — a re-render loop (Decision #702).
	 */
	useEffect(() => {
		if (props.view && props.view !== view.peek()) view.value = props.view;
	}, [props.view]);
	useEffect(() => {
		if (props.focus === undefined || props.focus === focusMs.peek()) return;
		focusMs.value = props.focus;
		monthMs.value = props.focus;
	}, [props.focus]);
	// #endregion

	// #region Ctrl+wheel zoom / mode continuum (preventDefault → no browser page-zoom)
	/**
	 * The live view's interpolator, registered by whichever timed grid is mounted.
	 *
	 * The scale is the ISLAND's state — it is persisted and it drives the view continuum — but only the
	 * mounted viewport knows where the cursor is anchored and can re-solve the offset from it each
	 * frame. So the island holds the number and the viewport holds the journey.
	 */
	const zoomRef = useRef<((target: number, opts?: ZoomToOptions) => () => void) | null>(null);
	const cancelZoom = useRef<(() => void) | null>(null);
	/**
	 * Where a run of wheel NOTCHES is heading while the spring carries the grid there, so a flick
	 * compounds from the last aim rather than from whichever frame the spring has reached.
	 */
	const notchTarget = useRef<number | null>(null);
	/** A Ctrl+wheel gesture has zoomed and has not been released yet. */
	const snapPending = useRef(false);
	const releaseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	/** Read at release, which runs on a timer long after the render that armed it. */
	const snapOn = useRef(true);
	snapOn.current = props.snapZoom !== false;
	useEffect(() => () => {
		cancelZoom.current?.();
		if (releaseTimer.current !== null) clearTimeout(releaseTimer.current);
	}, []);

	/*
	 * RELEASE DETECTION. A wheel has no "up" event, so the release is inferred — conservatively,
	 * because a snap that lands while the reader is still zooming is the calendar fighting the hand.
	 * The gesture counts as released only once Ctrl / Cmd is up (a held key is a mouse user still
	 * zooming) and {@link ZOOM_SNAP_DELAY_MS} pass with no wheel of any kind and no pointer movement
	 * past {@link POINTER_SLOP_PX}; any of those restarts the wait. The settle then anchors on the
	 * pointer where it rests.
	 */
	const pointer = useRef<{ x: number; y: number } | null>(null);
	const armedAt = useRef<{ x: number; y: number } | null>(null);
	const modifierHeld = useRef(false);

	function armRelease(): void {
		if (releaseTimer.current !== null) clearTimeout(releaseTimer.current);
		releaseTimer.current = null;
		armedAt.current = pointer.current;
		if (!snapPending.current || modifierHeld.current) return;
		releaseTimer.current = setTimeout(releaseZoom, ZOOM_SNAP_DELAY_MS);
	}

	useEffect(() => {
		const onWheel = (e: WheelEvent) => {
			pointer.current = { x: e.clientX, y: e.clientY };
			if (snapPending.current) armRelease();
		};
		const onMove = (e: PointerEvent) => {
			const p = { x: e.clientX, y: e.clientY };
			pointer.current = p;
			const from = armedAt.current;
			if (!snapPending.current) return;
			if (!from || Math.hypot(p.x - from.x, p.y - from.y) > POINTER_SLOP_PX) armRelease();
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Control" && e.key !== "Meta") return;
			modifierHeld.current = e.type === "keydown";
			if (snapPending.current) armRelease();
		};
		const onBlur = () => {
			modifierHeld.current = false;
			if (snapPending.current) armRelease();
		};
		// Capture, so a wheel the grid stops still counts as activity.
		globalThis.addEventListener("wheel", onWheel, { capture: true, passive: true });
		globalThis.addEventListener("pointermove", onMove, { passive: true });
		globalThis.addEventListener("keydown", onKey);
		globalThis.addEventListener("keyup", onKey);
		globalThis.addEventListener("blur", onBlur);
		return () => {
			globalThis.removeEventListener("wheel", onWheel, { capture: true });
			globalThis.removeEventListener("pointermove", onMove);
			globalThis.removeEventListener("keydown", onKey);
			globalThis.removeEventListener("keyup", onKey);
			globalThis.removeEventListener("blur", onBlur);
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);
	useEffect(() => {
		const el = mainRef.current;
		if (!el) return;
		const onWheel = (e: WheelEvent) => {
			if (!(e.ctrlKey || e.metaKey)) return;
			e.preventDefault();
			zoom(e.deltaY < 0 ? "in" : "out", null, wheelZoomFactor(e.deltaY, e.deltaMode));
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		return () => el.removeEventListener("wheel", onWheel);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	/**
	 * Cross a view threshold.
	 *
	 * The ONE place the zoom continuum changes the mode, and it routes through the same notification
	 * the header's own switch does. That is not tidiness: the shipped `/calendar` hub renders this
	 * engine with `hideHeader` and owns the Day/Week/Month control in two OTHER hydration roots, so a
	 * threshold crossing that wrote `view.value` directly — which is what it used to do — left the grid
	 * showing Day while the segmented control and the period label still said Week. A view the host
	 * cannot hear about is a view the host cannot draw.
	 */
	function crossTo(next: CalendarViewMode, scale: number): void {
		cancelZoom.current?.();
		cancelZoom.current = null;
		notchTarget.current = null;
		pph.value = scale;
		if (view.peek() === next) return;
		view.value = next;
		props.onViewChange?.(next);
	}

	/**
	 * One step of a Ctrl+wheel gesture — `scale` is the multiplier it asks for (`wheelZoomFactor`),
	 * one {@link ZOOM_STEP} when absent.
	 *
	 * While the gesture is LIVE nothing snaps and nothing is quantised. A pinch's sub-notch delta is
	 * written straight through, so the grid re-solves at it on the same frame and tracks the fingers
	 * 1:1; a whole notch (a mouse wheel) eases there on `SPRING_SNAPPY` instead of jumping, its run
	 * compounding through {@link notchTarget}. The canvas is never CSS-stretched instead — a one-axis
	 * `scaleY` would squash every label and leave unpainted bands on a zoom out. A settle still
	 * travelling from the last release is taken over where it stands. The release is
	 * {@link releaseZoom}'s, and only ever after {@link armRelease} has seen the hand let go.
	 *
	 * Across a view threshold the scale is written outright, because the two sides are different
	 * geometries: a week grid at 168px/hour and a day grid at 26px/hour are not two points on one ramp.
	 */
	function zoom(dir: "in" | "out", dayMs?: number | null, scale?: number): void {
		const v = view.value;
		// The Gantt owns its own scale (and its own Ctrl+wheel, which it stops before it reaches
		// here); the hour continuum has no meaning on a day-per-pixel axis.
		if (v === "timeline") return;
		if (v === "month") {
			const w = weeks.peek();
			if (dir === "in") {
				if (w <= MONTH_WEEKS_MIN + 1e-3) {
					if (dayMs != null) setFocus(dayMs);
					return crossTo("week", MIN_PPH);
				}
				weeks.value = Math.max(MONTH_WEEKS_MIN, Math.ceil(w - 1e-3) - 1);
			} else if (w < MONTH_WEEKS_MAX - 1e-3) {
				weeks.value = Math.min(MONTH_WEEKS_MAX, Math.floor(w + 1e-3) + 1);
			}
			return;
		}
		const f = scale ?? (dir === "in" ? ZOOM_STEP : 1 / ZOOM_STEP);
		if (f === 1) return;
		snapPending.current = true;
		armRelease();
		const run = zoomRef.current;
		const notch = run !== null && Math.abs(Math.log(f)) >= Math.log(ZOOM_STEP) - 1e-9;
		const cur = (notch ? notchTarget.current : null) ?? pph.peek();
		if (dir === "in") {
			if (v === "week" && cur >= MAX_PPH - 1) {
				if (dayMs != null) setFocus(dayMs);
				return crossTo("day", MIN_PPH);
			}
		} else {
			if (v === "day" && cur <= MIN_PPH + 1) return crossTo("week", MAX_PPH);
			if (v === "week" && cur <= MIN_PPH + 1) {
				const anchor = dayMs ?? focusMs.peek();
				setFocus(anchor);
				monthCenter.value = anchor;
				weeks.value = MONTH_WEEKS_MIN;
				return crossTo("month", cur);
			}
		}
		const next = Math.min(MAX_PPH, Math.max(MIN_PPH, cur * f));
		if (notch) {
			notchTarget.current = next;
			cancelZoom.current = run(next, {
				config: SPRING_SNAPPY,
				onSettle: () => {
					notchTarget.current = null;
				},
			});
			return;
		}
		cancelZoom.current?.();
		cancelZoom.current = null;
		notchTarget.current = null;
		pph.value = next;
	}

	/**
	 * The gesture has been let go (see {@link armRelease}): settle on the NEAREST mark
	 * ({@link snapPph}), springing there anchored on the pointer where it now rests. With snapping off
	 * the scale stays exactly where the reader let go. Month needs neither — its wheel already steps
	 * whole weeks, which are its marks.
	 */
	function releaseZoom(): void {
		releaseTimer.current = null;
		snapPending.current = false;
		const v = view.peek();
		if (!snapOn.current || (v !== "week" && v !== "day")) return;
		const cur = notchTarget.current ?? pph.peek();
		const target = snapPph(cur);
		if (Math.abs(target - cur) > 1e-3) zoomTo(target, pointer.current?.y ?? null);
	}

	/**
	 * Move to a position on the calendar axis — the slider's path. Crossing into Month centres the
	 * focused day, the same landing a Ctrl+wheel out of Week makes.
	 */
	function applyCalendarZoom(u: number): void {
		const next = calendarStateAt(u);
		const prev = view.peek();
		if (prev === "timeline") return;
		if (next.view === "month" && prev !== "month") monthCenter.value = focusMs.peek();
		weeks.value = next.weeks;
		const sameTimed = next.view === prev && prev !== "month";
		// A position ON a tick is a destination (a key step, the ruler's release) and always glides; one
		// between ticks is the ruler under a moving hand and is tracked exactly, unless it is a jump.
		const glide = onCalendarTick(u) || Math.abs(Math.log(next.pph / pph.peek())) > 0.2;
		if (sameTimed && zoomRef.current && glide) {
			zoomTo(next.pph);
		} else {
			cancelZoom.current?.();
			cancelZoom.current = null;
			pph.value = next.pph;
		}
		if (prev !== next.view) {
			view.value = next.view;
			props.onViewChange?.(next.view);
		}
	}

	/** Switch between the calendar and the timeline, keeping each axis where the reader left it. */
	function setMode(mode: CalendarZoomMode): void {
		const cur = view.peek();
		if (mode === "timeline") {
			if (cur === "timeline") return;
			view.value = "timeline";
			props.onViewChange?.("timeline");
			return;
		}
		if (cur !== "timeline") return;
		const back = props.zoom ? calendarStateAt(props.zoom.peek()).view : lastCalendarView.current;
		if (back === "month") monthCenter.value = focusMs.peek();
		view.value = back;
		props.onViewChange?.(back);
	}

	useSignalEffect(() => {
		const v = view.value;
		if (v !== "timeline") lastCalendarView.current = v;
	});

	/**
	 * The host value the engine last applied or published.
	 *
	 * Both effects below run deferred, on the next frame, so while the engine animates, its own publish
	 * could land AFTER a fresh write from the host's ruler and overwrite it before it was ever applied:
	 * the drag stopped moving the grid, and a release's settle was lost. A host value that differs from
	 * this one is an unconsumed write, and it wins.
	 */
	const hostSynced = useRef<number | null>(null);

	/** A host's write to its signal — its own slider — moves the engine there. */
	useSignalEffect(() => {
		const host = props.zoom;
		if (!host) return;
		const u = host.value;
		hostSynced.current = u;
		const v = view.peek();
		if (v === "timeline") return;
		const cur = calendarZoomFor({ view: v, pph: pph.peek(), weeks: weeks.peek() });
		if (calendarStateAt(u).view !== v || Math.abs(cur - u) > 1e-5) applyCalendarZoom(u);
	});

	/** The calendar axis position the engine is at, published into a host's signal. */
	useSignalEffect(() => {
		const host = props.zoom;
		const v = view.value;
		if (!host || v === "timeline") return;
		const u = calendarZoomFor({ view: v, pph: pph.value, weeks: weeks.value });
		const was = host.peek();
		if (hostSynced.current !== null && was !== hostSynced.current) return;
		if (calendarStateAt(was).view !== v || Math.abs(was - u) > 1e-5) {
			host.value = u;
			hostSynced.current = u;
		}
	});

	/**
	 * Animate the scale toward `target` — a release's settle, or a ruler jump — through the live view's
	 * own viewport so the cursor anchor is honoured on every frame.
	 *
	 * `zoomRef` is filled by whichever timed view is mounted. When nothing has filled it — the Month
	 * view, or a jump before the grid has laid out — the scale is written directly, which is also
	 * exactly what a reduced-motion reader and a hidden tab get.
	 */
	function zoomTo(target: number, anchorClientY?: number | null): void {
		const run = zoomRef.current;
		cancelZoom.current?.();
		cancelZoom.current = null;
		notchTarget.current = null;
		if (!run) {
			pph.value = target;
			return;
		}
		cancelZoom.current = run(target, { anchorClientY });
	}
	// #endregion

	// #region Navigation
	function setView(v: CalendarViewMode): void {
		view.value = v;
		pph.value = DEFAULT_PPH;
		props.onViewChange?.(v);
	}
	/**
	 * The ONE place the focus moves. Every path — nav step, Today, mini-map pick, the scroll centre
	 * crossing a day — routes through it, so a host reading {@link CalendarProps.onFocusChange} can
	 * never be told about some moves and not others.
	 */
	function setFocus(ms: number): void {
		if (focusMs.value === ms) return;
		focusMs.value = ms;
		monthMs.value = ms;
		props.onFocusChange?.(ms);
	}
	function step(delta: number): void {
		const v = view.value;
		const f = focusMs.value;
		setFocus(
			v === "day"
				? addZonedDays(f, delta, tz)
				// A Gantt step is a week: its axis is continuous, and a month jump would leap past the
				// whole viewport at every zoom but the widest.
				: v === "week" || v === "timeline"
				? addZonedDays(f, delta * 7, tz)
				: addZonedMonths(f, delta, tz),
		);
	}
	function goToday(): void {
		setFocus(Date.now());
	}
	function miniPick(day: number): void {
		setFocus(day);
	}
	function toggleKind(k: CalendarEventKind): void {
		const s = new Set(hiddenKinds.value);
		s.has(k) ? s.delete(k) : s.add(k);
		hiddenKinds.value = s;
	}

	/** Where the header's slider sits: on the timeline axis in the Gantt, the calendar axis otherwise. */
	const zoomPosition = useComputed(() => {
		const v = view.value;
		return v === "timeline"
			? timelineZoomFor(timelineZoom.value)
			: calendarZoomFor({ view: v, pph: pph.value, weeks: weeks.value });
	});

	function setZoomPosition(u: number): void {
		if (view.peek() === "timeline") timelineZoom.value = timelinePxPerDayAt(u);
		else if (props.zoom) props.zoom.value = u;
		else applyCalendarZoom(u);
	}
	// #endregion

	// #region Derived
	const q = query.value.trim().toLowerCase();
	const hidden = hiddenKinds.value;
	const events: CalendarEvent[] = props.events.filter((e) => {
		if (hidden.has(e.kind)) return false;
		if (!q) return true;
		const hay = e.masked
			? `${e.status ?? ""} ${e.kind}`
			: `${e.title} ${e.meta ?? ""} ${e.location ?? ""}`;
		return hay.toLowerCase().includes(q);
	});

	const v = view.value;
	const days = v === "day"
		? [startOfDay(focusMs.value, tz)]
		: v === "week"
		? weekDays(focusMs.value, tz)
		: [];

	const periodLabel = v === "day"
		? fmtFullDate(focusMs.value, tz)
		: v === "week"
		? `${fmtDayLabel(days[0], tz)} – ${fmtDayLabel(days[6], tz)}`
		// Month, and the Gantt (whose axis has no fixed period — the trail names the centred month).
		: fmtMonthYear(focusMs.value, tz);

	const presentKinds = Array.from(new Set(props.events.map((e) => e.kind)));
	const unloaded = !spanLoaded(viewSpan(v, focusMs.value, tz), props.loaded);
	// #endregion

	return (
		<div class={cx("cal", `cal--${v}`, props.class)}>
			{props.hideSidePanel ? null : (
				<aside class="cal__side" aria-label="Calendar navigation">
					<MiniMonth
						monthMs={monthMs.value}
						focusMs={focusMs.value}
						tz={tz}
						view={v}
						todayMs={todayMs.value}
						onPick={miniPick}
						onMonthStep={(d) => (monthMs.value = addZonedMonths(monthMs.value, d, tz))}
					/>
					{props.availability
						? (
							<AvailabilityPanel
								availability={props.availability}
								tz={tz}
								hour12={hour12}
								now={now}
								mounted={mounted}
							/>
						)
						: null}
				</aside>
			)}

			<div class="cal__main" ref={mainRef}>
				{props.hideHeader ? null : (
					<CalendarHeader
						title={props.title}
						periodLabel={periodLabel}
						query={query}
						actions={props.headerActions}
						filtersActive={filtersOpen.value || hidden.size > 0}
						zoom={{
							mode: v === "timeline" ? "timeline" : "calendar",
							position: zoomPosition,
							onPosition: setZoomPosition,
							onMode: setMode,
							snap: props.snapZoom !== false,
						}}
						onPrev={() => step(-1)}
						onNext={() => step(1)}
						onToday={goToday}
						onToggleFilters={presentKinds.length > 1
							? () => (filtersOpen.value = !filtersOpen.value)
							: undefined}
					/>
				)}

				{!props.hideHeader && filtersOpen.value
					? (
						<div class="cal__filters" role="group" aria-label="Filter by type">
							{presentKinds.map((k) => (
								<button
									key={k}
									type="button"
									class={cx(
										"cal__filterchip",
										!hidden.has(k) && "cal__filterchip--on",
										`cal__filterchip--${k}`,
									)}
									onClick={() => toggleKind(k)}
									aria-pressed={hidden.has(k) ? "false" : "true"}
								>
									<span class="cal__filterdot" aria-hidden="true" />
									{CALENDAR_KIND_LABEL[k]}
								</button>
							))}
						</div>
					)
					: null}

				<div class="cal__view">
					{v === "timeline"
						? (
							<TimelineView
								events={events}
								tz={tz}
								hour12={hour12}
								focusMs={focusMs.value}
								todayMs={todayMs.value}
								canCreate={props.canCreate}
								storageKey={props.storageKey ? `${props.storageKey}:timeline` : undefined}
								zoom={timelineZoom}
								renderEventActions={props.renderEventActions}
								onSelectRange={props.onSelectRange}
								onQuickCreate={props.onQuickCreate}
								onExpandCreate={props.onExpandCreate}
								onOpenEvent={props.onOpenEvent}
								onEventDoubleClick={props.onEventDoubleClick}
								onMoveEvent={props.onMoveEvent}
								onFocusChange={setFocus}
								avoid={POPOVER_AVOID}
							/>
						)
						: v === "month"
						? (
							<MonthGrid
								focusMs={focusMs.value}
								tz={tz}
								hour12={hour12}
								events={events}
								availability={props.availability}
								todayMs={todayMs.value}
								weeks={weeks.value}
								canCreate={props.canCreate}
								renderSource={props.renderSource}
								onSelectRange={props.onSelectRange}
								onOpenEvent={props.onOpenEvent}
								onContextTarget={props.onContextTarget}
								onEventDoubleClick={props.onEventDoubleClick}
								onOpenDay={(d) => {
									setFocus(d);
									setView("day");
								}}
								onFocusChange={setFocus}
								onZoom={zoom}
								center={monthCenter}
								popover={popover}
								draft={composes ? draft : undefined}
							/>
						)
						: v === "day"
						? (
							<DayTimeline
								tz={tz}
								hour12={hour12}
								events={events}
								availability={props.availability}
								slotMarks={props.slotMarks}
								pxPerHour={pph}
								now={now}
								mounted={mounted}
								todayMs={todayMs.value}
								focusMs={focusMs.value}
								canCreate={props.canCreate}
								renderSource={props.renderSource}
								onSelectRange={props.onSelectRange}
								onOpenEvent={props.onOpenEvent}
								onContextTarget={props.onContextTarget}
								onEventDoubleClick={props.onEventDoubleClick}
								onFocusDayChange={setFocus}
								unfolded={unfolded.value}
								onUnfold={toggleUnfold}
								directOpen={props.directOpen}
								highlightEventId={props.spotlight?.value ?? highlight.value}
								recede={(props.spotlight?.value ?? highlight.value) === null ? "none" : "focus"}
								popover={popover}
								onZoom={zoom}
								zoomRange={ZOOM_RANGE}
								registerZoom={(run) => {
									zoomRef.current = run;
								}}
							/>
						)
						: (
							<TimeGrid
								onFrame={props.onFrame}
								days={days}
								tz={tz}
								hour12={hour12}
								events={events}
								availability={props.availability}
								slotMarks={props.slotMarks}
								pxPerHour={pph}
								now={now}
								mounted={mounted}
								todayMs={todayMs.value}
								canCreate={props.canCreate}
								renderSource={props.renderSource}
								onSelectRange={props.onSelectRange}
								onOpenEvent={props.onOpenEvent}
								onMoveEvent={props.onMoveEvent}
								onContextTarget={props.onContextTarget}
								onEventDoubleClick={props.onEventDoubleClick}
								onFocusChange={setFocus}
								unfolded={unfolded.value}
								onUnfold={toggleUnfold}
								popover={popover}
								highlight={highlight}
								spotlight={props.spotlight}
								present={props.present}
								directOpen={props.directOpen}
								draft={composes ? draft : undefined}
								pointerGuard={pointerGuard}
								onZoom={zoom}
								zoomRange={ZOOM_RANGE}
								registerZoom={(run) => {
									zoomRef.current = run;
								}}
							/>
						)}
					<div
						class={cx("cal__unloaded", unloaded && "cal__unloaded--shown")}
						role="status"
						aria-live="polite"
					>
						{unloaded ? <p class="cal__unloaded-text">Not loaded</p> : null}
					</div>
				</div>
			</div>

			{
				/*
				 * ONE popover layer for the whole engine, mounted beside the shell rather than inside a view.
				 *
				 * It portals to `document.body` regardless, so where it is written matters only for who owns
				 * it — and the owner has to outlive a view switch, because a zoom threshold can swap Week for
				 * Day underneath an open popover and a layer owned by the view would be torn down mid-read.
				 */
			}
			<EventPopoverLayer
				state={popover}
				tz={tz}
				hour12={hour12}
				renderEventActions={props.renderEventActions}
				onOpenEvent={props.onOpenEvent}
				onQuickCreate={quickCreate}
				onExpandCreate={props.onExpandCreate ? expandCreate : undefined}
				highlight={highlight}
				pointerGuard={pointerGuard}
				avoid={POPOVER_AVOID}
			/>
		</div>
	);
}
