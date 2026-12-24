/**
 * Tests for `useAppModal`, the assembly behind every hand-rolled app modal.
 *
 * The hook is rendered for real: Preact drives its effects and `@preact/signals` its re-renders, on
 * a fake `document` (Escape listeners and the body style), a fake clock (`FakeTime`) and a frame
 * queue the test flushes by hand. The hosts render no DOM, so Preact reads only the root container,
 * and the focus trap, which needs a real panel, stays out of scope; what is held here is the wiring:
 * the modal band, Escape owned by the top modal only, the scrim's press, presence, and the lock.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { FakeTime } from "@std/testing/time";
import { Fragment, h, options, render } from "preact";
import { type Signal, signal } from "@preact/signals";
import { BodyPortal } from "../components/BodyPortal.tsx";
import { type AppModal, type AppModalOptions, useAppModal } from "./useAppModal.ts";
import { test } from "@projective/testing";

// #region Harness
type Listener = (e: unknown) => void;

interface FakeDocument {
	activeElement: null;
	body: { children: never[]; style: { overflow: string; paddingInlineEnd: string } };
	documentElement: { clientWidth: number; dataset?: { motion?: string } };
	keydown: Set<Listener>;
	/** Every other listener type, by name, to prove what is NOT listened for. */
	other: Map<string, Set<Listener>>;
	addEventListener(type: string, fn: Listener): void;
	removeEventListener(type: string, fn: Listener): void;
}

function fakeDocument(): FakeDocument {
	const doc: FakeDocument = {
		activeElement: null,
		body: { children: [], style: { overflow: "", paddingInlineEnd: "" } },
		documentElement: { clientWidth: 0 },
		keydown: new Set(),
		other: new Map(),
		addEventListener(type, fn) {
			if (type === "keydown") doc.keydown.add(fn);
			else doc.other.set(type, (doc.other.get(type) ?? new Set()).add(fn));
		},
		removeEventListener(type, fn) {
			if (type === "keydown") doc.keydown.delete(fn);
			else doc.other.get(type)?.delete(fn);
		},
	};
	return doc;
}

/** A root container: all Preact reads when nothing it renders makes a DOM node. */
const root = {
	namespaceURI: "http://www.w3.org/1999/xhtml",
	firstChild: null,
	childNodes: [],
} as unknown as Parameters<typeof render>[1];

/**
 * Install the fakes. `settle()` runs queued re-renders and effects until none are left; `frame()`
 * services one animation frame (what `usePresence`'s enter flip and the lock's release wait for).
 */
function setUp() {
	const globals = globalThis as Record<string, unknown>;
	const saved = {
		document: globals.document,
		raf: globals.requestAnimationFrame,
		caf: globals.cancelAnimationFrame,
		debounce: options.debounceRendering,
		effects: options.requestAnimationFrame,
	};
	const time = new FakeTime();
	const doc = fakeDocument();
	globals.document = doc;

	let frames = new Map<number, () => void>();
	let nextFrame = 1;
	globals.requestAnimationFrame = (cb: () => void) => {
		frames.set(nextFrame, cb);
		return nextFrame++;
	};
	globals.cancelAnimationFrame = (id: number) => void frames.delete(id);

	const renders: (() => void)[] = [];
	const effects: (() => void)[] = [];
	options.debounceRendering = (cb) => void renders.push(cb);
	options.requestAnimationFrame = (cb) => void effects.push(cb);

	const settle = () => {
		while (renders.length || effects.length) {
			renders.shift()?.();
			effects.shift()?.();
		}
	};

	const frame = () => {
		const due = frames;
		frames = new Map();
		for (const cb of due.values()) cb();
		settle();
	};
	/** Advance the fake clock, then settle what the timers queued. */
	const tick = (ms: number) => {
		time.tick(ms);
		settle();
	};

	return {
		doc,
		settle,
		frame,
		tick,
		/** Press a key: the Escape stack's capture listener sees it as the browser would deliver it. */
		press(key: string) {
			const e = { key, stopImmediatePropagation() {}, preventDefault() {} };
			for (const fn of doc.keydown) fn(e);
		},
		/**
		 * Unmount everything and drain what the unmount deferred. The scroll lock and the overlay stack
		 * are module state: a release still queued here would leave the next test's page locked.
		 */
		restore() {
			render(null, root);
			settle();
			frame();
			frame();
			tick(1000);
			time.restore();
			options.debounceRendering = saved.debounce;
			options.requestAnimationFrame = saved.effects;
			globals.requestAnimationFrame = saved.raf;
			globals.cancelAnimationFrame = saved.caf;
			if (saved.document === undefined) delete globals.document;
			else globals.document = saved.document;
		},
	};
}

