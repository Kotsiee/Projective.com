/** When a phone's top bar leaves and returns (DESIGN_SYSTEM.md §D.3). */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { test } from "@projective/testing";
import {
	barInSight,
	bindScrollAwayBar,
	LEAVE_AFTER_PX,
	nextScrollAway,
	RETURN_AFTER_PX,
	type ScrollAwayState,
	TOPBAR_AWAY_ATTRIBUTE,
} from "./scroll-away.ts";

const BAR = 48;
const at = (y: number, pageHeight = 4000) => ({ y, pageHeight, viewHeight: 700 });

/** Scroll through `ys` in turn, and say whether the bar was away after each. */
function walk(from: ScrollAwayState, ys: number[], held?: () => boolean) {
	let state = from;
	const away = ys.map((y) => (state = nextScrollAway(state, at(y), BAR, held)).away);
	return { state, away };
}

// #region The rule
test("scroll-away: reading down puts the bar away, the first move back up returns it", () => {
	const down = walk(barInSight(at(0)), [20, 40, 60, 90]);
	assertEquals(down.away, [false, false, true, true]);
	const up = walk(down.state, [90 - RETURN_AFTER_PX, 90 - RETURN_AFTER_PX - 1]);
	assertEquals(up.away, [true, false]);
});

test("scroll-away: a resting thumb's shake changes nothing, shown or away", () => {
	const shown = walk(barInSight(at(600)), [603, 598, 602, 600, 598 + LEAVE_AFTER_PX]);
	assertFalse(shown.away.includes(true));
	const away = walk({ away: true, y: 600, pageHeight: 4000, turn: 600 }, [597, 599, 596, 600]);
	assertFalse(away.away.includes(false));
});

test("scroll-away: the way back is measured from the furthest point, however slow it is", () => {
	const away = walk({ away: true, y: 600, pageHeight: 4000, turn: 600 }, [599, 598, 597, 596, 595]);
	assertEquals(away.away, [true, true, true, true, false]);
});

test("scroll-away: the bar never leaves before the page has moved by its own height", () => {
	assertFalse(walk(barInSight(at(0)), [30, BAR]).state.away);
	assert(walk(barInSight(at(0)), [30, BAR + 1]).state.away);
});

test("scroll-away: the bounce past either end is not a change of direction", () => {
	const end = 4000 - 700;
	const bottom = walk({ away: true, y: end, pageHeight: 4000, turn: end }, [
		end + 60,
		end + 20,
		end,
	]);
	assertFalse(bottom.away.includes(false));
	assertEquals(walk(barInSight(at(0)), [-80, -20, 0]).away, [false, false, false]);
});

test("scroll-away: at the top the bar is always there", () => {
	assertFalse(walk({ away: true, y: 3, pageHeight: 4000, turn: 3 }, [0]).state.away);
});

test("scroll-away: content landing above the reader is not the reader scrolling", () => {
	const shown = nextScrollAway(barInSight(at(300)), at(500, 4200), BAR);
	assertFalse(shown.away);
	const away = nextScrollAway(
		{ away: true, y: 500, pageHeight: 4200, turn: 500 },
		at(300, 4000),
		BAR,
	);
	assert(away.away);
	// And the turn moved with the page, so the next small move is judged where the reader now is.
	assert(nextScrollAway(away, at(300 - RETURN_AFTER_PX, 4000), BAR).away);
});

test("scroll-away: arriving by a jump finds the bar in sight", () => {
	assertFalse(walk(barInSight(at(0)), [2400]).state.away);
	assertFalse(walk({ away: true, y: 300, pageHeight: 4000, turn: 300 }, [2400]).state.away);
});

test("scroll-away: a bar in use stays, and is asked about only when it would leave", () => {
	let asked = 0;
	const held = () => (asked++, true);
	assertFalse(walk(barInSight(at(0)), [10, 20], held).state.away);
	assertEquals(asked, 0);
	assertFalse(walk(barInSight(at(0)), [40, 80], held).state.away);
	assertEquals(asked, 1);
});
// #endregion

