import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import {
	FINANCIAL_REFUSAL_ERROR,
	isFinancialCategory,
	type PiiCategory,
	type SurfaceMaskScope,
} from "@projective/types/comms";
import { neutralName } from "./attachment-names.ts";
import {
	intakeAnswerFields,
	protectedCopyRefusal,
	screenSurface,
	type SurfaceScreenPorts,
} from "./surface-screen.ts";

// #region Fixtures
/** Ports that answer `scope` and record every scope question and count. */
function ports(scope: SurfaceMaskScope | Error, countFails = false) {
	const calls = { scope: 0, counts: [] as PiiCategory[][] };
	const p: SurfaceScreenPorts = {
		scope: () => {
			calls.scope++;
			return scope instanceof Error ? Promise.reject(scope) : Promise.resolve(scope);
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
Deno.test("screenSurface: a clean write never asks the scope", async () => {
	const { p, calls } = ports("all");
	const out = await screenSurface([
		{ field: "title", text: "Wire up the header" },
		{ field: "description", text: "<p>Use the brand blue.</p>", markup: true },
	], p);
	assertStrictEquals(out, null);
	assertEquals(calls.scope, 0);
	assertEquals(calls.counts, []);
});

Deno.test("screenSurface: a detail inside the phase is refused on its field and counted once", async () => {
	const { p, calls } = ports("all");
	const out = await screenSurface([
		{ field: "title", text: "Header" },
		{ field: "tasks", text: "Text me: wa.me/447700900123" },
		{ field: "tasks", text: "or mail probe@example.com" },
	], p);
	assert(out);
	assertEquals(out.status, 422);
	assertEquals(Object.keys(out.errors ?? {}), ["tasks"]);
	assertEquals(calls.scope, 1);
	assertEquals(calls.counts.length, 1);
	assert(calls.counts[0].includes("email"));
	assert(!JSON.stringify(out).includes("probe@example.com"), "the refusal carries no text");
	assert(!JSON.stringify(out).includes("447700900123"), "the refusal carries no text");
});

Deno.test("screenSurface: markup is read as shown, so a number split across runs is caught", async () => {
	const { p } = ports("all");
	const out = await screenSurface([
		{ field: "description", text: "<p>Ring <b>+44 7700</b> 900123</p>", markup: true },
	], p);
	assert(out);
	assertEquals(Object.keys(out.errors ?? {}), ["description"]);
});

Deno.test("screenSurface: outside the phase a financial detail is still refused, a contact detail not (#742 (a))", async () => {
	const { p, calls } = ports("financial");
	const out = await screenSurface([
		{ field: "notes", text: "send the source to me@x.com" },
		{ field: "title", text: "IBAN GB82 WEST 1234 5698 7654 32" },
	], p);
	assert(out);
	assertEquals(out.status, 422);
	assertEquals(out.errors, { title: FINANCIAL_REFUSAL_ERROR });
	assertEquals(calls.scope, 1);
	assertEquals(calls.counts.length, 1);
	assert(
		calls.counts[0].length > 0 && calls.counts[0].every(isFinancialCategory),
		"only what was refused is counted",
	);
	assert(!JSON.stringify(out).includes("GB82"), "the refusal carries no text");
});

Deno.test("screenSurface: outside the phase a contact detail alone goes through", async () => {
	const { p, calls } = ports("financial");
	const out = await screenSurface([
		{ field: "notes", text: "send the source to me@x.com" },
		{ field: "description", text: "<p>Ring <b>+44 7700</b> 900123</p>", markup: true },
	], p);
	assertStrictEquals(out, null);
	assertEquals(calls.scope, 1);
	assertEquals(calls.counts, []);
});

Deno.test("screenSurface: where nobody else reads the text, nothing is refused", async () => {
	const { p, calls } = ports("none");
	const out = await screenSurface([
		{ field: "title", text: "Pay paypal.me/probehandle" },
		{ field: "notes", text: "mail me@x.com" },
	], p);
	assertStrictEquals(out, null);
	assertEquals(calls.counts, []);
});

Deno.test("screenSurface: a failed scope lookup fails open, naming no text", async () => {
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
	const { p } = ports("all", true);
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
	const { p, calls } = ports("all");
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
	const { p, calls } = ports("all");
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

// #region intakeAnswerFields
Deno.test("intakeAnswerFields: each written answer is a field named for its question, nothing else", async () => {
	const fields = intakeAnswerFields({
		brief: "Ring 07700 900123",
		formats: ["PNG", "mail jo@x.com"],
		pages: 3,
		rush: true,
		files: [{ fileId: "f1", name: "jo@x.com.pdf" }],
	});
	assertEquals(fields, [
		{ field: "answers.brief", text: "Ring 07700 900123" },
		{ field: "answers.formats", text: "PNG" },
		{ field: "answers.formats", text: "mail jo@x.com" },
	]);
	assertEquals(intakeAnswerFields(undefined), []);
	const { p } = ports("all");
	const refused = await screenSurface(fields, p);
	assertEquals(refused?.errors, { "answers.brief": "contact_details" });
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