/** One modal under test: its latest `useAppModal` result and how often it asked to close. */
interface Probe {
	modal: AppModal | null;
	closes: number;
}

/** A host that runs the hook and renders nothing, exposing what the hook returned. */
function host(probe: Probe, opts: Omit<AppModalOptions, "onClose">) {
	return function Modal() {
		probe.modal = useAppModal({ ...opts, onClose: () => void probe.closes++ });
		return null;
	};
}

const probe = (): Probe => ({ modal: null, closes: 0 });
// #endregion

test("useAppModal: Escape closes the innermost of two stacked modals, then the one beneath", () => {
	const env = setUp();
	const ticket = probe();
	const picker = probe();
	const pickerOpen: Signal<boolean> = signal(false);
	const Ticket = host(ticket, { open: true, label: "Ticket" });
	const Picker = host(picker, { open: pickerOpen, label: "Choose a file" });
	try {
		render(h(Fragment, null, h(Ticket, null), h(Picker, null)), root);
		env.settle();
		assert(ticket.modal?.stack.isTop, "the only open modal owns Escape");
		assert(ticket.modal.stack.zIndex >= 1300, "an app modal claims the modal band, never 1100");

		pickerOpen.value = true;
		env.settle();
		assert(picker.modal?.mounted);
		assert(picker.modal.stack.isTop && !ticket.modal.stack.isTop);
		assert(picker.modal.stack.zIndex > ticket.modal.stack.zIndex);

		env.press("Escape");
		assertEquals([ticket.closes, picker.closes], [0, 1], "one press closes only the top modal");

		// The owner closes the picker; it plays its exit, then leaves the stack.
		pickerOpen.value = false;
		env.settle();
		assertEquals(picker.modal.state, "closed");
		env.tick(250);
		assertEquals(picker.modal.mounted, false);
		assert(ticket.modal.stack.isTop, "Escape returns to the modal beneath");

		env.press("Escape");
		assertEquals([ticket.closes, picker.closes], [1, 1]);
	} finally {
		env.restore();
	}
});

test("useAppModal: the scrim press dismisses, unless the modal holds choices it would lose", () => {
	const env = setUp();
	const plain = probe();
	const guarded = probe();
	const Plain = host(plain, { open: true, label: "New project" });
	const Guarded = host(guarded, { open: true, labelledBy: "evm-title", dismissOnBackdrop: false });
	try {
		render(h(Fragment, null, h(Plain, null), h(Guarded, null)), root);
		env.settle();

		plain.modal?.backdrop.onClick?.();
		assertEquals(plain.closes, 1);
		assertStrictEquals(guarded.modal?.backdrop.onClick, undefined, "an inert scrim");
		assertEquals(guarded.modal?.backdrop.visible, true);
		// The scrim is the only outside-press channel: no document pointer listener, or one press
		// would close the modal twice and a press in a portalled child would read as outside.
		assertEquals(env.doc.other.get("pointerdown")?.size ?? 0, 0);
	} finally {
		env.restore();
	}
});

test("useAppModal: the panel props name the dialog and carry the trap ref", () => {
	const env = setUp();
	const named = probe();
	const labelled = probe();
	const Named = host(named, { open: true, label: "Share" });
	const Labelled = host(labelled, { open: true, labelledBy: "fsh-title" });
	try {
		render(h(Fragment, null, h(Named, null), h(Labelled, null)), root);
		env.settle();
		const panel = named.modal?.panel;
		assertEquals(
			{ ...panel, ref: undefined },
			{
				ref: undefined,
				role: "dialog",
				"aria-modal": "true",
				"aria-label": "Share",
				"aria-labelledby": undefined,
				tabIndex: -1,
			},
		);
		assertStrictEquals(panel?.ref, named.modal?.panelRef);
		assertEquals(labelled.modal?.panel["aria-labelledby"], "fsh-title");
		assertStrictEquals(named.modal?.Portal, BodyPortal, "the portal target is BodyPortal");
	} finally {
		env.restore();
	}
});

