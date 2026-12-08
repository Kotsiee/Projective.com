import { assertEquals } from "@std/assert";
import { FakeTime } from "@std/testing/time";
import { effect, signal } from "@preact/signals";
import {
	SKELETON_DELAY_MS,
	skeletonGate,
	skeletonGateState,
	trackPending,
} from "./skeleton-gate.ts";

function gateAt(delayMs = SKELETON_DELAY_MS) {
	return skeletonGate(skeletonGateState(), signal(false), delayMs);
}

Deno.test("skeleton gate: the shared delay is 180ms", () => {
	assertEquals(SKELETON_DELAY_MS, 180);
});

Deno.test("skeleton gate: begin opens only once the delay has passed", () => {
	using time = new FakeTime();
	const gate = gateAt();
	gate.begin();
	time.tick(SKELETON_DELAY_MS - 1);
	assertEquals(gate.visible.value, false);
	time.tick(1);
	assertEquals(gate.visible.value, true);
});

Deno.test("skeleton gate: a load that settles inside the delay never shows", () => {
	using time = new FakeTime();
	const gate = gateAt();
	gate.begin();
	time.tick(SKELETON_DELAY_MS - 1);
	gate.end();
	time.tick(SKELETON_DELAY_MS);
	assertEquals(gate.visible.value, false);
});

Deno.test("skeleton gate: a second begin keeps the first deadline", () => {
	using time = new FakeTime();
	const gate = gateAt();
	gate.begin();
	time.tick(100);
	gate.begin();
	time.tick(SKELETON_DELAY_MS - 100);
	assertEquals(gate.visible.value, true);
});

Deno.test("skeleton gate: begin while showing keeps it up; end hides; begin re-arms in full", () => {
	using time = new FakeTime();
	const gate = gateAt();
	gate.begin();
	time.tick(SKELETON_DELAY_MS);
	gate.begin();
	assertEquals(gate.visible.value, true);
	gate.end();
	assertEquals(gate.visible.value, false);
	gate.begin();
	time.tick(SKELETON_DELAY_MS - 1);
	assertEquals(gate.visible.value, false);
	time.tick(1);
	assertEquals(gate.visible.value, true);
});

Deno.test("skeleton gate: a zero delay opens on the next task", () => {
	using time = new FakeTime();
	const gate = gateAt(0);
	gate.begin();
	assertEquals(gate.visible.value, false);
	time.tick(0);
	assertEquals(gate.visible.value, true);
});

Deno.test("skeleton gate: a gate rebuilt for a later render shares its state", () => {
	using time = new FakeTime();
	const state = skeletonGateState();
	const visible = signal(false);
	skeletonGate(state, visible, SKELETON_DELAY_MS).begin();
	time.tick(SKELETON_DELAY_MS);
	assertEquals(visible.value, true);
	skeletonGate(state, visible, SKELETON_DELAY_MS).end();
	assertEquals(visible.value, false);
});

Deno.test("skeleton gate: pending opens after the delay and closes the moment it turns false", () => {
	using time = new FakeTime();
	const loading = signal(false);
	const gate = gateAt();
	const dispose = effect(() => trackPending(gate, () => loading.value));
	loading.value = true;
	time.tick(SKELETON_DELAY_MS - 1);
	assertEquals(gate.visible.value, false);
	time.tick(1);
	assertEquals(gate.visible.value, true);
	loading.value = false;
	assertEquals(gate.visible.value, false);
	dispose();
});

Deno.test("skeleton gate: pending that settles inside the delay never shows", () => {
	using time = new FakeTime();
	const loading = signal(true);
	const gate = gateAt();
	const dispose = effect(() => trackPending(gate, () => loading.value));
	time.tick(SKELETON_DELAY_MS - 1);
	loading.value = false;
	time.tick(SKELETON_DELAY_MS);
	assertEquals(gate.visible.value, false);
	dispose();
});

Deno.test("skeleton gate: a pending re-run before the gate opens restarts the wait", () => {
	using time = new FakeTime();
	const loading = signal(true);
	const rows = signal<readonly string[]>([]);
	const gate = gateAt();
	const dispose = effect(() => trackPending(gate, () => loading.value && rows.value.length === 0));
	time.tick(100);
	rows.value = [];
	time.tick(SKELETON_DELAY_MS - 1);
	assertEquals(gate.visible.value, false);
	time.tick(1);
	assertEquals(gate.visible.value, true);
	dispose();
});

Deno.test("skeleton gate: a pending re-run once open keeps the skeleton up", () => {
	using time = new FakeTime();
	const loading = signal(true);
	const rows = signal<readonly string[]>([]);
	const gate = gateAt();
	const dispose = effect(() => trackPending(gate, () => loading.value && rows.value.length === 0));
	time.tick(SKELETON_DELAY_MS);
	rows.value = [];
	assertEquals(gate.visible.value, true);
	dispose();
});

Deno.test("skeleton gate: disposing a pending gate drops its armed timer", () => {
	using time = new FakeTime();
	const gate = gateAt();
	const dispose = effect(() => trackPending(gate, () => true));
	dispose();
	time.tick(SKELETON_DELAY_MS);
	assertEquals(gate.visible.value, false);
});
