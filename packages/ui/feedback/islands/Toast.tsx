/**
 * Toast — a corner overlay stack of transient notifications, fed by {@link useToast} from anywhere in
 * the tree (no prop drilling; one module-level signal per document, matching the "no true DOM
 * portals" pattern — this renders `position: fixed` at `--z-toast`). Each item auto-dismisses after
 * `life` ms (default 3000, `sticky` disables it) behind a visible countdown bar, pauses while the
 * pointer is over it or focus is in it, and can be swiped horizontally past a threshold to dismiss
 * early. It may carry one link (`action`) to what it is about. The region is
 * `aria-live="polite"`; individual items escalate to `role="alert"`/assertive for `warning`/`danger`.
 * While screen sharing mode is on, every row's text is masked where it is drawn ({@link ToastBody}).
 */
import type { JSX, TargetedFocusEvent, TargetedPointerEvent } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { signal, useSignal } from "@preact/signals";
import "../styles/toast.css";
import { cx } from "../../core/cx.ts";
import { styleVars } from "../../core/style.ts";
import { nextId } from "../../fields/core/ids.ts";
import { ToastBody } from "../components/ToastBody.tsx";
import { closeIcon, severityIcon } from "../core/icons.tsx";
import { resolveToastAnchor } from "../core/toast-position.ts";
import type { ToastPosition } from "../core/toast-position.ts";
import { upsertToast } from "../core/toast-store.ts";
import type { ToastMessage } from "../types/mod.ts";

// #region Shared store
/** Module-scoped signal — the single source of truth every `<Toast/>` instance renders from. */
const toasts = signal<ToastMessage[]>([]);

export interface ToastApi {
	/**
	 * Push a toast; returns its id (auto-generated when `message.id` is omitted). Passing an `id` that
	 * is already showing renews that toast in place (new content, countdown restarted, announced
	 * again) instead of stacking a copy, so a repeated trigger stays one toast.
	 */
	show: (message: Omit<ToastMessage, "id"> & { id?: string }) => string;
	/** Remove a single toast immediately (no exit animation). */
	remove: (id: string) => void;
	/** Remove every toast immediately. */
	clear: () => void;
}

/** Imperative push/clear API for the shared toast stack — call from any event handler or effect. */
export function useToast(): ToastApi {
	return {
		show: (message) => {
			const id = message.id ?? nextId("toast");
			toasts.value = upsertToast(toasts.value, { life: 3000, closable: true, ...message, id });
			return id;
		},
		remove: (id) => {
			toasts.value = toasts.value.filter((t) => t.id !== id);
		},
		clear: () => {
			toasts.value = [];
		},
	};
}
// #endregion

// #region Row
const SWIPE_DISMISS_PX = 80;
/** Fallback delay for the enter flip when `requestAnimationFrame` is not being serviced. */
const ENTER_WATCHDOG_MS = 120;

interface RowProps {
	item: ToastMessage;
}

