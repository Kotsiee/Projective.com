import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { SIDE_BY_SIDE_QUERY, STACKED_QUERY } from "@ui/core/viewport-segments.ts";
import {
	bindFoldState,
	deriveFoldState,
	FLAT,
	type FoldMode,
	type FoldScope,
	type FoldSignals,
	foldState,
	readFoldSignals,
} from "./foldable-state.ts";

// #region Fakes
/** Something with listeners, that can be made to fire and asked how many it has. */
class Source {
	readonly listeners = new Map<string, Set<() => void>>();
	addEventListener(type: string, listener: () => void) {
		this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(listener));
	}
	removeEventListener(type: string, listener: () => void) {
		this.listeners.get(type)?.delete(listener);
	}
	fire(type: string) {
		for (const listener of this.listeners.get(type) ?? []) listener();
	}
	get held() {
		return [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0);
	}
}

const rect = (left: number, top: number, right: number, bottom: number) => ({
	left,
	top,
	right,
	bottom,
	width: right - left,
	height: bottom - top,
});

const BOOK = [rect(0, 0, 390, 820), rect(390, 0, 780, 820)];
const LAPTOP = [rect(0, 0, 820, 390), rect(0, 390, 820, 780)];

/** A Chromium foldable, with every signal and a frame that runs when it is told to. */
class Foldable extends Source {
	viewport: { segments: readonly ReturnType<typeof rect>[] } = { segments: [BOOK[0]] };
	posture = Object.assign(new Source(), { type: "continuous" });
	turn = Object.assign(new Source(), { type: "portrait-primary", angle: 0 });
	page = Object.assign(new Source(), { visibilityState: "visible" });
	queries = new Map<string, Source & { matches: boolean }>();
	readonly frames = new Map<number, () => void>();
	private last = 0;

	navigator = { devicePosture: this.posture };
	screen = { orientation: this.turn };
	document = this.page;

	matchMedia(query: string) {
		const known = this.queries.get(query) ?? Object.assign(new Source(), { matches: false });
		this.queries.set(query, known);
		return known;
	}
	requestAnimationFrame(callback: () => void) {
		this.frames.set(++this.last, callback);
		return this.last;
	}
	cancelAnimationFrame(handle: number) {
		this.frames.delete(handle);
	}
	paint() {
		const due = [...this.frames.values()];
		this.frames.clear();
		for (const frame of due) frame();
	}
	hold(segments: readonly ReturnType<typeof rect>[], posture: string, angle = 0) {
		this.viewport = { segments };
		this.posture.type = posture;
		this.turn.angle = angle;
	}
}

class Root {
	readonly attributes = new Map<string, string>();
	setAttribute(name: string, value: string) {
		this.attributes.set(name, value);
	}
	removeAttribute(name: string) {
		this.attributes.delete(name);
	}
	get says() {
		return ["data-posture", "data-segments", "data-fold-axis"].map((n) => this.attributes.get(n));
	}
}

const signals = (over: Partial<FoldSignals>): FoldSignals => ({
	posture: null,
	segments: 1,
	axis: "none",
	angle: null,
	orientation: null,
	...over,
});
// #endregion

// #region Model
test("fold: the segments decide the mode, and the posture alone never divides a screen", () => {
	const mode = (over: Partial<FoldSignals>): FoldMode => deriveFoldState(signals(over)).mode;
	assertEquals(mode({}), "flat");
	assertEquals(mode({ posture: "folded" }), "flat");
	assertEquals(mode({ segments: 2, axis: "vertical", posture: "folded" }), "book-split");
	assertEquals(mode({ segments: 2, axis: "horizontal", posture: "folded" }), "laptop-stack");
	// Two screens either side of a hinge are divided lying flat too.
	assertEquals(mode({ segments: 2, axis: "vertical", posture: "continuous" }), "book-split");
	assertEquals(mode({ segments: 2, axis: "horizontal" }), "laptop-stack");
});

test("fold: a tent is a folded stack the other way up, and a quarter turn is not one", () => {
	const at = (angle: number | null, orientation: string | null, posture = "folded") =>
		deriveFoldState(signals({ segments: 2, axis: "horizontal", posture, angle, orientation })).mode;
	assertEquals(at(180, "portrait-secondary"), "tent-stack");
	assertEquals(at(-180, null), "tent-stack");
	assertEquals(at(null, "portrait-secondary"), "tent-stack");
	for (const angle of [0, 90, 270, -90]) assertEquals(at(angle, null), "laptop-stack");
	assertEquals(at(270, "landscape-secondary"), "laptop-stack");
	assertEquals(at(180, "portrait-secondary", "continuous"), "laptop-stack");
});

test("fold: a screen in three is laid out as one, and says it is in three", () => {
	assertEquals(deriveFoldState(signals({ segments: 3 })), {
		mode: "flat",
		segments: 3,
		axis: "none",
	});
});
// #endregion

