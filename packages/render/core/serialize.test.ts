import { assert, assertEquals, assertStrictEquals, assertThrows } from "@std/assert";
import { computed, signal } from "@preact/signals";
import { test } from "@projective/testing";
import { isComputed, isSignal, parse, stringify } from "@projective/render/serialize";

/**
 * The props serialiser round-trips every type Fresh's wire format carries, keeps shared and circular
 * references, and refuses functions (Decision #756 (E)(b), RT9).
 */

const custom = {
	Computed: (
		v: unknown,
	) => (isComputed(v) ? { value: (v as { peek(): unknown }).peek() } : undefined),
	Signal: (v: unknown) => (isSignal(v) ? { value: (v as { peek(): unknown }).peek() } : undefined),
};
const parser = { Signal: (v: unknown) => signal(v), Computed: (v: unknown) => computed(() => v) };

test("serialize: every carried type survives a round trip", () => {
	const shared = { a: 1 };
	const circ: Record<string, unknown> = { name: "c" };
	circ.self = circ;
	const s = signal(5);
	const input = {
		u: undefined,
		n: null,
		nan: NaN,
		inf: Infinity,
		ninf: -Infinity,
		nz: -0,
		big: 10n,
		str: "x</script>",
		arr: [1, , 3],
		date: new Date("2026-12-14T10:00:00Z"),
		url: new URL("https://e.x/p?q=1"),
		re: /a+/gi,
		set: new Set([1, shared]),
		map: new Map([["k", shared]]),
		bytes: new Uint8Array([1, 2, 255]),
		s1: shared,
		s2: shared,
		circ,
		sig: s,
		comp: computed(() => s.value * 2),
	};
	const out = parse<typeof input>(stringify(input, custom), parser);
	assert("u" in out);
	assertStrictEquals(out.u, undefined);
	assertStrictEquals(out.n, null);
	assert(Number.isNaN(out.nan));
	assertStrictEquals(out.inf, Infinity);
	assertStrictEquals(out.ninf, -Infinity);
	assert(Object.is(out.nz, -0));
	assertStrictEquals(out.big, 10n);
	assertStrictEquals(out.str, "x</script>");
	assertEquals(out.arr.length, 3);
	assert(!(1 in out.arr));
	assertEquals(out.date.toISOString(), "2026-12-14T10:00:00.000Z");
	assertEquals(out.url.href, "https://e.x/p?q=1");
	assertEquals([out.re.source, out.re.flags], ["a+", "gi"]);
	assertStrictEquals(out.map.get("k"), [...out.set][1]);
	assertEquals([...out.bytes], [1, 2, 255]);
	assertStrictEquals(out.s1, out.s2);
	assertStrictEquals(out.circ.self, out.circ);
	assert(isSignal(out.sig));
	assertEquals((out.sig as typeof s).value, 5);
	assert(isComputed(out.comp));
	assertEquals((out.comp as { value: number }).value, 10);
});

test("serialize: a function is refused", () => {
	assertThrows(() => stringify({ f: () => 1 }, custom));
});
