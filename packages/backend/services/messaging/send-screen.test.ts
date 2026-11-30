import { assert, assertEquals } from "@std/assert";
import type { PiiCategory } from "@projective/types/comms";
import { screenSend, type SendScreenPorts } from "./send-screen.ts";

/** Ports that answer `held` and record every phase question and count. */
function ports(held: boolean | Error) {
	const calls = { phase: 0, counts: [] as PiiCategory[][] };
	const p: SendScreenPorts = {
		phase: () => {
			calls.phase++;
			return held instanceof Error ? Promise.reject(held) : Promise.resolve(held);
		},
		count: (categories) => {
			calls.counts.push([...categories]);
			return Promise.resolve();
		},
	};
	return { p, calls };
}

Deno.test("inside the phase, a contact detail is refused with a 422 naming it, and counted once", async () => {
	const { p, calls } = ports(true);
	const refusal = await screenSend("call me on 07700 900123 or me@example.com", p);
	assertEquals(refusal?.status, 422);
	assertEquals(
		refusal?.message,
		"Email addresses and phone numbers can't be shared until the project is complete.",
	);
	assertEquals(refusal?.errors, { text: "contact_details" });
	assertEquals(calls.counts, [["email", "phone"]]);
});

Deno.test("the refusal carries categories only, never the text", async () => {
	const { p } = ports(true);
	const refusal = await screenSend("me＠example.com", p);
	assert(!JSON.stringify(refusal).includes("example"));
});

Deno.test("outside the phase the same text goes on, uncounted", async () => {
	const { p, calls } = ports(false);
	assertEquals(await screenSend("call me on 07700 900123", p), null);
	assertEquals(calls.phase, 1);
	assertEquals(calls.counts, []);
});

Deno.test("a clean message never asks the phase", async () => {
	const { p, calls } = ports(true);
	assertEquals(await screenSend("Delivered 2026-10-29, looks great", p), null);
	assertEquals(await screenSend("   ", p), null);
	assertEquals(calls.phase, 0);
});

Deno.test("a failed phase lookup fails open: Tier 2 masks what reaches the table", async () => {
	const { p, calls } = ports(new Error("network"));
	assertEquals(await screenSend("call me on 07700 900123", p), null);
	assertEquals(calls.counts, []);
});

Deno.test("a failed count does not lift the refusal", async () => {
	const refusal = await screenSend("call me on 07700 900123", {
		phase: () => Promise.resolve(true),
		count: () => Promise.reject(new Error("ops down")),
	});
	assertEquals(refusal?.status, 422);
});
