import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import type { LinkTransport, RawResponse } from "../files/link-fetch.ts";
import { highResFaviconUrl } from "../files/link-scan.ts";
import {
	directoryLogoUrl,
	isDirectoryDomain,
	lookupCall,
	lookupDirectory,
	toDirectoryOptions,
} from "./directory.ts";
import {
	directoryLogo,
	homePage,
	LOGO_RETRY_MS,
	type LogoSource,
	pngWidth,
	SHARP_LOGO_PX,
} from "./directory-logo.ts";

/**
 * The profile directories' server half (Decision #694): how a match's logo becomes a URL, how each
 * kind's rows become dialog options, which RPC each lookup calls, and how a logo is found once and
 * re-hosted — through fakes for the database, the store and the network, so nothing leaves the test.
 */

// #region Environment
const BASE = "https://db.example.test";

/** Run `fn` with a public storage base and the live path on, restoring the environment after. */
async function withEnv(fn: () => Promise<void> | void): Promise<void> {
	const before = {
		url: Deno.env.get("SUPABASE_PUBLIC_URL"),
		mocks: Deno.env.get("USE_MOCKS"),
		vite: Deno.env.get("VITE_USE_MOCKS"),
	};
	Deno.env.set("SUPABASE_PUBLIC_URL", BASE);
	Deno.env.set("USE_MOCKS", "false");
	Deno.env.delete("VITE_USE_MOCKS");
	try {
		await fn();
	} finally {
		const put = (k: string, v: string | undefined) =>
			v === undefined ? Deno.env.delete(k) : Deno.env.set(k, v);
		put("SUPABASE_PUBLIC_URL", before.url);
		put("USE_MOCKS", before.mocks);
		put("VITE_USE_MOCKS", before.vite);
	}
}

const stored = (path: string) => `${BASE}/storage/v1/object/public/public_assets/${path}`;
// #endregion

// #region Logo URLs
Deno.test("a directory domain is a bare lower-case host name", () => {
	for (const ok of ["bolton.ac.uk", "aws.amazon.com", "x-y.io"]) assert(isDirectoryDomain(ok), ok);
	for (
		const bad of ["localhost", "Bolton.ac.uk", "https://mit.edu", "a..b", "-x.com", "mit.edu/x", ""]
	) {
		assert(!isDirectoryDomain(bad), bad);
	}
});

Deno.test("a match's logo is the stored copy, else the same-origin logo route, else none", async () => {
	await withEnv(() => {
		assertEquals(
			directoryLogoUrl("platform/directory-logos/a.png", "mit.edu"),
			stored("platform/directory-logos/a.png"),
		);
		assertEquals(directoryLogoUrl(null, " Bolton.AC.uk "), "/api/lookup/logo/bolton.ac.uk");
		assertEquals(directoryLogoUrl(null, "not a domain"), undefined);
		assertEquals(directoryLogoUrl(null, null), undefined);
	});
});
// #endregion

