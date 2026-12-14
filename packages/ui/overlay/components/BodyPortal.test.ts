/**
 * Tests for BodyPortal's unmount.
 *
 * A portal unmounts inside its parent's diff, while @preact/signals is still tracking the component
 * that is rendering. A host may run that unmount work in another signals context: the Partials
 * surfaces run every unmount `untracked()` (`installUntrackedUnmount`, apps/web/utils/partial-swap.ts).
 * A nested `render()` there ends the rendering component's tracking from the wrong context, which
 * throws "Out-of-order effect" and leaves the component marked as running, so each later render of it
 * throws "Cycle detected". These tests hold BodyPortal to never rendering inside its unmount.
 *
 * Nothing rendered here makes a DOM node, so Preact reads only a container's namespace and first
 * child, and BodyPortal only creates, attaches and removes its container: a tiny fake covers both
 * without a DOM implementation.
 */
import { assert, assertEquals } from "@std/assert";
import { h, options, render, type VNode } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { signal, untracked } from "@preact/signals";
import { BodyPortal } from "./BodyPortal.tsx";
import { test } from "@projective/testing";

// #region DOM fake
interface FakeElement {
	namespaceURI: string;
	firstChild: null;
	childNodes: never[];
	parentNode: FakeElement | null;
	setAttribute(name: string, value: string): void;
	appendChild(child: FakeElement): FakeElement;
	remove(): void;
}

function fakeElement(): FakeElement {
	const el: FakeElement = {
		namespaceURI: "http://www.w3.org/1999/xhtml",
		firstChild: null,
		childNodes: [],
		parentNode: null,
		setAttribute() {},
		appendChild(child) {
			child.parentNode = el;
			return child;
		},
		remove() {
			el.parentNode = null;
		},
	};
	return el;
}

type Container = Parameters<typeof render>[1];
// #endregion

// #region Harness
/**
 * Install a fake `document`, a render queue the test flushes by hand, and an unmount hook that runs
 * every unmount `untracked()`, as the Partials guard does. Returns the portal containers created and
 * a restore for all three.
 */
function setUp() {
	const globals = globalThis as Record<string, unknown>;
	const hadDocument = "document" in globals;
	const previousDocument = globals.document;
	const body = fakeElement();
	const portals: FakeElement[] = [];
	globals.document = {
		body,
		createElement: () => {
			const el = fakeElement();
			portals.push(el);
			return el;
		},
	};

	const previousDebounce = options.debounceRendering;
	let queued: (() => void) | null = null;
	options.debounceRendering = (cb) => {
		queued = cb;
	};

	const previousUnmount = options.unmount;
	options.unmount = (vnode: VNode) => untracked(() => previousUnmount?.(vnode));

	return {
		body,
		portals,
		/** Run Preact's pending re-renders now, synchronously. */
		flush() {
			const run = queued;
			queued = null;
			run?.();
		},
		restore() {
			options.unmount = previousUnmount;
			options.debounceRendering = previousDebounce;
			if (hadDocument) globals.document = previousDocument;
			else delete globals.document;
		},
	};
}

/** Let queued microtasks run. */
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
// #endregion

test("BodyPortal: closing under an untracked unmount leaves the rendering component consistent", async () => {
	const env = setUp();
	const open = signal(true);
	const root = fakeElement();
	let hostRenders = 0;
	let projectedCleanups = 0;

	function Projected() {
		useLayoutEffect(() => () => void projectedCleanups++, []);
		return null;
	}

	/** Reads a signal, so it renders inside its own signals tracking, like any island. */
	function Host() {
		hostRenders++;
		return open.value ? h(BodyPortal, { children: h(Projected, null) }) : null;
	}

	try {
		render(h(Host, null), root as unknown as Container);
		const [portal] = env.portals;
		assert(portal, "the portal created its container");
		assertEquals(portal.parentNode, env.body);

		// Close: Host re-renders and unmounts the portal inside its own tracking.
		open.value = false;
		env.flush();
		assertEquals(hostRenders, 2);
		// The container leaves the page in the same commit; the subtree unmounts once the render is over.
		assertEquals(portal.parentNode, null);
		await tick();
		assertEquals(projectedCleanups, 1);

		// Host still renders. A component left mid-tracking throws "Cycle detected" here.
		open.value = true;
		env.flush();
		assertEquals(hostRenders, 3);
		assertEquals(env.portals.length, 2);
		assertEquals(env.portals[1].parentNode, env.body);

		render(null, root as unknown as Container);
		await tick();
		assertEquals(projectedCleanups, 2);
		assertEquals(env.portals[1].parentNode, null);
	} finally {
		env.restore();
	}
});

test("BodyPortal: a portal inside a portal closes with its host", async () => {
	const env = setUp();
	const open = signal(true);
	const root = fakeElement();
	let innerCleanups = 0;

	function Inner() {
		useLayoutEffect(() => () => void innerCleanups++, []);
		return null;
	}

	/** A panel that projects its own tooltip-like child, as Popover projects Tooltip. */
	function Panel() {
		return h(BodyPortal, { children: h(Inner, null) });
	}

	function Host() {
		return open.value ? h(BodyPortal, { children: h(Panel, null) }) : null;
	}

	try {
		render(h(Host, null), root as unknown as Container);
		assertEquals(env.portals.length, 2);
		assert(env.portals.every((portal) => portal.parentNode === env.body));

		open.value = false;
		env.flush();
		await tick();
		assertEquals(innerCleanups, 1);
		assert(env.portals.every((portal) => portal.parentNode === null));

		open.value = true;
		env.flush();
		assertEquals(env.portals.length, 4);

		render(null, root as unknown as Container);
		await tick();
		assertEquals(innerCleanups, 2);
	} finally {
		env.restore();
	}
});
