import { assert, assertEquals } from "@std/assert";
import { assertSpyCalls, stub } from "@std/testing/mock";
import { fail, ok } from "@server/services/ServiceResult.ts";
import { InviteMailLinkService } from "@server/services/comms/InviteMailLinkService.ts";
import { refuseCrossSitePageWrite } from "@web/utils/csrf.ts";
import { stopMailHandler, wrongRecipientHandler } from "./invite-mail-handler.ts";
import { test } from "@projective/testing";

/**
 * `/mail/stop` and `/mail/wrong-recipient` (PJ-17, #753): a GET only checks the signature, a press is
 * an origin-checked form post back to the page, and every answer is `noindex`, `no-referrer` and
 * `no-store`. Each press runs the root middleware's page write guard, then the handler.
 */

// #region Harness
type Handler = (ctx: unknown) => unknown;
type PageAnswer = {
	data: Record<string, unknown>;
	status?: number;
	headers?: Record<string, string>;
};

const BASE = "https://app.example.test";
const EVIL = "https://evil.example";
const TOKEN = "AQ0IHIXfT0x-ihsPbi2cSzE.c2lnbmF0dXJl";
const OWN_PAGE = { origin: "null", "sec-fetch-site": "same-origin" };

function context(req: Request) {
	return {
		req,
		url: new URL(req.url),
		params: {},
		state: {} as Record<string, unknown>,
		next: () => Promise.resolve(new Response(null, { status: 599 })),
	};
}

function url(path: string, token: string | null = TOKEN): string {
	return token === null ? `${BASE}${path}` : `${BASE}${path}?${new URLSearchParams({ token })}`;
}

async function open(handler: unknown, path: string, token?: string | null): Promise<PageAnswer> {
	const req = new Request(url(path, token));
	return await (handler as Record<string, Handler>).GET(context(req)) as PageAnswer;
}

async function press(
	handler: unknown,
	path: string,
	headers: Record<string, string> = OWN_PAGE,
): Promise<PageAnswer | Response> {
	const req = new Request(url(path), {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
		body: "",
	});
	const refused = refuseCrossSitePageWrite(req, path);
	if (refused) return refused;
	return await (handler as Record<string, Handler>).POST(context(req)) as PageAnswer;
}

function assertCapabilityHeaders(answer: PageAnswer) {
	assertEquals(answer.headers?.["x-robots-tag"], "noindex, nofollow");
	assertEquals(answer.headers?.["referrer-policy"], "no-referrer");
	assertEquals(answer.headers?.["cache-control"], "private, no-store");
}
// #endregion

test("GET — an unsigned link reads as invalid (404) and offers nothing to press", async () => {
	const check = stub(
		InviteMailLinkService,
		"check",
		() => Promise.resolve(fail(404, { message: "invalid" })),
	);
	const act = stub(
		InviteMailLinkService,
		"act",
		() => Promise.resolve(ok({ answer: "done" as const })),
	);
	try {
		for (const token of ["forged.token", null]) {
			const answer = await open(stopMailHandler, "/mail/stop", token);
			assertEquals([answer.status, answer.data.state, answer.data.otherHref], [
				404,
				"invalid",
				null,
			]);
			assertCapabilityHeaders(answer);
		}
		assertSpyCalls(act, 0);
	} finally {
		check.restore();
		act.restore();
	}
});

test("GET — a signed link offers its button and the other page, and writes nothing", async () => {
	const check = stub(
		InviteMailLinkService,
		"check",
		() => Promise.resolve(ok({ kind: "project_invitation" as const })),
	);
	const act = stub(
		InviteMailLinkService,
		"act",
		() => Promise.resolve(ok({ answer: "done" as const })),
	);
	try {
		const stop = await open(stopMailHandler, "/mail/stop");
		assertEquals([stop.status, stop.data.action, stop.data.state], [200, "stop", "ready"]);
		assertEquals(
			stop.data.otherHref,
			`/mail/wrong-recipient?${new URLSearchParams({ token: TOKEN })}`,
		);
		assertCapabilityHeaders(stop);
		const wrong = await open(wrongRecipientHandler, "/mail/wrong-recipient");
		assertEquals(wrong.data.otherHref, `/mail/stop?${new URLSearchParams({ token: TOKEN })}`);
		assertSpyCalls(act, 0);
	} finally {
		check.restore();
		act.restore();
	}
});

test("POST — a form on another site is refused before the link is spent", async () => {
	const act = stub(
		InviteMailLinkService,
		"act",
		() => Promise.resolve(ok({ answer: "done" as const })),
	);
	try {
		const sites: Record<string, string>[] = [{ origin: EVIL }, { "sec-fetch-site": "cross-site" }];
		for (const headers of sites) {
			const answer = await press(wrongRecipientHandler, "/mail/wrong-recipient", headers);
			assert(answer instanceof Response && answer.status === 403, JSON.stringify(headers));
		}
		assertSpyCalls(act, 0);
	} finally {
		act.restore();
	}
});

test("POST — each page spends the link as its own action and shows the answer", async () => {
	const seen: string[] = [];
	const act = stub(
		InviteMailLinkService,
		"act",
		(_token: string | null, action: "stop" | "wrong_recipient") => {
			seen.push(action);
			return Promise.resolve(ok({ answer: "done" as const }, { message: `said ${action}` }));
		},
	);
	try {
		const stop = await press(stopMailHandler, "/mail/stop") as PageAnswer;
		assertEquals([stop.status, stop.data.state, stop.data.notice, stop.data.otherHref], [
			200,
			"done",
			"said stop",
			null,
		]);
		assertCapabilityHeaders(stop);
		const wrong = await press(wrongRecipientHandler, "/mail/wrong-recipient") as PageAnswer;
		assertEquals([wrong.data.state, wrong.data.notice], ["done", "said wrong_recipient"]);
		assertEquals(seen, ["stop", "wrong_recipient"]);
	} finally {
		act.restore();
	}
});

test("POST — gone (410) and invalid (404) settle the page; a 503 keeps the button with the refusal", async () => {
	const answers = [
		fail(410, { message: "gone" }),
		fail(404, { message: "invalid" }),
		fail(503, { message: "try later" }),
	];
	const act = stub(InviteMailLinkService, "act", () => Promise.resolve(answers.shift()!));
	try {
		const gone = await press(stopMailHandler, "/mail/stop") as PageAnswer;
		assertEquals([gone.status, gone.data.state], [410, "gone"]);
		const invalid = await press(stopMailHandler, "/mail/stop") as PageAnswer;
		assertEquals([invalid.status, invalid.data.state], [404, "invalid"]);
		const down = await press(stopMailHandler, "/mail/stop") as PageAnswer;
		assertEquals([down.status, down.data.state, down.data.refusal], [503, "ready", "try later"]);
		assert(typeof down.data.otherHref === "string");
	} finally {
		act.restore();
	}
});
