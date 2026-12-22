import { assert, assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import {
	type CreateClickFacts,
	createClickRequest,
	createHref,
	type CreateRequest,
	createRequestOf,
	pageUnderCreate,
} from "./create-request.ts";

const ORIGIN = "https://projective.test";

// #region Addresses
test("every create address opens its own modal", () => {
	const cases: Array<[string, CreateRequest]> = [
		["/projects?create=1", { entity: "project" }],
		["/teams/create", { entity: "team" }],
		["/teams/create/", { entity: "team" }],
		["/businesses/create", { entity: "business" }],
		["/catalogue?create=1", { entity: "listing" }],
		["/catalogue?create=service", { entity: "listing", kind: "service" }],
		["/catalogue?create=product", { entity: "listing", kind: "product" }],
		["/catalogue?create=service:session", { entity: "listing", kind: "service", model: "Session" }],
		["/teams/lunar-studio/catalogue?create=1", { entity: "listing", team: "lunar-studio" }],
		// Older addresses, still in bookmarks and shared links.
		["/projects/create", { entity: "project" }],
		["/teams?create=1", { entity: "team" }],
		["/businesses?create=1", { entity: "business" }],
	];
	for (const [href, request] of cases) {
		assertEquals(createRequestOf(href), request, href);
		assertEquals(createRequestOf(`${ORIGIN}${href}`), request, `${href}, absolute`);
	}
});

test("a page that is not a create address opens nothing", () => {
	for (
		const href of [
			"/projects",
			"/projects?create=0",
			"/projects/prj-a1b2?create=1",
			"/catalogue",
			"/catalogue/lst-a1b2?create=1",
			"/teams",
			"/teams?create=0",
			"/teams/lunar-studio",
			"/teams/lunar-studio?create=1",
			"/businesses",
			"/home?create=1",
			"http://[",
		]
	) {
		assertEquals(createRequestOf(href), null, href);
	}
});

test("a request's fallback address asks for the same thing", () => {
	const requests: CreateRequest[] = [
		{ entity: "project" },
		{ entity: "team" },
		{ entity: "business" },
		{ entity: "listing" },
		{ entity: "listing", kind: "product" },
		{ entity: "listing", kind: "service", model: "Group Session", team: "lunar-studio" },
	];
	for (const request of requests) {
		assertEquals(createRequestOf(createHref(request)), request, createHref(request));
	}
});

test("a create address becomes the page beneath the modal, with everything else it said", () => {
	const cases: Array<[string, string]> = [
		["/projects?create=1", "/projects"],
		["/projects?q=logo&create=1#top", "/projects?q=logo#top"],
		["/catalogue?create=service&status=draft", "/catalogue?status=draft"],
		["/teams/create", "/teams"],
		["/teams/create/?tab=owned", "/teams?tab=owned"],
		["/teams?create=1", "/teams"],
		["/businesses/create", "/businesses"],
		["/projects/create", "/projects"],
		// Not a create address: left exactly as it was written.
		["/projects?q=a%20b", "/projects?q=a%20b"],
		["/teams/lunar-studio", "/teams/lunar-studio"],
	];
	for (const [href, page] of cases) {
		assertEquals(pageUnderCreate(href), page, href);
		assertEquals(createRequestOf(page), null, `${href}: a reload must not reopen the modal`);
	}
});
// #endregion

// #region Clicks
test("the host takes a plain press on this site's create link, and only that", () => {
	const plain: CreateClickFacts = {
		href: `${ORIGIN}/teams/create`,
		origin: ORIGIN,
		target: "",
		download: false,
		button: 0,
		modified: false,
		defaultPrevented: false,
	};
	assertEquals(createClickRequest(plain), { entity: "team" });
	assertEquals(createClickRequest({ ...plain, target: "_self" }), { entity: "team" });
	const left: Array<[string, Partial<CreateClickFacts>]> = [
		["a new-tab press", { modified: true }],
		["a middle click", { button: 1 }],
		["a link that names a tab", { target: "_blank" }],
		["a download", { download: true }],
		["a press something else handled", { defaultPrevented: true }],
		["another site", { href: "https://example.com/teams/create" }],
		["an address that does not parse", { href: "" }],
		["any other page", { href: `${ORIGIN}/teams` }],
	];
	for (const [what, change] of left) {
		assert(createClickRequest({ ...plain, ...change }) === null, `${what} should navigate`);
	}
});
// #endregion