// #region Rows → options
Deno.test("every kind's rows map to options with a middot-ready meta list", async () => {
	await withEnv(() => {
		assertEquals(
			toDirectoryOptions("universities", [
				{
					id: "u1",
					name: "University of Bolton",
					country: "United Kingdom",
					domain: "bolton.ac.uk",
					logo_path: null,
				},
				{ id: "u2", name: "Nowhere College", country: null, domain: null, logo_path: null },
			]),
			[
				{
					id: "u1",
					label: "University of Bolton",
					meta: ["United Kingdom"],
					logo: "/api/lookup/logo/bolton.ac.uk",
				},
				{ id: "u2", label: "Nowhere College", meta: [], logo: undefined },
			],
		);
		const [directory, business] = toDirectoryOptions("organizations", [
			{
				source: "directory",
				id: "o1",
				name: "Google",
				domain: "google.com",
				industry: "Technology",
				logo_path: "p/g.png",
				logo: null,
				slug: null,
			},
			{
				source: "business",
				id: "b1",
				name: "Atlas Studio",
				domain: null,
				industry: null,
				logo_path: null,
				logo: null,
				slug: "atlas",
			},
		]);
		assertEquals(directory, {
			id: "o1",
			label: "Google",
			meta: ["Technology"],
			logo: stored("p/g.png"),
			source: "directory",
		});
		assertEquals(business, {
			id: "b1",
			label: "Atlas Studio",
			meta: ["On Projective"],
			logo: undefined,
			source: "business",
		});
		assertEquals(
			toDirectoryOptions("issuers", [
				{
					id: "i1",
					name: "Coursera",
					domain: "coursera.org",
					category: "course_provider",
					logo_path: null,
				},
				{ id: "i2", name: "Odd", domain: "odd.example", category: "unknown", logo_path: null },
			]).map((o) => o.meta),
			[["Online courses"], []],
		);
		const [cert] = toDirectoryOptions("certifications", [
			{
				id: "c1",
				name: "MongoDB Associate Developer",
				issuer_id: "i9",
				issuer_name: "MongoDB",
				issuer_domain: "mongodb.com",
				logo_path: null,
			},
		]);
		assertEquals(cert.meta, ["MongoDB"]);
		assertEquals(cert.logo, "/api/lookup/logo/mongodb.com");
		assertEquals(cert.issuer, { id: "i9", name: "MongoDB", logo: "/api/lookup/logo/mongodb.com" });
		assertEquals(toDirectoryOptions("roles", [{ id: "t1", label: "Product Designer" }]), [
			{ id: "t1", label: "Product Designer", meta: [] },
		]);
	});
});
// #endregion

// #region Lookup
Deno.test("each kind calls its own lookup: eight for a typed query, the whole short list for none", () => {
	assertEquals(lookupCall("universities", { q: "bolton" }), {
		fn: "lookup_universities",
		args: { p_q: "bolton", p_limit: 8 },
	});
	assertEquals(lookupCall("organizations", { q: "g", limit: 5 }).fn, "lookup_organizations");
	assertEquals(lookupCall("issuers", { q: "" }), {
		fn: "lookup_cert_issuers",
		args: { p_q: "", p_limit: 20 },
	});
	assertEquals(lookupCall("certifications", { q: "dev" }).args, {
		p_q: "dev",
		p_issuer_id: null,
		p_limit: 8,
	});
	assertEquals(
		lookupCall("certifications", { q: "", issuer: "6c2f0e1e-0000-4000-8000-000000000000" }).args
			.p_issuer_id,
		"6c2f0e1e-0000-4000-8000-000000000000",
	);
	assertEquals(lookupCall("qualifications", { q: "bsc" }).args.p_kind, "qualification");
	assertEquals(lookupCall("fields", { q: "" }).args.p_kind, "field_of_study");
	assertEquals(lookupCall("roles", { q: "" }).args.p_kind, "role_title");
});

Deno.test("a guest is refused, and a query under the kind's minimum asks nothing", async () => {
	await withEnv(async () => {
		const guest = await lookupDirectory("universities", { q: "bolton" }, {
			userId: "",
			contextId: "",
			contextType: "personal",
		});
		assert(!guest.ok);
		assertEquals(guest.status, 401);
		const member = {
			userId: "u",
			contextId: "",
			contextType: "personal" as const,
			accessToken: "t",
		};
		const short = await lookupDirectory("universities", { q: "b" }, member);
		assert(short.ok);
		assertEquals(short.data, { kind: "universities", options: [] });
	});
});
// #endregion

// #region Logo resolution
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const image = (body: Uint8Array): RawResponse => ({
	status: 200,
	headers: new Headers({ "content-type": "image/png" }),
	body,
	truncated: false,
});
const missing: RawResponse = {
	status: 404,
	headers: new Headers(),
	body: new Uint8Array(),
	truncated: false,
};

/** Every host resolves to one public address; each URL answers what `responses` says, else refuses. */
function transport(responses: Record<string, RawResponse>, calls: string[] = []): LinkTransport {
	return {
		resolve: () => Promise.resolve(["93.184.216.34"]),
		request: (url) => {
			calls.push(url.href);
			const answer = responses[url.href];
			return answer ? Promise.resolve(answer) : Promise.reject(new Error("refused"));
		},
	};
}

