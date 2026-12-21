// The width module, not the `@projective/ui/navigation` barrel: the barrel's islands import CSS, which
// would make this codec (and the middleware that parses it) unloadable in a unit test.
import { LANE_BANDS, snapLaneWidth } from "@ui/navigation/core/lane-width.ts";
import { CookieKeys, LocalKeys } from "@web/utils/storage-keys.ts";

/**
 * lane-width-context — the `pj.lane_w` cookie: the server-readable mirror of the shared middle-nav
 * lane width (`LocalKeys.MIDDLE_LANE_WIDTH`).
 *
 * `localStorage` stays the durable copy the `useSplitter` hook restores from; the cookie is what lets
 * the SERVER paint `--shell-lane-w` (on `<html>` and on the lane itself) in the first byte, so a
 * reload or a navigation never shows the 280px default and then corrects it. It is presentation only:
 * no service or `/api/*` route reads it. Pure and isomorphic — the server parses it in
 * `routes/_middleware.ts`, the `MiddleNavSplitter` island writes it, and {@link LANE_WIDTH_PREPAINT_SCRIPT}
 * restores both the paint and the cookie on a device whose cookie is gone.
 */

// #region Codec
/** The cookie the server reads. Not HttpOnly — it carries no authority, only a width. */
export const LANE_WIDTH_COOKIE = CookieKeys.LANE_WIDTH;

/** One year, in seconds (the lifetime of the sibling first-paint mirrors). */
export const LANE_WIDTH_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/**
 * The widths a device may have stored: the splitter's own, and the freely dragged ones up to 560px
 * from before the lane had width states. Wider than the lane can be drawn on purpose — a width read
 * from storage is snapped into a state (`snapLaneWidth`), so an old one is kept as near as it can be.
 */
export const STORED_LANE_WIDTH_RANGE = { min: LANE_BANDS.rail.min, max: 560 } as const;

/**
 * A stored width as the lane can draw it, or `null` when the value is missing, not a whole number of
 * pixels, or outside {@link STORED_LANE_WIDTH_RANGE}. Out-of-range is refused rather than clamped: a
 * value the splitter could never have written is a corrupted cookie, and the token default is a better
 * first paint than a guess.
 */
export function parseLaneWidth(raw: string | null | undefined): number | null {
	if (!raw || !/^\d{1,4}$/.test(raw)) return null;
	const n = Number(raw);
	const { min, max } = STORED_LANE_WIDTH_RANGE;
	return n >= min && n <= max ? snapLaneWidth(n) : null;
}

/**
 * The `document.cookie` string that stores a width. `Secure` follows the scheme, as the screen
 * sharing mirror's does.
 */
export function laneWidthCookie(width: number, secure: boolean): string {
	return `${LANE_WIDTH_COOKIE}=${Math.round(width)}; path=/; max-age=${LANE_WIDTH_COOKIE_MAX_AGE}` +
		`; samesite=lax${secure ? "; secure" : ""}`;
}

/** The width a request carries, from its `Cookie` header — a header read with no I/O. */
export function resolveLaneWidth(req: Request): number | null {
	const header = req.headers.get("cookie") ?? "";
	for (const part of header.split(";")) {
		const eq = part.indexOf("=");
		if (eq < 0) continue;
		if (part.slice(0, eq).trim() === LANE_WIDTH_COOKIE) {
			return parseLaneWidth(part.slice(eq + 1).trim());
		}
	}
	return null;
}

/**
 * Mirror a committed width into the cookie (browser only). Called by the `MiddleNavSplitter` island
 * through `useSplitter`'s `onCommit`; a no-op on the server and when cookies are unavailable.
 */
export function writeLaneWidthCookie(width: number): void {
	if (typeof document === "undefined") return;
	if (parseLaneWidth(String(Math.round(width))) === null) return;
	try {
		document.cookie = laneWidthCookie(width, globalThis.location?.protocol === "https:");
	} catch {
		// cookies disabled — the pre-paint restorer still paints from localStorage.
	}
}
// #endregion

// #region Root paint
/**
 * The `<html>` style that carries a known width, so every reader of `--shell-lane-w` outside the lane
 * (the frame's seam accumulator on `.ui-middle-nav`) agrees with the lane from the first byte. Empty
 * when the server does not know the width; the pre-paint script then writes the same property.
 */
export function laneWidthRootStyle(width: number | null | undefined): string | undefined {
	return width == null ? undefined : `--shell-lane-w:${width}px`;
}

/** The width bands as the restorer carries them, narrowest first. */
const BANDS = Object.values(LANE_BANDS).map(({ min, max }) => [min, max]);

/**
 * The pre-paint restorer `_app.tsx` inlines in `<head>`. With a valid stored width it paints
 * `--shell-lane-w` on `:root` (a no-op over a server paint of the same value) and, when the cookie is
 * missing or stale, re-writes it so the next response is server-painted again. With nothing stored it
 * does nothing: the server's value, or the token default, stands.
 *
 * It paints exactly what the hook restores — a finite number inside {@link STORED_LANE_WIDTH_RANGE},
 * snapped into a width state — so the pre-painted width and the revived one cannot disagree. Its loop
 * is `snapLaneWidth` over the same bands, inlined because nothing can be imported before first paint;
 * the unit test runs it against a fake document over every width to pin the two together, with
 * `LocalKeys.MIDDLE_LANE_WIDTH` and {@link LANE_WIDTH_COOKIE}.
 */
export const LANE_WIDTH_PREPAINT_SCRIPT = `(()=>{try{const v=localStorage.getItem(${
	JSON.stringify(LocalKeys.MIDDLE_LANE_WIDTH)
});if(v===null||v==="")return;const r=Math.round(Number(v));if(!(r>=${STORED_LANE_WIDTH_RANGE.min}&&r<=${STORED_LANE_WIDTH_RANGE.max}))return;let n=r,d=1/0;for(const[a,b]of ${
	JSON.stringify(BANDS)
}){const w=Math.min(Math.max(r,a),b),e=Math.abs(r-w);if(e<=d){d=e;n=w}}document.documentElement.style.setProperty("--shell-lane-w",n+"px");const k=${
	JSON.stringify(`${LANE_WIDTH_COOKIE}=`)
};const c=document.cookie.split(";").map((p)=>p.trim()).find((p)=>p.indexOf(k)===0);if(c!==k+n)document.cookie=k+n+"; path=/; max-age=${LANE_WIDTH_COOKIE_MAX_AGE}; samesite=lax"+(location.protocol==="https:"?"; secure":"");}catch(_){/* noop */}})();`;
// #endregion
