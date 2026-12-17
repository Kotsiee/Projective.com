/**
 * Tests for the effect whose last cleanup runs in the commit that unmounts the component.
 *
 * Nothing rendered here makes a DOM node, so a container with a namespace and no children is enough.
 */
import { assertEquals } from "@std/assert";
import { h, options, render } from "preact";
import { useEffect } from "preact/hooks";
import { test } from "@projective/testing";
import { useSyncCleanupEffect } from "./useSyncCleanupEffect.ts";

type Container = Parameters<typeof render>[1];

/** Runs `body` with an after-paint queue the test flushes by hand. */
function withPaint(body: (container: Container, paint: () => void) => void): void {
	const previous = options.requestAnimationFrame;
	let queued: (() => void)[] = [];
	options.requestAnimationFrame = (run) => {
		queued.push(run);
	};
	const container = {
		namespaceURI: "http://www.w3.org/1999/xhtml",
		firstChild: null,
		childNodes: [],
	} as unknown as Container;
	try {
		body(container, () => {
			const run = queued;
			queued = [];
			for (const job of run) job();
		});
	} finally {
		options.requestAnimationFrame = previous;
	}
}

test("the last cleanup runs in the unmount, once, and a plain effect's after paint", () => {
	withPaint((container, paint) => {
		const log: string[] = [];
		const Probe = () => {
			useSyncCleanupEffect(() => {
				log.push("sync on");
				return () => log.push("sync off");
			}, []);
			useEffect(() => () => log.push("plain off"), []);
			return null;
		};
		render(h(Probe, null), container);
		assertEquals(log, [], "the effect itself still waits for paint");
		paint();
		assertEquals(log, ["sync on"]);

		render(null, container);
		assertEquals(log, ["sync on", "sync off"]);
		paint();
		assertEquals(log, ["sync on", "sync off", "plain off"]);
	});
});

test("a changed input cleans up right before the next run", () => {
	withPaint((container, paint) => {
		const log: string[] = [];
		const Probe = ({ id }: { id: number }) => {
			useSyncCleanupEffect(() => {
				log.push(`on ${id}`);
				return () => log.push(`off ${id}`);
			}, [id]);
			return null;
		};
		render(h(Probe, { id: 1 }), container);
		paint();
		render(h(Probe, { id: 1 }), container);
		paint();
		assertEquals(log, ["on 1"]);
		render(h(Probe, { id: 2 }), container);
		assertEquals(log, ["on 1"]);
		paint();
		assertEquals(log, ["on 1", "off 1", "on 2"]);
		render(null, container);
		assertEquals(log, ["on 1", "off 1", "on 2", "off 2"]);
	});
});

test("a component gone before its effect ran has nothing to clean up", () => {
	withPaint((container, paint) => {
		const log: string[] = [];
		const Probe = () => {
			useSyncCleanupEffect(() => {
				log.push("on");
				return () => log.push("off");
			}, []);
			return null;
		};
		render(h(Probe, null), container);
		render(null, container);
		paint();
		assertEquals(log, []);
	});
});