const source = (row: Partial<LogoSource> | null) => () =>
	Promise.resolve(row ? { web_page: null, logo_path: null, logo_checked_at: null, ...row } : null);

Deno.test("a domain the directory does not name is never fetched", async () => {
	await withEnv(async () => {
		const calls: string[] = [];
		let recorded = false;
		const out = await directoryLogo("unknown.example", {
			source: source(null),
			record: () => Promise.resolve(void (recorded = true)),
			transport: transport({}, calls),
		});
		assertEquals(out, { status: "none" });
		assertEquals([calls.length, recorded], [0, false]);
		assertEquals(
			await directoryLogo("not a domain", { source: () => Promise.reject(new Error("asked")) }),
			{ status: "none" },
		);
	});
});

Deno.test("a stored logo is answered without a fetch, and a recent miss is not retried", async () => {
	await withEnv(async () => {
		const calls: string[] = [];
		assertEquals(
			await directoryLogo("mit.edu", {
				source: source({ logo_path: "platform/directory-logos/m.png" }),
				transport: transport({}, calls),
			}),
			{ status: "found", url: stored("platform/directory-logos/m.png") },
		);
		const now = Date.parse("2026-12-06T12:00:00Z");
		const yesterday = new Date(now - 24 * 60 * 60 * 1000).toISOString();
		assertEquals(
			await directoryLogo("mit.edu", {
				source: source({ logo_checked_at: yesterday }),
				now: () => now,
				transport: transport({}, calls),
			}),
			{ status: "none" },
		);
		assertEquals(calls, []);
		assert(LOGO_RETRY_MS > 24 * 60 * 60 * 1000);
	});
});

Deno.test("the favicon service is tried first, then the touch icon, and the first image is re-hosted", async () => {
	await withEnv(async () => {
		const calls: string[] = [];
		const stores: Array<{ path: string; mime: string }> = [];
		const records: Array<[string, string | null]> = [];
		const out = await directoryLogo("Bolton.ac.uk", {
			source: source({ web_page: "http://www.bolton.ac.uk/" }),
			record: (d, p) => Promise.resolve(void records.push([d, p])),
			store: (path, _bytes, mime) => Promise.resolve(stores.push({ path, mime }) > 0),
			transport: transport(
				{
					[highResFaviconUrl("bolton.ac.uk")]: missing,
					"https://www.bolton.ac.uk/apple-touch-icon.png": image(PNG),
				},
				calls,
			),
		});
		assertEquals(calls, [
			highResFaviconUrl("bolton.ac.uk"),
			"https://www.bolton.ac.uk/apple-touch-icon.png",
		]);
		assertEquals(stores.length, 1);
		assertStringIncludes(stores[0].path, "platform/directory-logos/");
		assertEquals(stores[0].mime, "image/png");
		assertEquals(records, [["bolton.ac.uk", stores[0].path]]);
		assertEquals(out, { status: "found", url: stored(stores[0].path) });
	});
});

/** A PNG whose header claims `width` × `width`: enough for the size read, and distinct per width. */
function pngOf(width: number): Uint8Array {
	const bytes = new Uint8Array(33);
	bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
	const view = new DataView(bytes.buffer);
	view.setUint32(16, width);
	view.setUint32(20, width);
	return bytes;
}

Deno.test("a PNG's width is read from its header; another format's is not", () => {
	assertEquals(pngWidth(pngOf(16)), 16);
	assertEquals(pngWidth(pngOf(180)), 180);
	assertEquals(pngWidth(PNG), null, "too short to hold a header");
	assertEquals(pngWidth(new Uint8Array([0xff, 0xd8, 0xff, ...new Array(30).fill(0)])), null);
	const noIhdr = pngOf(32);
	noIhdr[12] = 0x58;
	assertEquals(pngWidth(noIhdr), null);
});

