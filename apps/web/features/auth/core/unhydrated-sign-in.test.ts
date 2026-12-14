import { assert, assertEquals, assertFalse, assertMatch } from "@std/assert";
import {
	credentialsFormAction,
	NOT_LOADED_NOTICE,
	unhydratedSignInAnswer,
	unhydratedSignInLocation,
} from "./unhydrated-sign-in.ts";
import { test } from "@projective/testing";
import { readFile } from "node:fs/promises";

/**
 * PRD-C35: a Sign in pressed before the login island hydrates is a native POST to `/login`, never a
 * GET that puts the password in the URL, and `/login` answers it without reading the body.
 */

const FORM_SOURCE = new URL("../components/CredentialsForm.tsx", import.meta.url);

test("the sign-in form posts: its one <form> carries method=post and the /login action", async () => {
	const source = await readFile(FORM_SOURCE, "utf8");
	const forms = source.match(/<form\b[^>]*>/g) ?? [];
	assertEquals(forms.length, 1);
	assertMatch(forms[0] ?? "", /\bmethod="post"/);
	assertMatch(forms[0] ?? "", /\baction=\{credentialsFormAction\(redirectTo\)\}/);
});

test("the form's action keeps the return path and nothing else", () => {
	assertEquals(credentialsFormAction("/home"), "/login");
	assertEquals(
		credentialsFormAction("/projects/prj-abc"),
		"/login?redirectTo=%2Fprojects%2Fprj-abc",
	);
	assertEquals(credentialsFormAction("https://evil.example/x"), "/login");
});

test("a native post is sent back to /login with the notice and the sanitised return path", () => {
	assertEquals(
		unhydratedSignInLocation(new URL("https://app.test/login?redirectTo=%2Fwallet")),
		`/login?notice=${NOT_LOADED_NOTICE}&redirectTo=%2Fwallet`,
	);
	assertEquals(
		unhydratedSignInLocation(new URL("https://app.test/login?redirectTo=%2F%2Fevil.example")),
		`/login?notice=${NOT_LOADED_NOTICE}`,
	);
});

test("the answer is a 303, never cached, and never carries the identifier or password", async () => {
	const body = new URLSearchParams({
		identifier: "noor@example.com",
		password: "correct horse battery staple",
		remember: "on",
	});
	const req = new Request(
		"https://app.test/login?redirectTo=%2Fmessages&identifier=leak&password=leak",
		{
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body,
		},
	);
	const res = unhydratedSignInAnswer(req);
	assertEquals(res.status, 303);
	const location = res.headers.get("location") ?? "";
	assertEquals(location, `/login?notice=${NOT_LOADED_NOTICE}&redirectTo=%2Fmessages`);
	assertFalse(/password|identifier|noor|staple|leak/i.test(location));
	assertMatch(res.headers.get("cache-control") ?? "", /no-store/);
	assert(res.body === null);
	// The body is neither read nor cancelled: a cancel crashes the dev server's Node adapter while it
	// is still feeding the stream, so the stream must be left whole for the server to drop.
	assertFalse(req.bodyUsed);
	assertEquals(await req.text(), body.toString());
});
