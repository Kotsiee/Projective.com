import { motionReduced } from "@ui/display/core/scroll-spy.ts";
import { SessionKeys } from "@web/utils/storage-keys.ts";

/**
 * target-flash — where a Discovery Score step lands (Decision #690). Following a step's link (a row,
 * a part, the strip's next step) arms a flash for the element its hash names; the page it lands on
 * — this one or the next — scrolls that element into view, plays the 1.4s Brand Teal flash
 * (`.discovery-flash`, `@keyframes target-flash` in `discovery-score.css`) and focuses its first
 * field, so the reader sees exactly where the points are earned.
 *
 * The arm is kept in `sessionStorage` (`SessionKeys.DISCOVERY_TARGET_FLASH`) because a step usually
 * crosses a page load, and taken ONCE: a reload or Back flashes nothing. A link without a hash
 * (`/catalogue?create=service`) has no element to flash and arms nothing. Under reduced motion the
 * scroll jumps and the flash is not drawn (its duration token is `0ms`), but the field still takes
 * focus.
 */

// #region Arm
/** How long an armed flash stays good: a page load, not a later visit. */
const FRESH_MS = 8000;

/** Long enough for an overlay's exit (and its focus restore) to have finished. */
const SETTLE_MS = 450;

/** The flash's own length, past which the class is removed whatever the motion setting. */
const FLASH_MS = 1600;

/** The class that plays the flash. */
export const TARGET_FLASH_CLASS = "discovery-flash";

/** A pending flash: which page, which element, and when it was armed. */
interface ArmedFlash {
	path: string;
	id: string;
	at: number;
}

/** The page path and element id a step's link names, or `null` when it names no element. */
export function flashTargetOf(
	href: string,
	base = globalThis.location?.href ?? "http://localhost/",
): { path: string; id: string } | null {
	try {
		const url = new URL(href, base);
		const id = decodeURIComponent(url.hash.replace(/^#/, ""));
		return id ? { path: url.pathname, id } : null;
	} catch {
		return null;
	}
}

/**
 * Arm the flash for a step's link, as it is followed. A link to this same page is taken at once,
 * after the browser's own fragment navigation (a hash that is already in the address fires no
 * `hashchange`, so nothing else would).
 */
export function armTargetFlash(href: string): void {
	const target = flashTargetOf(href);
	if (!target) return;
	try {
		globalThis.sessionStorage?.setItem(
			SessionKeys.DISCOVERY_TARGET_FLASH,
			JSON.stringify({ ...target, at: Date.now() } satisfies ArmedFlash),
		);
	} catch {
		return;
	}
	if (target.path === globalThis.location?.pathname) setTimeout(takeTargetFlash, 0);
}

function readArmed(): ArmedFlash | null {
	try {
		const raw = globalThis.sessionStorage?.getItem(SessionKeys.DISCOVERY_TARGET_FLASH);
		if (!raw) return null;
		const v = JSON.parse(raw) as Partial<ArmedFlash>;
		return typeof v.path === "string" && typeof v.id === "string" && typeof v.at === "number"
			? { path: v.path, id: v.id, at: v.at }
			: null;
	} catch {
		return null;
	}
}
// #endregion

// #region Take
/**
 * Take this page's armed flash, if any: once the page has loaded (late sheets can no longer move
 * the element) and the element exists — an editor the hash opens may render it a frame or two
 * later — flash it. Called by the Discovery Score host on every signed-in page.
 */
export function takeTargetFlash(): void {
	const armed = readArmed();
	if (!armed) return;
	if (Date.now() - armed.at > FRESH_MS) {
		globalThis.sessionStorage?.removeItem(SessionKeys.DISCOVERY_TARGET_FLASH);
		return;
	}
	if (armed.path !== globalThis.location?.pathname) return;
	globalThis.sessionStorage?.removeItem(SessionKeys.DISCOVERY_TARGET_FLASH);
	const run = () => {
		let tries = 0;
		const seek = () => {
			const el = document.getElementById(armed.id);
			if (el) return flashTarget(el);
			if (++tries < 30) requestAnimationFrame(seek);
		};
		requestAnimationFrame(() => requestAnimationFrame(seek));
	};
	if (document.readyState === "complete") run();
	else globalThis.addEventListener("load", run, { once: true });
}

/** The first field inside `el` a reader would type in, or `el` itself when it is one. */
function fieldIn(el: HTMLElement): HTMLElement | null {
	const selector =
		'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled]), [contenteditable="true"]';
	if (el.matches(selector)) return el;
	for (const node of el.querySelectorAll<HTMLElement>(selector)) {
		if (node.getClientRects().length > 0 && !node.closest("[inert]")) return node;
	}
	return null;
}

/**
 * Flash one element: scroll it into view (a jump under reduced motion), play the flash, and focus
 * its first field. An overlay that closed as the step was followed restores focus to its opener a
 * moment later, so the focus is asserted again once that has settled — unless the reader has
 * already moved on.
 */
export function flashTarget(el: HTMLElement): void {
	const rect = el.getBoundingClientRect();
	const inView = rect.top >= 0 && rect.bottom <= globalThis.innerHeight;
	if (!inView) {
		el.scrollIntoView({ block: "center", behavior: motionReduced() ? "auto" : "smooth" });
	}
	el.classList.remove(TARGET_FLASH_CLASS);
	void el.offsetWidth;
	el.classList.add(TARGET_FLASH_CLASS);
	setTimeout(() => el.classList.remove(TARGET_FLASH_CLASS), FLASH_MS);

	const field = fieldIn(el);
	if (!field) return;
	let moved = false;
	const onMove = () => (moved = true);
	globalThis.addEventListener("pointerdown", onMove, { once: true, capture: true });
	globalThis.addEventListener("keydown", onMove, { once: true, capture: true });
	field.focus({ preventScroll: true });
	setTimeout(() => {
		globalThis.removeEventListener("pointerdown", onMove, { capture: true });
		globalThis.removeEventListener("keydown", onMove, { capture: true });
		if (!moved && field.isConnected && !el.contains(document.activeElement)) {
			field.focus({ preventScroll: true });
		}
	}, SETTLE_MS);
}
// #endregion