// #region On the page
/** A page with only what the binding reads. `scroll()` and `emit()` stand in for the browser. */
function page(opts: { phone: boolean; scrollAway?: boolean }) {
	const globals = globalThis as Record<string, unknown>;
	const names = [
		"document",
		"matchMedia",
		"scrollY",
		"innerHeight",
		"visualViewport",
		"addEventListener",
		"removeEventListener",
	];
	const saved = names.map((name) => Object.getOwnPropertyDescriptor(globals, name));
	type Listener = (event?: unknown) => void;
	const listeners = new Map<string, Set<Listener>>();
	const on = (scope: string) => ({
		addEventListener: (type: string, fn: Listener) => {
			const key = `${scope}:${type}`;
			listeners.set(key, (listeners.get(key) ?? new Set()).add(fn));
		},
		removeEventListener: (type: string, fn: Listener) =>
			void listeners.get(`${scope}:${type}`)?.delete(fn),
	});
	const attributes = new Set<string>();
	const moves = [{ done: false, finish: () => void (moves[0].done = true) }];
	const bar = {
		offsetHeight: BAR,
		querySelector: () => null,
		getAnimations: () => moves,
		...on("bar"),
	};
	const shell = {
		querySelector: () => (opts.scrollAway === false ? null : bar),
		toggleAttribute: (name: string, set: boolean) =>
			void (set ? attributes.add(name) : attributes.delete(name)),
		removeAttribute: (name: string) => void attributes.delete(name),
	};
	const phone = { matches: opts.phone, ...on("phone") };
	const viewport = { scale: 1 };
	/** Where the keyboard is: in the page's own content, or not in it. */
	const keyboard = { inContent: false };
	const values: Record<string, unknown> = {
		document: {
			querySelector: () => shell,
			documentElement: { scrollHeight: 4000 },
			activeElement: { closest: () => (keyboard.inContent ? {} : null) },
			...on("document"),
		},
		matchMedia: () => phone,
		scrollY: 0,
		innerHeight: 700,
		visualViewport: viewport,
		...on("window"),
	};
	for (const name of names) {
		Object.defineProperty(globals, name, {
			value: values[name],
			configurable: true,
			writable: true,
		});
	}
	const emit = (key: string, event?: unknown) => listeners.get(key)?.forEach((fn) => fn(event));
	return {
		keyboard,
		phone,
		viewport,
		emit,
		scroll(...ys: number[]) {
			for (const y of ys) {
				globals.scrollY = y;
				emit("window:scroll");
			}
		},
		away: () => attributes.has(TOPBAR_AWAY_ATTRIBUTE),
		/** Whether the bar was put in its place at once, instead of being left to slide there. */
		placed: () => moves[0].done,
		listening: () => [...listeners.values()].reduce((n, set) => n + set.size, 0),
		restore: () =>
			names.forEach((name, i) => {
				const was = saved[i];
				if (was) Object.defineProperty(globals, name, was);
				else delete globals[name];
			}),
	};
}

test("bindScrollAwayBar: scrolling marks the shell, and the undo leaves nothing behind", () => {
	const env = page({ phone: true });
	try {
		const undo = bindScrollAwayBar();
		env.scroll(40, 100, 200);
		assert(env.away());
		env.scroll(190);
		assertFalse(env.away());
		env.scroll(260, 320);
		assert(env.away());
		undo();
		assertFalse(env.away());
		assertEquals(env.listening(), 0);
	} finally {
		env.restore();
	}
});

test("bindScrollAwayBar: keyboard focus reaching the bar brings it back, in one step", () => {
	const env = page({ phone: true });
	try {
		const undo = bindScrollAwayBar();
		env.scroll(100, 200);
		assert(env.away() && !env.placed());
		env.emit("bar:focusin");
		assertFalse(env.away());
		assert(env.placed(), "still sliding in, it would draw the page up to meet it");
		undo();
	} finally {
		env.restore();
	}
});

test("bindScrollAwayBar: a Tab that could land in the bar puts it in place before focus moves", () => {
	const env = page({ phone: true });
	const tab = (shiftKey: boolean) => env.emit("document:keydown", { key: "Tab", shiftKey });
	try {
		const undo = bindScrollAwayBar();
		env.scroll(100, 200);
		env.emit("document:keydown", { key: "ArrowDown", shiftKey: false });
		assert(env.away(), "only Tab moves focus");

		env.keyboard.inContent = true;
		tab(false);
		assert(env.away(), "forward through the page: the bar is behind the reader");
		tab(true);
		assertFalse(env.away(), "going back can reach the bar");

		env.keyboard.inContent = false;
		env.scroll(300, 400);
		assert(env.away());
		tab(false);
		assertFalse(env.away(), "the page's first stops are the bar's");
		assert(env.placed());
		undo();
		assertEquals(env.listening(), 0);
	} finally {
		env.restore();
	}
});

test("bindScrollAwayBar: a wider window, or a page pinched larger, leaves the bar alone", () => {
	const env = page({ phone: true });
	try {
		const undo = bindScrollAwayBar();
		env.viewport.scale = 2;
		env.scroll(100, 200);
		assertFalse(env.away());
		env.viewport.scale = 1;
		env.scroll(300, 400);
		assert(env.away());
		env.phone.matches = false;
		env.emit("phone:change");
		assertFalse(env.away(), "turned to a wide screen while away");
		env.scroll(500, 700);
		assertFalse(env.away());
		undo();
	} finally {
		env.restore();
	}
});

test("bindScrollAwayBar: a page that keeps its bar is not listened to at all", () => {
	const env = page({ phone: true, scrollAway: false });
	try {
		bindScrollAwayBar()();
		assertEquals(env.listening(), 0);
	} finally {
		env.restore();
	}
});
// #endregion
