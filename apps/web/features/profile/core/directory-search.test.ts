import { assertEquals } from "@std/assert";
import { directorySearch, lookupUrl, optionsOf } from "./directory-search.ts";
import { CREDENTIAL_MAX_BYTES, credentialFileProblem } from "./credential-upload.ts";
import { test } from "@projective/testing";

/**
 * The dialogs' client half (Decision #694): the lookup URL each field asks, what counts as an answer,
 * a failure read as "no suggestions" so the field still keeps what was typed, and the certificate
 * picker's own checks.
 */

const ISSUER = "6c2f0e1e-0000-4000-8000-000000000000";
const option = {
	id: "6c2f0e1e-0000-4000-8000-000000000001",
	label: "University of Bolton",
	meta: ["United Kingdom"],
};

test("the lookup URL carries the query, and the issuer only when there is one", () => {
	assertEquals(
		lookupUrl("universities", "St Mary's & co"),
		"/api/lookup/universities?q=St+Mary%27s+%26+co",
	);
	assertEquals(
		lookupUrl("certifications", "", ISSUER),
		`/api/lookup/certifications?q=&issuer=${ISSUER}`,
	);
	assertEquals(lookupUrl("certifications", "aws", null), "/api/lookup/certifications?q=aws");
});

test("only a well-formed answer yields options", () => {
	assertEquals(optionsOf({ data: { kind: "universities", options: [option] } }), [option]);
	assertEquals(optionsOf({ data: { kind: "nope", options: [option] } }), []);
	assertEquals(optionsOf({ error: "Sign in to search the directory." }), []);
	assertEquals(optionsOf(null), []);
});

test("a search follows the issuer picked since, and a failure is no suggestions", async () => {
	const realFetch = globalThis.fetch;
	const asked: string[] = [];
	let issuer: string | null = null;
	try {
		globalThis.fetch = ((input: string | URL | Request) => {
			asked.push(String(input));
			return Promise.resolve(
				Response.json({ data: { kind: "certifications", options: [option] } }),
			);
		}) as typeof fetch;
		const search = directorySearch("certifications", () => issuer);
		assertEquals(await search("dev", new AbortController().signal), [option]);
		issuer = ISSUER;
		await search("", new AbortController().signal);
		assertEquals(asked, [
			"/api/lookup/certifications?q=dev",
			`/api/lookup/certifications?q=&issuer=${ISSUER}`,
		]);

		globalThis.fetch = (() =>
			Promise.resolve(new Response("down", { status: 503 }))) as typeof fetch;
		assertEquals(await search("dev", new AbortController().signal), []);
		globalThis.fetch = (() =>
			Promise.reject(new DOMException("aborted", "AbortError"))) as typeof fetch;
		assertEquals(await search("dev", new AbortController().signal), []);
	} finally {
		globalThis.fetch = realFetch;
	}
});

test("an expired session is renewed and the search retried; a dead one stays on the page", async () => {
	const realFetch = globalThis.fetch;
	const realLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
	const asked: string[] = [];
	let refresh = 200;
	let lookups = 0;
	try {
		Object.defineProperty(globalThis, "location", {
			value: {
				href: "http://localhost/@theo/experience",
				pathname: "/@theo/experience",
				search: "",
			},
			configurable: true,
			writable: true,
		});
		globalThis.fetch = ((input: string | URL | Request) => {
			const url = String(input);
			asked.push(url);
			if (url === "/api/auth/refresh") {
				return Promise.resolve(new Response(null, { status: refresh }));
			}
			lookups += 1;
			return Promise.resolve(
				lookups === 1 || refresh === 401
					? Response.json({ error: "Sign in to search the directory." }, { status: 401 })
					: Response.json({ data: { kind: "issuers", options: [option] } }),
			);
		}) as typeof fetch;
		const search = directorySearch("issuers");
		assertEquals(await search("mongo", new AbortController().signal), [option]);
		assertEquals(asked, [
			"/api/lookup/issuers?q=mongo",
			"/api/auth/refresh",
			"/api/lookup/issuers?q=mongo",
		]);

		refresh = 401;
		assertEquals(await search("mongo", new AbortController().signal), []);
		assertEquals(globalThis.location.href, "http://localhost/@theo/experience");
	} finally {
		globalThis.fetch = realFetch;
		if (realLocation) Object.defineProperty(globalThis, "location", realLocation);
		else delete (globalThis as { location?: unknown }).location;
	}
});

test("a certificate is a PDF, PNG or JPG between one byte and 10 MB", () => {
	assertEquals(credentialFileProblem({ name: "aws-cert.PDF", size: 2048 }), null);
	assertEquals(credentialFileProblem({ name: "scan.jpeg", size: 1 }), null);
	assertEquals(credentialFileProblem({ name: "scan.png", size: CREDENTIAL_MAX_BYTES }), null);
	assertEquals(credentialFileProblem({ name: "cert.docx", size: 10 }), "Attach a PDF, PNG or JPG.");
	assertEquals(
		credentialFileProblem({ name: "cert.pdf.exe", size: 10 }),
		"Attach a PDF, PNG or JPG.",
	);
	assertEquals(credentialFileProblem({ name: "empty.pdf", size: 0 }), "This file is empty.");
	assertEquals(
		credentialFileProblem({ name: "huge.pdf", size: CREDENTIAL_MAX_BYTES + 1 }),
		"Attach a file under 10 MB.",
	);
});
