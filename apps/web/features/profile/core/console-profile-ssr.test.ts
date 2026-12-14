import { assert, assertEquals } from "@std/assert";
import type { ProfileEditModel, ProfileView } from "@projective/types/profile";
import { ProfileBackendService } from "@server/services/profile/ProfileBackendService.ts";
import { fail, ok } from "@server/services/ServiceResult.ts";
import { resolveConsoleProfile } from "./console-profile-ssr.ts";
import { ownerContextFor } from "./owner-ssr.ts";
import { test } from "@projective/testing";

// #region Stubs
/** The profile reads, answered from `profiles` (bare handle → facts) and `models` (bare handle). */
function stubReads(
	profiles: Record<string, Partial<ProfileView>>,
	models: Record<string, Partial<ProfileEditModel>>,
): () => void {
	const overview = ProfileBackendService.overview;
	const editModel = ProfileBackendService.editModel;
	const bareOf = (handle: string) => handle.replace(/^@+/, "").toLowerCase();
	ProfileBackendService.overview = (handle: string) => {
		const bare = bareOf(handle);
		const profile = profiles[bare];
		return Promise.resolve(
			profile
				? ok({ profile: { handle: `@${bare}`, ...profile } as ProfileView })
				: fail(404, { message: `No profile found for "${handle}".` }),
		);
	};
	ProfileBackendService.editModel = (handle: string) => {
		const model = models[bareOf(handle)];
		return Promise.resolve(
			model
				? ok({ model: model as ProfileEditModel })
				: fail(403, { message: "You can't edit this profile." }),
		);
	};
	return () => {
		ProfileBackendService.overview = overview;
		ProfileBackendService.editModel = editModel;
	};
}

const owned = { isOwner: true, follows: false };
const ctx = () => ({ req: new Request("http://localhost/teams/acme/profile"), state: {} });
// #endregion

test("a team's console Profile gets every owner block /@handle gives it, in Edit mode", async () => {
	const restore = stubReads(
		{ acme: { kind: "team", viewer: owned } },
		{ acme: { ownerType: "team", name: "Acme" } },
	);
	try {
		const data = await resolveConsoleProfile(ctx(), "acme");
		assert(data);
		assertEquals(data.owner.edit.handle, "@acme");
		assertEquals(data.owner.edit.preview, false);
		const page = ownerContextFor(data.profile, data.owner.model, {
			req: new Request("http://localhost/@acme"),
			preview: false,
		});
		// One owner rule, two hosts (Decision #715): the console narrows nothing.
		assertEquals(data.owner.edit.sections, page?.edit.sections);
		for (const block of ["showcase", "photo", "basics", "about", "headline", "story"]) {
			assert(data.owner.edit.sections.includes(block as never), block);
		}
		assertEquals(data.owner.model.name, "Acme");
		assertEquals(data.publicHref, "/@acme");
	} finally {
		restore();
	}
});

test("View as a visitor follows the same ?preview=1 flag as the page", async () => {
	const restore = stubReads(
		{ north: { kind: "business", viewer: owned } },
		{ north: { ownerType: "business", name: "North" } },
	);
	try {
		const data = await resolveConsoleProfile(
			{ req: new Request("http://localhost/businesses/north/profile?preview=1"), state: {} },
			"@north",
		);
		assert(data);
		assertEquals(data.owner.edit.preview, true);
	} finally {
		restore();
	}
});

test("no tab for a viewer the database does not name as the profile's manager", async () => {
	const restore = stubReads(
		{
			acme: { kind: "team", viewer: { isOwner: false, follows: false } },
			gone: { kind: "team", viewer: owned },
		},
		{ acme: { ownerType: "team" } },
	);
	try {
		assertEquals(await resolveConsoleProfile(ctx(), "acme"), null);
		// Owned, but the edit model is refused: nothing to edit with.
		assertEquals(await resolveConsoleProfile(ctx(), "gone"), null);
		// Unknown handle, and an empty one.
		assertEquals(await resolveConsoleProfile(ctx(), "nobody"), null);
		assertEquals(await resolveConsoleProfile(ctx(), "@"), null);
	} finally {
		restore();
	}
});

test("the page and the console share one owner rule", () => {
	const profile = { handle: "acme", kind: "team", viewer: owned } as ProfileView;
	const model = { ownerType: "team" } as ProfileEditModel;
	const req = new Request("http://localhost/@acme");
	const page = ownerContextFor(profile, model, { req, preview: true });
	assertEquals(page?.edit.handle, "@acme");
	assertEquals(page?.edit.preview, true);
	assertEquals(
		ownerContextFor({ ...profile, viewer: { isOwner: false, follows: false } }, model, {
			req,
			preview: false,
		}),
		null,
	);
});
