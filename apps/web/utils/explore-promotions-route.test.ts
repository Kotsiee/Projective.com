import { assertEquals } from "@std/assert";
import { handler } from "../routes/api/explore/promotions.ts";
import { test } from "@projective/testing";

/**
 * `POST /api/explore/promotions` — the thin route in front of promoted-card measurement. Pins the answers
 * that never reach the service: automation is accepted and stores nothing, and a malformed batch is a `422`.
 */

type Handler = (ctx: unknown) => Response | Promise<Response>;

const BROWSER =
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function post(body: unknown, userAgent: string | null) {
	const url = new URL("https://app.example.test/api/explore/promotions");
	const headers = new Headers({ "content-type": "application/json" });
	if (userAgent) headers.set("user-agent", userAgent);
	const res = await (handler as unknown as Record<string, Handler>).POST({
		req: new Request(url, { method: "POST", headers, body: JSON.stringify(body) }),
		url,
		params: {},
		state: {},
		info: { remoteAddr: { transport: "tcp", hostname: "127.0.0.1", port: 1 } },
	});
	return { status: res.status, body: await res.json() };
}

const batch = { sessionId: "session-0001", events: [{ token: "v1.x.y", kind: "click" }] };

test("a crawler's or a script's batch is accepted and stores nothing", async () => {
	for (const ua of ["Mozilla/5.0 (compatible; Googlebot/2.1)", "curl/8.5.0", null]) {
		assertEquals(
			await post(batch, ua),
			{ status: 202, body: { ok: true, accepted: 0 } },
			String(ua),
		);
	}
});

test("an event that is not a view, a click or a hide is refused", async () => {
	const res = await post({ ...batch, events: [{ token: "v1.x.y", kind: "buy" }] }, BROWSER);
	assertEquals(res, { status: 422, body: { ok: false, accepted: 0 } });
});
