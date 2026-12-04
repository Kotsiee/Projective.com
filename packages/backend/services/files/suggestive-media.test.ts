import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import type { MediaRef } from "@projective/types/files";
import { ANONYMOUS_READER, type ReadActor } from "../read-actor.ts";
import {
	itemWithheldFrom,
	runForViewer,
	shownRef,
	shownRefs,
	stripSuggestive,
	viewerWithholdsSuggestive,
	viewerWithholdsSuggestiveNow,
	withholdsSuggestive,
	withoutSuggestive,
} from "./suggestive-media.ts";

/**
 * The viewer pass behind Decision #686: a picture with the suggestive mark is never shown to a viewer
 * under 18 by their STORED date of birth, on a read the database could not withhold it from itself (a
 * shared cache, an anonymous read). The age is the database's answer (`files.fn_withholds_suggestive`),
 * stubbed here; a guest is never asked, and an answer that does not come withholds.
 */

// #region Harness
function signedIn(userId: string): ReadActor {
	return { userId, contextId: "", contextType: "personal", accessToken: `token-${userId}` };
}

const ADULT = signedIn("adult");
const TEEN = signedIn("teen");
const UNKNOWN = signedIn("unknown");

/** `files.fn_withholds_suggestive()` per token: the teen is 16, the adult 30, the third unanswered. */
function lookupRecording() {
	const asked: string[] = [];
	const lookup = (token: string): Promise<boolean | null> => {
		asked.push(token);
		if (token === TEEN.accessToken) return Promise.resolve(true);
		if (token === ADULT.accessToken) return Promise.resolve(false);
		return Promise.resolve(null);
	};
	return { asked, lookup };
}

const MARKED: MediaRef = {
	id: "00000000-0000-4000-8000-0000000000f1",
	bucket: "showcase",
	path: "u/showcase/f1/full.webp",
	mime: "image/webp",
	variants: {},
	suggestive: true,
};
const PLAIN: MediaRef = {
	id: "00000000-0000-4000-8000-0000000000f2",
	bucket: "showcase",
	path: "u/showcase/f2/full.webp",
	mime: "image/webp",
	variants: {},
};
// #endregion

// #region The viewer
Deno.test("withholdsSuggestive — a viewer under 18 is withheld; an adult is not", async () => {
	const { lookup } = lookupRecording();
	assertEquals(await withholdsSuggestive(TEEN, lookup), true);
	assertEquals(await withholdsSuggestive(ADULT, lookup), false);
});

Deno.test("withholdsSuggestive — a guest is never asked, and is shown what an adult is (flag (a))", async () => {
	const { asked, lookup } = lookupRecording();
	assertEquals(await withholdsSuggestive(ANONYMOUS_READER, lookup), false);
	assertEquals(asked, []);
});

Deno.test("withholdsSuggestive — an age the database could not answer withholds (fail closed)", async () => {
	const { lookup } = lookupRecording();
	assertEquals(await withholdsSuggestive(UNKNOWN, lookup), true);
});

Deno.test("withholdsSuggestive — one actor is asked once", async () => {
	const { asked, lookup } = lookupRecording();
	const actor = signedIn("teen");
	await withholdsSuggestive(actor, lookup);
	await withholdsSuggestive(actor, lookup);
	assertEquals(asked, [actor.accessToken]);
});
// #endregion

// #region The request's viewer
Deno.test("viewerWithholdsSuggestive — no request, no viewer: nothing is withheld from nobody", async () => {
	assertEquals(await viewerWithholdsSuggestive(), false);
	assertEquals(viewerWithholdsSuggestiveNow(), false);
});

Deno.test("viewerWithholdsSuggestive — the request's viewer is read lazily and asked once", async () => {
	const { asked, lookup } = lookupRecording();
	let reads = 0;
	const actor = signedIn("teen");
	await runForViewer(() => {
		reads++;
		return actor;
	}, async () => {
		assertEquals(reads, 0);
		assertEquals(await viewerWithholdsSuggestive(), true);
		assertEquals(await viewerWithholdsSuggestive(), true);
		assertEquals(viewerWithholdsSuggestiveNow(), true);
	}, lookup);
	assertEquals(reads, 1);
	assertEquals(asked, [actor.accessToken]);
});

Deno.test("viewerWithholdsSuggestive — an adult viewer is shown marked pictures", async () => {
	const { lookup } = lookupRecording();
	await runForViewer(() => signedIn("adult"), async () => {
		assertEquals(await viewerWithholdsSuggestive(), false);
		assertEquals(viewerWithholdsSuggestiveNow(), false);
	}, lookup);
});