Deno.test("a 16px favicon keeps the search going, and a larger touch icon is the one kept", async () => {
	await withEnv(async () => {
		const calls: string[] = [];
		const stores: Uint8Array[] = [];
		const out = await directoryLogo("cisco.com", {
			source: source({}),
			record: () => Promise.resolve(),
			store: (_path, bytes) => Promise.resolve(stores.push(bytes) > 0),
			transport: transport(
				{
					[highResFaviconUrl("cisco.com")]: image(pngOf(16)),
					"https://cisco.com/apple-touch-icon.png": image(pngOf(180)),
				},
				calls,
			),
		});
		assertEquals(calls, [highResFaviconUrl("cisco.com"), "https://cisco.com/apple-touch-icon.png"]);
		assertEquals(stores.map(pngWidth), [180]);
		assertEquals(out.status, "found");
		assert(SHARP_LOGO_PX > 16 && SHARP_LOGO_PX <= 128, "Google's 128px icon is sharp enough");
	});
});

Deno.test("with nothing larger, the widest small icon is still better than none", async () => {
	await withEnv(async () => {
		const stores: Uint8Array[] = [];
		const records: Array<[string, string | null]> = [];
		const out = await directoryLogo("bolton.ac.uk", {
			source: source({}),
			record: (d, p) => Promise.resolve(void records.push([d, p])),
			store: (_path, bytes) => Promise.resolve(stores.push(bytes) > 0),
			transport: transport({
				[highResFaviconUrl("bolton.ac.uk")]: image(pngOf(16)),
				"https://bolton.ac.uk/apple-touch-icon.png": missing,
				"https://bolton.ac.uk/": missing,
			}),
		});
		assertEquals(stores.map(pngWidth), [16]);
		assertEquals(records.length, 1);
		assertEquals(out.status, "found");
	});
});

Deno.test("a store that fails records nothing, so the next ask tries again", async () => {
	await withEnv(async () => {
		const records: Array<[string, string | null]> = [];
		const out = await directoryLogo("mit.edu", {
			source: source({}),
			record: (d, p) => Promise.resolve(void records.push([d, p])),
			store: () => Promise.resolve(false),
			transport: transport({ [highResFaviconUrl("mit.edu")]: image(pngOf(128)) }),
		});
		assertEquals(out, { status: "none" });
		assertEquals(records, []);
	});
});

Deno.test("no usable image records the miss and answers none", async () => {
	await withEnv(async () => {
		const records: Array<[string, string | null]> = [];
		const out = await directoryLogo("svg-only.example", {
			source: source({}),
			record: (d, p) => Promise.resolve(void records.push([d, p])),
			store: () => Promise.reject(new Error("nothing to store")),
			transport: transport({
				[highResFaviconUrl("svg-only.example")]: image(
					new TextEncoder().encode("<svg xmlns='x'/>"),
				),
			}),
		});
		assertEquals(out, { status: "none" });
		assertEquals(records, [["svg-only.example", null]]);
	});
});

Deno.test("one domain asked twice at once is resolved once, and a failing read is none", async () => {
	await withEnv(async () => {
		let reads = 0;
		const deps = {
			source: () => {
				reads++;
				return Promise.resolve({
					web_page: null,
					logo_path: "platform/directory-logos/s.png",
					logo_checked_at: null,
				});
			},
		};
		const [a, b] = await Promise.all([
			directoryLogo("stripe.com", deps),
			directoryLogo("stripe.com", deps),
		]);
		assertEquals(a, b);
		assertEquals(reads, 1);
		assertEquals(
			await directoryLogo("stripe.com", { source: () => Promise.reject(new Error("db down")) }),
			{ status: "none" },
		);
	});
});

Deno.test("the home page is the directory's own, upgraded to https, else the domain's root", () => {
	assertEquals(homePage("mit.edu", "http://web.mit.edu/"), "https://web.mit.edu/");
	assertEquals(homePage("mit.edu", null), "https://mit.edu/");
	assertEquals(homePage("mit.edu", "not a url"), "https://mit.edu/");
});
// #endregion
