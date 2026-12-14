import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { ANONYMOUS_READER, type ReadActor } from "../read-actor.ts";
import { ProfileBackendService } from "./ProfileBackendService.ts";
import {
	fetchPortfolio,
	fetchProfileView,
	type ProfileRpc,
	type RawProfile,
	setProfileRpcForTesting,
} from "./live-profile.ts";
import { test } from "@projective/testing";

/**
 * live-profile-cache_test — the guest's profile in its Q11 tier (D-16; Decision #341, ruling E1 Q11):
 * a guest's `org.get_profile_*` read is held under the ANONYMOUS tenant and shared by every guest,
 * while a signed-in viewer's read — which carries `viewer_is_owner`, `viewer_follows` and their own
 * seat's doors — is made afresh under their token every time and never meets that cache. And D-25:
 * the Reviews section takes the rating the page already holds instead of re-reading the profile.
 */

// #region Fakes
/** The owner's session. */
const OWNER: ReadActor = {
	userId: "00000000-0000-4000-8000-0000000000a1",
	contextId: "00000000-0000-4000-8000-0000000000a1",
	contextType: "personal",
	accessToken: "owner-token",
};

/** A signed-out caller whose cookie still names a user but carries no token. */
const EXPIRED: ReadActor = {
	userId: "00000000-0000-4000-8000-0000000000b2",
	contextId: "",
	contextType: "personal",
};

/** The profile document as the database answers it — to the owner, or to anyone else. */
function rawProfile(asOwner: boolean): RawProfile {
	return {
		owner_type: "user",
		owner_id: "00000000-0000-4000-8000-0000000000a1",
		kind: "freelancer",
		handle: "juno",
		name: "Juno Park",
		headline: "",
		bio: { text: "" },
		visibility: "public",
		city: null,
		country: null,
		timezone: null,
		language_names: [],
		languages: [],
		skills: [],
		avatar: null,
		banner: null,
		member_since: "2026-01-01T00:00:00Z",
		rating: { as_helper: { value: "4.80", count: 5 }, as_client: { value: 0, count: 0 } },
		verified: false,
		hire_intake: [],
		viewer_is_owner: asOwner,
		viewer_follows: false,
		followers: 3,
		following: 1,
		showcase: [],
		settings: null,
		completed_stages: 2,
		standing: null,
		architect: false,
		adornments: [],
		hours: null,
		free_consultation: false,
	};
}

/** The database: every call recorded as `token|fn` (`anon` for a guest's), answered per caller. */
function fakeDb(options: { failAnon?: boolean } = {}) {
	const calls: string[] = [];
	const rpc: ProfileRpc = (token, fn) => {
		calls.push(`${token ?? "anon"}|${fn}`);
		if (token === null && options.failAnon) {
			return Promise.resolve({
				data: null,
				error: { code: "57014", message: "statement timeout" },
			});
		}
		const data = fn === "get_profile_view"
			? rawProfile(token === OWNER.accessToken)
			: fn === "get_profile_reviews"
			? []
			: [];
		return Promise.resolve({ data, error: null });
	};
	setProfileRpcForTesting(rpc);
	const count = (prefix: string) => calls.filter((c) => c.startsWith(prefix)).length;
	return { calls, count };
}

async function isolated(run: () => Promise<void>): Promise<void> {
	try {
		await run();
	} finally {
		setProfileRpcForTesting(null);
	}
}
// #endregion

test("guest profile — every guest shares one anonymous read; it is never an owner's view", async () => {
	await isolated(async () => {
		const db = fakeDb();
		const first = await fetchProfileView("juno", ANONYMOUS_READER);
		const second = await fetchProfileView("juno", ANONYMOUS_READER);
		const third = await fetchProfileView("juno", EXPIRED);
		assertEquals(db.count("anon|get_profile_view"), 1, "three guests, one read");
		for (const view of [first, second, third]) assertStrictEquals(view?.viewer?.isOwner, false);
	});
});

test("guest profile — two actors: a signed-in viewer never receives the cached guest payload", async () => {
	await isolated(async () => {
		const db = fakeDb();
		// The guest's answer is cached first …
		assertStrictEquals((await fetchProfileView("juno", ANONYMOUS_READER))?.viewer?.isOwner, false);
		// … and the owner is still read as themselves, every time.
		const owner1 = await fetchProfileView("juno", OWNER);
		const owner2 = await fetchProfileView("juno", OWNER);
		assertStrictEquals(owner1?.viewer?.isOwner, true);
		assertStrictEquals(owner2?.viewer?.isOwner, true);
		assertEquals(
			db.count("owner-token|get_profile_view"),
			2,
			"a signed-in read is never served from the cache",
		);
		// … and the owner's answer never entered it: the next guest still gets the guest's view.
		assertStrictEquals((await fetchProfileView("juno", ANONYMOUS_READER))?.viewer?.isOwner, false);
		assertEquals(db.count("anon|get_profile_view"), 1);
	});
});

test("guest profile — the owner read first does not seed the guest cache", async () => {
	await isolated(async () => {
		const db = fakeDb();
		assertStrictEquals((await fetchProfileView("juno", OWNER))?.viewer?.isOwner, true);
		assertStrictEquals((await fetchProfileView("juno", ANONYMOUS_READER))?.viewer?.isOwner, false);
		assertEquals(db.count("anon|get_profile_view"), 1);
	});
});

test("guest profile — the section RPCs share the guest tier too", async () => {
	await isolated(async () => {
		const db = fakeDb();
		await fetchPortfolio("juno", ANONYMOUS_READER);
		await fetchPortfolio("juno", ANONYMOUS_READER);
		await fetchPortfolio("juno", OWNER);
		assertEquals(db.count("anon|get_profile_portfolio"), 1);
		assertEquals(db.count("owner-token|get_profile_portfolio"), 1);
	});
});

test("guest profile — a failed read is answered as unavailable and never stored", async () => {
	await isolated(async () => {
		const down = fakeDb({ failAnon: true });
		assertStrictEquals(await fetchProfileView("juno", ANONYMOUS_READER), undefined);
		assertStrictEquals(await fetchProfileView("juno", ANONYMOUS_READER), undefined);
		assertEquals(down.count("anon|get_profile_view"), 2, "the failure was not cached");
		const up = fakeDb();
		assert(await fetchProfileView("juno", ANONYMOUS_READER));
		assertEquals(up.count("anon|get_profile_view"), 1);
	});
});

test("D-25 — the Reviews section builds its summary from the rating the page holds", async () => {
	await isolated(async () => {
		const db = fakeDb();
		const held = (await fetchProfileView("juno", OWNER))!.rating;
		const res = await ProfileBackendService.tab("juno", "reviews", OWNER, held);
		assert(res.ok);
		assertEquals(res.data?.payload.reviewSummary?.asHelper, { value: 4.8, count: 5 });
		assertEquals(db.count("owner-token|get_profile_view"), 1, "the profile is not read again");

		const unheld = await ProfileBackendService.tab("juno", "reviews", OWNER);
		assert(unheld.ok);
		assertEquals(
			db.count("owner-token|get_profile_view"),
			2,
			"without it (the API read) it is read",
		);
	});
});