test("useAppModal: presence enters on the next frame and leaves after the exit", () => {
	const env = setUp();
	const p = probe();
	const open = signal(false);
	const Modal = host(p, { open, label: "Preview" });
	try {
		render(h(Modal, null), root);
		env.settle();
		assertEquals(p.modal?.mounted, false);

		open.value = true;
		env.settle();
		assert(p.modal?.mounted, "mounted at once, so the trap and the stack claim run");
		assertEquals([p.modal.state, p.modal.backdrop.visible], ["closed", false]);
		env.frame();
		assertEquals([p.modal.state, p.modal.backdrop.visible], ["open", true]);

		open.value = false;
		env.settle();
		assertEquals([p.modal.mounted, p.modal.state], [true, "closed"]);
		env.tick(250);
		assertEquals(p.modal.mounted, false);
	} finally {
		env.restore();
	}
});

test("useAppModal: opened again on its way out, it turns round and stays", () => {
	const env = setUp();
	const p = probe();
	const open = signal(true);
	const Modal = host(p, { open, label: "Menu" });
	try {
		render(h(Modal, null), root);
		env.settle();
		env.frame();
		open.value = false;
		env.settle();
		env.tick(120);
		assertEquals([p.modal?.mounted, p.modal?.state], [true, "closed"]);

		open.value = true;
		env.settle();
		env.frame();
		assertEquals([p.modal?.mounted, p.modal?.state], [true, "open"]);
		env.tick(1000);
		assertEquals(p.modal?.mounted, true, "the first exit's timer is dropped");
	} finally {
		env.restore();
	}
});

test("useAppModal: the app's own reduced-motion switch leaves no travel to wait for", () => {
	const env = setUp();
	env.doc.documentElement.dataset = { motion: "reduced" };
	const p = probe();
	const open = signal(false);
	const Modal = host(p, { open, label: "Menu" });
	try {
		render(h(Modal, null), root);
		env.settle();
		open.value = true;
		env.settle();
		assertEquals([p.modal?.mounted, p.modal?.state], [true, "open"], "open with no frame");
		open.value = false;
		env.settle();
		env.tick(0);
		assertEquals(p.modal?.mounted, false, "gone with no exit");
	} finally {
		env.restore();
	}
});

test("useAppModal: presence false mounts and unmounts with open, in the same render", () => {
	const env = setUp();
	const p = probe();
	const open = signal(false);
	const Modal = host(p, { open, label: "Choose a file", presence: false });
	try {
		render(h(Modal, null), root);
		env.settle();
		assertEquals(p.modal?.mounted, false);

		open.value = true;
		env.settle();
		assertEquals([p.modal?.mounted, p.modal?.state, p.modal?.backdrop.visible], [
			true,
			"open",
			true,
		]);

		open.value = false;
		env.settle();
		assertEquals([p.modal?.mounted, p.modal?.state], [false, "closed"]);
	} finally {
		env.restore();
	}
});

test("useAppModal: an open modal locks the page and the lock lets go once it has left", () => {
	const env = setUp();
	const p = probe();
	const open = signal(true);
	const Modal = host(p, { open, label: "Event" });
	try {
		render(h(Modal, null), root);
		env.settle();
		assertEquals(env.doc.body.style.overflow, "hidden");

		open.value = false;
		env.settle();
		assertEquals(env.doc.body.style.overflow, "hidden", "locked through the exit");
		env.tick(250);
		assertEquals(p.modal?.mounted, false);
		// The release waits two frames (a frame swap's next claim lands first), then unlocks.
		env.frame();
		env.frame();
		assertEquals(env.doc.body.style.overflow, "");
	} finally {
		env.restore();
	}
});
