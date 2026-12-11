import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import type { PiiCategory } from "@projective/types/comms";
import { neutralName } from "./attachment-names.ts";
import { protectedCopyRefusal, screenSurface, type SurfaceScreenPorts } from "./surface-screen.ts";

// #region Fixtures
/** Ports that answer `held` and record every phase question and count. */
function ports(held: boolean | Error, countFails = false) {
	const calls = { phase: 0, counts: [] as PiiCategory[][] };
	const p: SurfaceScreenPorts = {
		phase: () => {
			calls.phase++;
			return held instanceof Error ? Promise.reject(held) : Promise.resolve(held);
		},
		count: (categories) => {
			calls.counts.push([...categories]);
			return countFails ? Promise.reject(new Error("count down")) : Promise.resolve();
		},
	};
	return { p, calls };
}

/** Run `fn` with console.warn silenced, answering what it logged. */
async function quietly<T>(fn: () => Promise<T>): Promise<{ value: T; logged: string[] }> {
	const logged: string[] = [];
	const warn = console.warn;
	console.warn = (...args: unknown[]) => logged.push(args.map(String).join(" "));
	try {
		return { value: await fn(), logged };
	} finally {
		console.warn = warn;
	}
}
// #endregion

// #region screenSurface
Deno.test("screenSurface: a clean write never asks the phase", async () => {
	const { p, calls } = ports(true);
	const out = await screenSurface([
		{ field: "title", text: "Wire up the header" },
		{ field: "description", text: "<p>Use the brand blue.</p>", markup: true },
	], p);
	assertStrictEquals(out, null);
	assertEquals(calls.phase, 0);
	assertEquals(calls.counts, []);
});

Deno.test("screenSurface: a detail inside the phase is refused on its field and counted once", async () => {
	const { p, calls } = ports(true);
	const out = await screenSurface([
		{ field: "title", text: "Header" },
		{ field: "tasks", text: "Text me: wa.me/447700900123" },
		{ field: "tasks", text: "or mail probe@example.com" },
	], p);
	assert(out);
	assertEquals(out.status, 422);
	assertEquals(Object.keys(out.errors ?? {}), ["tasks"]);
	assertEquals(calls.phase, 1);
	assertEquals(calls.counts.length, 1);
	assert(calls.counts[0].includes("email"));
	assert(!JSON.stringify(out).includes("probe@example.com"), "the refusal carries no text");
	assert(!JSON.stringify(out).includes("447700900123"), "the refusal carries no text");
});

Deno.test("screenSurface: markup is read as shown, so a number split across runs is caught", async () => {
	const { p } = ports(true);
	const out = await screenSurface([
		{ field: "description", text: "<p>Ring <b>+44 7700</b> 900123</p>", markup: true },
	], p);
	assert(out);
	assertEquals(Object.keys(out.errors ?? {}), ["description"]);
});

Deno.test("screenSurface: outside the phase the write goes through, financial details too", async () => {
	const { p, calls } = ports(false);
	const out = await screenSurface([
		{ field: "notes", text: "send the source to me@x.com" },
		{ field: "title", text: "IBAN GB82 WEST 1234 5698 7654 32" },
	], p);
	assertStrictEquals(out, null);
	assertEquals(calls.phase, 1);
	assertEquals(calls.counts, []);
});

Deno.test("screenSurface: a failed phase lookup fails open, naming no text", async () => {
	const { p, calls } = ports(new Error("rpc down"));
	const { value, logged } = await quietly(() =>
		screenSurface([{ field: "notes", text: "send the source to me@x.com" }], p)
	);
	assertStrictEquals(value, null);
	assertEquals(calls.counts, []);
	assertEquals(logged.length, 1);
	assert(!logged[0].includes("me@x.com"));
});

Deno.test("screenSurface: a count that fails never undoes the refusal", async () => {
	const { p } = ports(true, true);
	const { value, logged } = await quietly(() =>
		screenSurface([{ field: "title", text: "Mail probe@example.com" }], p)
	);
	assert(value);
	assertEquals(value.status, 422);
	assertEquals(logged.length, 1);
});
// #endregion

// #region protectedCopyRefusal
Deno.test("protectedCopyRefusal: the group door's refusal becomes a 422 on its field, counted", async () => {
	const { p, calls } = ports(true);
	const out = await protectedCopyRefusal(
		{ code: "22023", hint: "protected_copy", details: "email,phone" },
		"groupName",
		p.count,
	);
	assert(out);
	assertEquals(out.status, 422);
	assertEquals(Object.keys(out.errors ?? {}), ["groupName"]);
	assertEquals(calls.counts, [["email", "phone"]]);
});

Deno.test("protectedCopyRefusal: any other error is not its to answer", async () => {
	const { p, calls } = ports(true);
	assertStrictEquals(
		await protectedCopyRefusal({ code: "22023", hint: null }, "groupName", p.count),
		null,
	);
	assertStrictEquals(
		await protectedCopyRefusal({ code: "42501", hint: "protected_copy" }, "groupName", p.count),
		null,
	);
	assertEquals(calls.counts, []);
});
// #endregion

// #region neutralName
Deno.test("neutralName: a withheld name keeps only its extension", () => {
	assertEquals(
		neutralName({ display_name: "Invoice jo@x.com.pdf", original_name: "invoice.pdf" }),
		"Attachment.pdf",
	);
	assertEquals(neutralName({ display_name: "notes", original_name: null }), "Attachment");
	assertEquals(neutralName({ display_name: null, original_name: null }), "Attachment");
});
// #endregion