Deno.test("viewerWithholdsSuggestive — a viewer nobody could identify is withheld", async () => {
	const { lookup } = lookupRecording();
	await runForViewer(() => {
		throw new Error("no session");
	}, async () => {
		assertEquals(viewerWithholdsSuggestiveNow(), true);
		assertEquals(await viewerWithholdsSuggestive(), true);
	}, lookup);
});

Deno.test("viewerWithholdsSuggestiveNow — before the answer settles a signed-in viewer is withheld", async () => {
	const { lookup } = lookupRecording();
	await runForViewer(() => signedIn("adult"), async () => {
		// Asked synchronously first: the lookup starts, and until it answers the viewer is withheld.
		assertEquals(viewerWithholdsSuggestiveNow(), true);
		assertEquals(await viewerWithholdsSuggestive(), false);
		assertEquals(viewerWithholdsSuggestiveNow(), false);
	}, lookup);
});

Deno.test("viewerWithholdsSuggestiveNow — a guest is shown without a lookup", async () => {
	const { asked, lookup } = lookupRecording();
	await runForViewer(() => ANONYMOUS_READER, () => {
		assertEquals(viewerWithholdsSuggestiveNow(), false);
		return Promise.resolve();
	}, lookup);
	assertEquals(asked, []);
});

Deno.test("runForViewer — two requests keep their own viewers", async () => {
	const { lookup } = lookupRecording();
	const [teen, adult] = await Promise.all([
		runForViewer(() => signedIn("teen"), () => viewerWithholdsSuggestive(), lookup),
		runForViewer(() => signedIn("adult"), () => viewerWithholdsSuggestive(), lookup),
	]);
	assertEquals([teen, adult], [true, false]);
});
// #endregion

// #region The pass
Deno.test("shownRef / withoutSuggestive / shownRefs — a withheld viewer loses only the marked picture", () => {
	assertStrictEquals(shownRef(MARKED, false), MARKED);
	assertEquals(shownRef(MARKED, true), null);
	assertStrictEquals(shownRef(PLAIN, true), PLAIN);
	assertEquals(shownRef(null, true), null);

	assertEquals(withoutSuggestive([MARKED, PLAIN], true), [PLAIN]);
	assertEquals(withoutSuggestive([MARKED, PLAIN], false), [MARKED, PLAIN]);

	const refs = new Map([[MARKED.id, MARKED], [PLAIN.id, PLAIN]]);
	assertStrictEquals(shownRefs(refs, false), refs);
	assertEquals([...shownRefs(refs, true).keys()], [PLAIN.id]);
});

Deno.test("stripSuggestive — a marked reference reads as the database's absence for a withheld viewer", () => {
	const doc = {
		handle: "maris",
		avatar: MARKED,
		banner: PLAIN,
		showcase: [
			{ position: 1, alt: "Lingerie set", media: MARKED },
			{ position: 2, alt: "Logo", media: PLAIN },
		],
		gallery: [MARKED, PLAIN],
	};
	const stripped: unknown = stripSuggestive(doc);
	assertEquals(stripped, {
		handle: "maris",
		avatar: null,
		banner: PLAIN,
		showcase: [
			{ position: 1, alt: "Lingerie set", media: null },
			{ position: 2, alt: "Logo", media: PLAIN },
		],
		gallery: [PLAIN],
	});
	assert(!JSON.stringify(stripped).includes(MARKED.path));
	// The input is left as it was.
	assertStrictEquals(doc.avatar, MARKED);
	assertEquals(stripSuggestive(null), null);
});
// #endregion

// #region One stored picture
Deno.test("itemWithheldFrom — the per-picture door (the media proxy)", async () => {
	const asked: string[] = [];
	const lookup = (token: string, itemId: string) => {
		asked.push(`${token}:${itemId}`);
		return Promise.resolve(
			token === TEEN.accessToken ? true : token === ADULT.accessToken ? false : null,
		);
	};
	assertEquals(await itemWithheldFrom(TEEN, MARKED.id, lookup), true);
	assertEquals(await itemWithheldFrom(ADULT, MARKED.id, lookup), false);
	assertEquals(await itemWithheldFrom(UNKNOWN, MARKED.id, lookup), true);
	assertEquals(await itemWithheldFrom(ANONYMOUS_READER, MARKED.id, lookup), false);
	assertEquals(asked.length, 3);
});
// #endregion
