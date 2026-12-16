import { assert, assertEquals, assertFalse } from "@std/assert";
import { options as preactOptions, type VNode } from "preact";
import { effect, signal } from "@preact/signals";
import {
	clientNavTaken,
	installUntrackedUnmount,
	isClientNavState,
	isSwapAnswer,
	partialNavChannel,
	untrackedUnmount,
} from "./partial-swap.ts";
import { test } from "@projective/testing";

test("untrackedUnmount: a cleanup's signal read during a render subscribes nothing", () => {
	const source = signal(0);
	const vnode = {} as VNode;
	const cleanup = () => void source.value;

	// The control: unguarded, the read subscribes whatever is running, as it would subscribe the
	// runtime's PartialHost.
	let bare = 0;
	const stopBare = effect(() => {
		bare++;
		cleanup();
	});
	source.value = 1;
	assertEquals(bare, 2);
	stopBare();

	let renders = 0;
	let cleanups = 0;
	const unmount = untrackedUnmount(() => {
		cleanups++;
		cleanup();
	});
	const stopGuarded = effect(() => {
		renders++;
		unmount(vnode);
	});
	source.value = 2;
	assertEquals(renders, 1);
	assertEquals(cleanups, 1);
	stopGuarded();

	untrackedUnmount(undefined)(vnode);
});

test("installUntrackedUnmount: wraps the hook it finds, once", () => {
	const flag = Symbol.for("projective.partial-swap.untracked-unmount");
	const hooks = preactOptions as typeof preactOptions & Record<symbol, unknown>;
	const before = hooks.unmount;
	const hadFlag = flag in hooks;
	const source = signal(0);
	let cleanups = 0;
	hooks.unmount = () => {
		cleanups++;
		void source.value;
	};
	delete hooks[flag];
	try {
		installUntrackedUnmount();
		const installed = hooks.unmount;
		installUntrackedUnmount();
		assert(hooks.unmount === installed, "a second install must not stack another wrapper");

		let renders = 0;
		const stop = effect(() => {
			renders++;
			hooks.unmount?.({} as VNode);
		});
		source.value = 1;
		assertEquals(renders, 1);
		assertEquals(cleanups, 1);
		stop();
	} finally {
		hooks.unmount = before;
		if (hadFlag) hooks[flag] = true;
		else delete hooks[flag];
	}
});

test("clientNavTaken: only a prevented click whose address the runtime pushed", () => {
	const dest = new URL("https://app.test/wallet/invoices");
	assert(clientNavTaken(true, "https://app.test/wallet/invoices", dest));
	assertFalse(clientNavTaken(false, "https://app.test/wallet/invoices", dest));
	assertFalse(clientNavTaken(true, "https://app.test/wallet", dest));
});

test("isClientNavState: only entries client navigation pushed", () => {
	assert(isClientNavState({ fClientNav: true }));
	assertFalse(isClientNavState({ fClientNav: "true" }));
	assertFalse(isClientNavState({}));
	assertFalse(isClientNavState(null));
	assertFalse(isClientNavState("fClientNav"));
});

test("isSwapAnswer: a partial fetch that started with or after the swap", () => {
	const partial = "https://app.test/home/activity?fresh-partial=true";
	assert(isSwapAnswer({ name: partial, startTime: 120 }, 100));
	assert(isSwapAnswer({ name: partial, startTime: 100 }, 100));
	assertFalse(isSwapAnswer({ name: partial, startTime: 99 }, 100));
	assertFalse(isSwapAnswer({ name: "https://app.test/home/activity", startTime: 120 }, 100));
	assertFalse(isSwapAnswer({ name: "not a url", startTime: 120 }, 100));
});

test("partialNavChannel: scoped event names, round trip and unsubscribe", () => {
	const channel = partialNavChannel<{ view: string }, { to: string }>("wallet");
	assertEquals(channel.arrivalEvent, "pj:wallet-nav");
	assertEquals(channel.startEvent, "pj:wallet-nav-start");

	const arrived: string[] = [];
	const started: string[] = [];
	const offArrival = channel.onArrival((detail) => arrived.push(detail.view));
	const offStart = channel.onStart((target) => started.push(target.to));
	channel.announceArrival({ view: "invoices" });
	channel.announceStart({ to: "analytics" });
	partialNavChannel<{ view: string }, { to: string }>("home").announceArrival({ view: "other" });
	offArrival();
	offStart();
	channel.announceArrival({ view: "after" });
	channel.announceStart({ to: "after" });

	assertEquals(arrived, ["invoices"]);
	assertEquals(started, ["analytics"]);
});