/** A single toast: owns its own countdown timer, its pause, and its swipe-to-dismiss gesture. */
function ToastRow({ item }: RowProps): JSX.Element {
	const closing = useSignal(false);
	const mounted = useSignal(false);
	const paused = useSignal(false);
	const dragX = useSignal(0);
	const rowRef = useRef<HTMLDivElement>(null);
	const remainingMs = useRef(item.sticky ? 0 : item.life ?? 3000);
	const startedAt = useRef(0);
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	/** What is holding the countdown: the pointer over the toast, focus inside it. */
	const holds = useRef(new Set<"hover" | "focus">());
	const dragging = useRef(false);
	const dragStartX = useRef(0);
	/** Times this row's message was renewed in place — keys the body and the countdown bar. */
	const renewals = useSignal(0);
	/** The message this row last armed for; a different object means it was renewed. */
	const shown = useRef(item);

	const requestClose = () => {
		closing.value = true;
	};

	const clearTimer = () => {
		if (timer.current !== undefined) {
			clearTimeout(timer.current);
			timer.current = undefined;
		}
	};

	const arm = () => {
		if (item.sticky || remainingMs.current <= 0) return;
		startedAt.current = Date.now();
		timer.current = setTimeout(requestClose, remainingMs.current);
	};

	useEffect(() => {
		arm();
		// The enter class is statically `opacity: 0`, so a toast is invisible until this flips. rAF is
		// never serviced in a hidden or throttled tab, which left an announced toast unpainted while its
		// dismissal timer ran out — visible only to a screen reader, and gone before the tab came back.
		// The timer fallback force-shows it; whichever lands first wins.
		const show = () => (mounted.value = true);
		const raf = requestAnimationFrame(show);
		const watchdog = setTimeout(show, ENTER_WATCHDOG_MS);
		return () => {
			clearTimer();
			cancelAnimationFrame(raf);
			clearTimeout(watchdog);
		};
	}, []);

	// The same id pushed again arrives as a NEW item in this same row (`upsertToast`): restart its life,
	// call back a close already under way, and re-key the body so assistive technology hears it again.
	// A row under the pointer stays paused; leaving it arms the fresh life.
	useEffect(() => {
		if (shown.current === item) return;
		shown.current = item;
		clearTimer();
		closing.value = false;
		remainingMs.current = item.sticky ? 0 : item.life ?? 3000;
		renewals.value += 1;
		if (!paused.value) arm();
	}, [item]);

	useEffect(() => {
		if (!closing.value) return;
		const el = rowRef.current;
		const durationMs = el ? parseFloat(getComputedStyle(el).transitionDuration) * 1000 || 0 : 0;
		const t = setTimeout(() => {
			toasts.value = toasts.value.filter((t2) => t2.id !== item.id);
		}, durationMs);
		return () => clearTimeout(t);
	}, [closing.value]);

	// Hover and focus each hold the countdown, and it runs on only once both have gone.
	const hold = (by: "hover" | "focus") => {
		holds.current.add(by);
		if (item.sticky || closing.value || paused.value) return;
		paused.value = true;
		clearTimer();
		remainingMs.current = Math.max(0, remainingMs.current - (Date.now() - startedAt.current));
	};
	const release = (by: "hover" | "focus") => {
		holds.current.delete(by);
		if (item.sticky || closing.value || !paused.value || holds.current.size > 0) return;
		paused.value = false;
		arm();
	};
	const onFocusOut = (e: TargetedFocusEvent<HTMLDivElement>) => {
		if (!e.currentTarget.contains(e.relatedTarget as Node | null)) release("focus");
	};

	const onPointerDown = (e: TargetedPointerEvent<HTMLDivElement>) => {
		// A press on the link or the close button is theirs: capturing it would retarget the click.
		if (e.target instanceof Element && e.target.closest("a, button")) return;
		dragging.current = true;
		dragStartX.current = e.clientX;
		e.currentTarget.setPointerCapture(e.pointerId);
	};
	const onPointerMove = (e: TargetedPointerEvent<HTMLDivElement>) => {
		if (!dragging.current) return;
		dragX.value = e.clientX - dragStartX.current;
	};
	const endDrag = (e: TargetedPointerEvent<HTMLDivElement>) => {
		if (!dragging.current) return;
		dragging.current = false;
		if (e.currentTarget.hasPointerCapture(e.pointerId)) {
			e.currentTarget.releasePointerCapture(e.pointerId);
		}
		if (Math.abs(dragX.value) > SWIPE_DISMISS_PX) {
			requestClose();
		} else {
			dragX.value = 0;
		}
	};

	const severity = item.severity ?? "info";
	const assertive = severity === "warning" || severity === "danger";
	const icon = item.icon === null ? null : item.icon ?? severityIcon(severity);
	const dragOpacity = 1 - Math.min(1, Math.abs(dragX.value) / (SWIPE_DISMISS_PX * 2));

	return (
		<div
			ref={rowRef}
			class={cx(
				"ui-toast__item",
				`ui-toast__item--${severity}`,
				!mounted.value && "ui-toast__item--enter",
				closing.value && "ui-toast__item--exit",
				dragging.current && "ui-toast__item--dragging",
			)}
			style={styleVars({
				"--toast-drag": `${dragX.value}px`,
				"--toast-opacity": closing.value ? 0 : dragOpacity,
				"--toast-life": `${item.sticky ? 0 : item.life ?? 3000}ms`,
			})}
			role={assertive ? "alert" : "status"}
			onPointerEnter={() => hold("hover")}
			onPointerLeave={() => release("hover")}
			onFocusIn={() => hold("focus")}
			onFocusOut={onFocusOut}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={endDrag}
			onPointerCancel={endDrag}
		>
			{icon && <span class="ui-toast__icon" aria-hidden="true">{icon}</span>}
			<ToastBody
				key={`body-${renewals.value}`}
				summary={item.summary}
				detail={item.detail}
				action={item.action}
			/>
			{item.closable !== false && (
				<button
					type="button"
					class="ui-toast__close"
					aria-label="Dismiss notification"
					onClick={requestClose}
				>
					{closeIcon()}
				</button>
			)}
			{!item.sticky && (item.life ?? 3000) > 0 && (
				<span
					key={`progress-${renewals.value}`}
					class={cx("ui-toast__progress", paused.value && "ui-toast__progress--paused")}
					aria-hidden="true"
				/>
			)}
		</div>
	);
}
// #endregion

export interface ToastProps {
	/**
	 * Where this stack anchors — one of the nine points, in either spelling (default `top-right`).
	 *
	 * Every anchor is resolved with logical insets, so the horizontal half of a position follows the
	 * READING direction: `bottom-right` and its synonym `bottom-end` both render bottom-left under
	 * `dir="rtl"`. Pass the logical spelling when that is what you mean; the physical one is kept so
	 * existing call sites keep working, and the two resolve to the same anchor.
	 */
	position?: ToastPosition;
	id?: string;
	class?: string;
}

/** Renders the shared toast stack anchored at `position`. Mount once per corner you use. */
export function Toast(props: ToastProps): JSX.Element {
	const { position, id, class: className } = props;
	// Normalised here rather than interpolated raw: an unknown value must not become a class with no
	// rule, which would leave a `position: fixed` stack at its static position — see the resolver.
	const anchor = resolveToastAnchor(position);

	return (
		// The stack is a landmark, NOT a live region. Each row already carries its own `role="alert"` or
		// `role="status"` — nesting a polite region around them made every toast announce twice, and
		// forced an assertive danger toast down to the container's politeness.
		<div
			id={id}
			class={cx("ui-toast", `ui-toast--${anchor}`, className)}
			role="region"
			aria-label="Notifications"
		>
			{toasts.value.map((item) => <ToastRow key={item.id} item={item} />)}
		</div>
	);
}
