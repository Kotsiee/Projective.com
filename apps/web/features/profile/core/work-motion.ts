/**
 * work-motion — when Selected work's media may move on its own (Decision #688).
 *
 * A tile's video plays muted on a loop and a 3D model turns on a turntable — unless the viewer asked
 * for no motion (either reduced-motion channel, `useReducedMotion`) or the device is too small to
 * carry a grid of decoders and a WebGL scene. Then every tile rests: a video shows its poster with a
 * Play control, a model holds its first frame and turns only when dragged.
 */

/** What the browser reports about the device; both are absent on many browsers. */
export interface DeviceHints {
	hardwareConcurrency?: number;
	deviceMemory?: number;
}

/**
 * Whether the device reports itself as low-spec: two logical cores or fewer, or 2 GB of memory or
 * less. An unreported figure is not evidence of anything, so it never counts against the device.
 */
export function isLowSpecDevice(hints: DeviceHints | null | undefined): boolean {
	if (!hints) return false;
	const cores = hints.hardwareConcurrency;
	const memory = hints.deviceMemory;
	return (typeof cores === "number" && cores > 0 && cores <= 2) ||
		(typeof memory === "number" && memory > 0 && memory <= 2);
}

/** The device hints of the running browser, or `null` on the server. */
export function deviceHints(): DeviceHints | null {
	const nav = (globalThis as { navigator?: DeviceHints }).navigator;
	return nav
		? { hardwareConcurrency: nav.hardwareConcurrency, deviceMemory: nav.deviceMemory }
		: null;
}

/** How far the turntable turns per second, in radians — one revolution in about 24 seconds. */
export const TURNTABLE_RAD_PER_S = (Math.PI * 2) / 24;

/** How far a drag of one CSS pixel turns a resting model, in radians. */
export const DRAG_RAD_PER_PX = 0.012;
