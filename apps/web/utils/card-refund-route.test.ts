import { assertEquals } from "@std/assert";
import { handler } from "../routes/api/finance/payments/[id]/refund.ts";
import type { State } from "./state.ts";
import { test } from "@projective/testing";

/**
 * card-refund-route_test — `/api/finance/payments/:id/refund` is an operator's door and nobody else's
 * (FBP MR3; Decision #464): a malformed id, and a caller with no session, get the same 404 an unknown
 * payment does, so the route never tells a stranger it exists. Tokenless, so nothing reaches the
 * database or Stripe.
 */

type Handler = (ctx: unknown) => Response | Promise<Response>;
const PAYMENT = "8b0c7d3e-4f5a-4b6c-9d7e-1f2a3b4c5d6e";

function call(method: "GET" | "POST", id: string, body?: unknown, state: State = {}) {
	const url = new URL(`https://app.example.test/api/finance/payments/${id}/refund`);
	const req = new Request(url, {
		method,
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	return (handler as unknown as Record<string, Handler>)[method]({
		req,
		url,
		params: { id },
		state,
	});
}

const BODY = { amountMinor: 500, reason: "Support agreed", idempotencyKey: "probe-key-0001" };

test("refund route: a malformed id is a 404 on both methods", async () => {
	for (const method of ["GET", "POST"] as const) {
		const res = await call(method, "not-a-payment", method === "POST" ? BODY : undefined);
		assertEquals(res.status, 404);
		await res.body?.cancel();
	}
});

test("refund route: a caller with no session is a 404, never a 401", async () => {
	const read = await call("GET", PAYMENT);
	assertEquals(read.status, 404);
	await read.body?.cancel();
	const ask = await call("POST", PAYMENT, BODY);
	assertEquals(ask.status, 404);
	await ask.body?.cancel();
	const byIntent = await call("GET", "pi_3PaymentIntent");
	assertEquals(byIntent.status, 404);
	await byIntent.body?.cancel();
});

test("refund route: a POST with no session is refused before its body is read", async () => {
	const res = await call("POST", PAYMENT, { amountMinor: -1 });
	assertEquals(res.status, 404);
	await res.body?.cancel();
});