// #region Missing browsers
test("fold: with no browser at all every read answers one flat screen", () => {
	assertEquals(readFoldSignals({}), signals({}));
	assertEquals(deriveFoldState(readFoldSignals()), FLAT);
	bindFoldState()();
	bindFoldState(null, {})();
	assertEquals(foldState.peek(), FLAT);
});

test("fold: Safari and Firefox, with neither API and queries they do not know, stay flat", () => {
	const page = new Foldable();
	const scope: FoldScope = {
		navigator: {},
		screen: { orientation: { type: "landscape-primary", angle: 0 } },
		document: page.page,
		matchMedia: (query) => page.matchMedia(query),
		addEventListener: (type, listener) => page.addEventListener(type, listener),
		removeEventListener: (type, listener) => page.removeEventListener(type, listener),
	};
	const root = new Root();
	const undo = bindFoldState(root, scope);
	assertEquals(root.says, ["flat", "1", "none"]);
	page.fire("resize");
	page.fire("orientationchange");
	assertEquals(root.says, ["flat", "1", "none"]);
	undo();
	assertEquals(page.held, 0);
});

test("fold: an object without its events is read, and nothing throws", () => {
	const undo = bindFoldState(null, {
		navigator: { devicePosture: { type: "folded" } },
		screen: { orientation: { type: "portrait-primary" } },
		viewport: { segments: LAPTOP },
		matchMedia: () => ({ matches: false }),
	});
	assertEquals(foldState.peek().mode, "laptop-stack");
	undo();
	const nothing = { navigator: { devicePosture: null }, screen: { orientation: null } };
	assertEquals(readFoldSignals({ ...nothing, viewport: null }), signals({}));
});

test("fold: where script is told nothing the media queries answer", () => {
	const only = (...queries: string[]): FoldScope => ({
		matchMedia: (query) => ({ matches: queries.includes(query) }),
	});
	assertEquals(
		readFoldSignals(only(SIDE_BY_SIDE_QUERY, "(device-posture: folded)")),
		signals({ posture: "folded", segments: 2, axis: "vertical" }),
	);
	assertEquals(
		readFoldSignals(only(STACKED_QUERY, "(device-posture: continuous)")),
		signals({ posture: "continuous", segments: 2, axis: "horizontal" }),
	);
});
// #endregion

// #region Following the device
test("fold: book to laptop to tent, one reading a frame however many events there were", () => {
	const device = new Foldable();
	const root = new Root();
	const seen: FoldMode[] = [];
	const undo = bindFoldState(root, device);
	const stop = foldState.subscribe(({ mode }) => seen.push(mode));
	assertEquals(root.says, ["flat", "1", "none"]);

	device.hold(BOOK, "folded");
	device.posture.fire("change");
	device.fire("resize");
	assertEquals([root.says[0], device.frames.size], ["flat", 1]);
	device.paint();
	assertEquals(root.says, ["book-split", "2", "vertical"]);

	device.hold(LAPTOP, "folded", 90);
	device.turn.fire("change");
	device.fire("orientationchange");
	device.fire("resize");
	device.queries.get(STACKED_QUERY)?.fire("change");
	device.paint();
	assertEquals(root.says, ["laptop-stack", "2", "horizontal"]);

	device.hold(LAPTOP, "folded", 180);
	device.turn.fire("change");
	device.paint();
	assertEquals(root.says, ["tent-stack", "2", "horizontal"]);
	assertEquals(seen, ["flat", "book-split", "laptop-stack", "tent-stack"]);

	stop();
	undo();
});

test("fold: an event that changes nothing is not announced", () => {
	const device = new Foldable();
	let told = 0;
	const undo = bindFoldState(null, device);
	const stop = foldState.subscribe(() => told++);
	device.fire("resize");
	device.paint();
	device.page.fire("visibilitychange");
	assertEquals(told, 1);
	stop();
	undo();
});

test("fold: a device folded while the page was in the background is read as it is shown", () => {
	const device = new Foldable();
	const root = new Root();
	const undo = bindFoldState(root, device);
	device.page.visibilityState = "hidden";
	device.hold(BOOK, "folded");
	device.page.fire("visibilitychange");
	assertEquals(root.says[0], "flat");
	device.page.visibilityState = "visible";
	device.page.fire("visibilitychange");
	assertEquals(root.says[0], "book-split");
	undo();
});

test("fold: letting go takes the attributes, every listener and the pending frame", () => {
	const device = new Foldable();
	const root = new Root();
	const undo = bindFoldState(root, device);
	device.hold(BOOK, "folded");
	device.fire("resize");
	undo();
	device.paint();
	assertEquals(root.says, [undefined, undefined, undefined]);
	assertEquals(foldState.peek(), FLAT);
	const sources = [device, device.posture, device.turn, device.page, ...device.queries.values()];
	assertEquals(sources.map((source) => source.held), sources.map(() => 0));
});
// #endregion
