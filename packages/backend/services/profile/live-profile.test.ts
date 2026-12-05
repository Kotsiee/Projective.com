import { assertEquals, assertStrictEquals } from "@std/assert";
import { ProfileViewSchema } from "@projective/types/profile";
import {
	mapProfileView,
	type RawProfile,
	type RawRoster,
	rosterOf,
	type RawPiece,
	standingFactorsOf,
	visibilityOf,
	workPieceOf,
} from "./live-profile.ts";

/**
 * live-profile_test — the profile document's mapping onto the `ProfileView` SSOT for a business
 * (BP1, Decision #244): the member-facing facts are the viewer's own seat's, a Message reaches the
 * owner, a buyer carries no Standing and no adornments — and for a team (Teams P1): the same facts
 * with the team console's doors, a Message that reaches the owner, its Standing with the factors
 * behind it, and a public roster row of role · since · two skills. A person grows none of the
 * workspace fields.
 */

// #region Fixtures
/** A raw `org.get_profile_view` document, as the RPC returns it for `kind`. */
function raw(overrides: Partial<RawProfile> = {}): RawProfile {
	return {
		owner_type: "business",
		owner_id: "00000000-0000-4000-8000-000000000001",
		kind: "business",
		handle: "atlaslabs",
		name: "Atlas Labs",
		headline: "",
		bio: { text: "We commission product work." },
		visibility: "public",
		city: "Lagos",
		country: "NG",
		timezone: "Africa/Lagos",
		language_names: [],
		languages: [],
		skills: [],
		avatar: null,
		banner: null,
		member_since: "2026-01-01T00:00:00Z",
		rating: { as_helper: { value: 0, count: 0 }, as_client: { value: "5.00", count: 1 } },
		verified: false,
		verification_stamp: "none",
		hire_intake: [],
		viewer_is_owner: false,
		viewer_follows: false,
		followers: 0,
		following: 0,
		showcase: [],
		settings: null,
		completed_stages: 0,
		standing: null,
		architect: false,
		adornments: [],
		hours: null,
		free_consultation: false,
		...overrides,
	};
}
// #endregion

// #region Business facts
Deno.test("mapProfileView — a business editor's facts: console + settings hrefs, the reason, the owner", () => {
	const view = mapProfileView(raw({
		visibility: "invite_only",
		viewer_is_owner: true,
		workspace: { hidden_reason: "invite_only", viewer_edits: true, viewer_settings: true },
		contact: { handle: "danielokafor", name: "Daniel Okafor" },
	}));
	assertEquals(view.workspace, {
		hiddenReason: "invite_only",
		consoleHref: "/businesses/atlaslabs",
		settingsHref: "/businesses/atlaslabs/settings",
	});
	assertEquals(view.messageTo, { handle: "@danielokafor", name: "Daniel Okafor" });
	assertStrictEquals(view.visibility, "private");
	assertStrictEquals(ProfileViewSchema.safeParse(view).success, true);
});

Deno.test("mapProfileView — a stranger on a business holds no doors and is told nothing", () => {
	const view = mapProfileView(raw({
		workspace: { hidden_reason: null, viewer_edits: false, viewer_settings: false },
		contact: { handle: "danielokafor", name: null },
	}));
	assertEquals(view.workspace, { hiddenReason: null, consoleHref: null, settingsHref: null });
	// A nameless owner is addressed by their handle.
	assertEquals(view.messageTo, { handle: "@danielokafor", name: "danielokafor" });
	assertStrictEquals(view.visibility, "public");
});

Deno.test("mapProfileView — an unknown hidden reason reads as none, a missing owner as no target", () => {
	const view = mapProfileView(raw({
		workspace: { hidden_reason: "suspended", viewer_edits: false, viewer_settings: true },
		contact: { handle: null, name: null },
	}));
	assertStrictEquals(view.workspace?.hiddenReason, null);
	assertStrictEquals(view.workspace?.settingsHref, "/businesses/atlaslabs/settings");
	assertStrictEquals(view.messageTo, undefined);
});

Deno.test("mapProfileView — a business carries no Standing and no adornments, whatever the read says", () => {
	const view = mapProfileView(raw({
		standing: { level: 3, label: "Trusted" },
		adornments: ["top_rated"],
		verified: true,
		verification_stamp: "corporate_verified",
	}));
	assertStrictEquals(view.stats.standing, null);
	assertEquals(view.adornments, []);
	assertStrictEquals(view.verificationStamp, "corporate_verified");
	assertEquals(view.rating.asClient, { value: 5, count: 1 });
});
// #endregion

// #region Team facts (Teams P1)
/** A raw team document — the seller arm of the same read. */
function teamRaw(overrides: Partial<RawProfile> = {}): RawProfile {
	return raw({
		owner_type: "team",
		kind: "team",
		handle: "northloop",
		name: "North Loop",
		rating: { as_helper: { value: "4.80", count: 1 }, as_client: { value: 0, count: 0 } },
		standing: { level: 1, label: "New" },
		...overrides,
	});
}

Deno.test("mapProfileView — a team editor's facts: Manage team + Settings hrefs and the reason", () => {
	const view = mapProfileView(teamRaw({
		viewer_is_owner: true,
		workspace: { hidden_reason: "draft", viewer_edits: true, viewer_settings: true },
		contact: { handle: "kwamemensah", name: "Kwame Mensah" },
	}));
	assertEquals(view.workspace, {
		hiddenReason: "draft",
		consoleHref: "/teams/northloop",
		settingsHref: "/teams/northloop/settings",
	});
	assertStrictEquals(ProfileViewSchema.safeParse(view).success, true);
});

Deno.test("mapProfileView — a team lead or member holds no doors; a stranger is told nothing", () => {
	const member = mapProfileView(teamRaw({
		workspace: { hidden_reason: "archived", viewer_edits: false, viewer_settings: false },
	}));
	assertEquals(member.workspace, {
		hiddenReason: "archived",
		consoleHref: null,
		settingsHref: null,
	});
	const stranger = mapProfileView(teamRaw({
		workspace: { hidden_reason: null, viewer_edits: false, viewer_settings: false },
	}));
	assertEquals(stranger.workspace, { hiddenReason: null, consoleHref: null, settingsHref: null });
});

Deno.test("mapProfileView — a team's Message reaches its owner; no owner on the read, no target", () => {
	// `dm-northloop` resolves nobody — a DM is person-to-person — so the owner is the recipient.
	const view = mapProfileView(
		teamRaw({ contact: { handle: "kwamemensah", name: "Kwame Mensah" } }),
	);
	assertEquals(view.messageTo, { handle: "@kwamemensah", name: "Kwame Mensah" });
	assertStrictEquals(mapProfileView(teamRaw({ contact: null })).messageTo, undefined);
	assertStrictEquals(mapProfileView(teamRaw()).messageTo, undefined);
});

Deno.test("mapProfileView — a team's and a business's invite_only read as private; a person's scale is its own", () => {
	assertStrictEquals(mapProfileView(raw({ visibility: "invite_only" })).visibility, "private");
	assertStrictEquals(mapProfileView(teamRaw({ visibility: "invite_only" })).visibility, "private");
	assertStrictEquals(mapProfileView(teamRaw({ visibility: "unlisted" })).visibility, "unlisted");
	assertStrictEquals(visibilityOf("private", "user"), "private");
	assertStrictEquals(visibilityOf("invite_only", "user"), "public");
});

Deno.test("mapProfileView — a team keeps its Standing, with the factors behind the rung", () => {
	const view = mapProfileView(teamRaw({
		standing: {
			level: 2,
			label: "Established",
			factors: {
				stages_completed: 8,
				completion_rate: "1.0000",
				on_time_rate: "0.7500",
				dispute_rate: "0.0000",
			},
		},
	}));
	assertEquals(view.stats.standing, {
		level: 2,
		label: "Established",
		factors: { stagesCompleted: 8, completionRate: 1, onTimeRate: 0.75, disputeRate: 0 },
	});
	assertStrictEquals(view.rating.asHelper?.count, 1);
	assertStrictEquals(ProfileViewSchema.safeParse(view).success, true);
});

Deno.test("standingFactorsOf — no row, or an unreadable figure, cites no factor at all", () => {
	assertStrictEquals(standingFactorsOf(undefined), undefined);
	assertStrictEquals(standingFactorsOf(null), undefined);
	assertStrictEquals(
		standingFactorsOf({
			stages_completed: 2,
			completion_rate: "x",
			on_time_rate: 1,
			dispute_rate: 0,
		}),
		undefined,
	);
	assertStrictEquals(
		standingFactorsOf({
			stages_completed: 2,
			completion_rate: 1.5,
			on_time_rate: 1,
			dispute_rate: 0,
		}),
		undefined,
	);
	const bare = mapProfileView(teamRaw({ standing: { level: 1, label: "New" } }));
	assertEquals(bare.stats.standing, { level: 1, label: "New" });
});
// #endregion

// #region Other kinds unchanged
Deno.test("mapProfileView — a freelancer grows no workspace facts and no message target", () => {
	const freelancer = mapProfileView(raw({
		owner_type: "user",
		kind: "freelancer",
		handle: "marisdelacroix",
		workspace: { hidden_reason: "draft", viewer_edits: true, viewer_settings: true },
		contact: { handle: "someone", name: "Someone" },
	}));
	assertStrictEquals(freelancer.workspace, undefined);
	assertStrictEquals(freelancer.messageTo, undefined);
});

Deno.test("mapProfileView — a freelancer's rung never carries the rates behind it", () => {
	const freelancer = mapProfileView(raw({
		owner_type: "user",
		kind: "freelancer",
		handle: "marisdelacroix",
		standing: {
			level: 2,
			label: "Established",
			factors: {
				stages_completed: 12,
				completion_rate: "1.0000",
				on_time_rate: "1.0000",
				dispute_rate: "0.0000",
			},
		},
	}));
	assertEquals(freelancer.stats.standing, { level: 2, label: "Established" });
});

Deno.test("standingFactorsOf — the efficiency terms' baseline flag and weighted figures (PM-WP5b)", () => {
	const base = {
		stages_completed: 8,
		completion_rate: "1.0000",
		on_time_rate: "0.7500",
		dispute_rate: "0.0000",
	};
	// Before PM-WP5b the read carried none of them: the factors read as before.
	assertEquals(standingFactorsOf(base), {
		stagesCompleted: 8,
		completionRate: 1,
		onTimeRate: 0.75,
		disputeRate: 0,
	});
	// Below the minimum history, with estimate accuracy weighted and load resilience not.
	assertEquals(standingFactorsOf({ ...base, on_time_measured: false, estimate_accuracy: null }), {
		stagesCompleted: 8,
		completionRate: 1,
		onTimeRate: 0.75,
		disputeRate: 0,
		onTimeMeasured: false,
		estimateAccuracy: null,
	});
	// A weighted figure arrives as numeric text; an unreadable one is dropped, never shown as 0.
	assertEquals(
		standingFactorsOf({
			...base,
			on_time_measured: true,
			estimate_accuracy: "0.8125",
			load_resilience: "x",
		}),
		{
			stagesCompleted: 8,
			completionRate: 1,
			onTimeRate: 0.75,
			disputeRate: 0,
			onTimeMeasured: true,
			estimateAccuracy: 0.8125,
		},
	);
});
// #endregion

// #region Roster
Deno.test("rosterOf — a business row carries since; a row without one carries none", () => {
	const doc: RawRoster = {
		departments: [],
		members: [
			{
				handle: "danielokafor",
				name: "Daniel Okafor",
				avatar: null,
				role: "CTO",
				since: "2026-02-19T14:14:10.589473+00:00",
				is_freelancer: false,
				departments: [],
			},
			{
				handle: "kwamemensah",
				name: null,
				avatar: null,
				role: null,
				is_freelancer: true,
				departments: [],
			},
		],
	};
	const { members } = rosterOf(doc);
	assertStrictEquals(members[0].since, "2026-02-19T14:14:10.589473+00:00");
	assertStrictEquals(members[0].role, "CTO");
	assertStrictEquals("since" in members[1], false);
	assertStrictEquals(members[1].role, "Member");
	assertStrictEquals(members[1].name, "kwamemensah");
	assertStrictEquals("skills" in members[0], false);
});

Deno.test("rosterOf — a team row carries its public role, since and at most two skill labels", () => {
	const doc: RawRoster = {
		departments: [],
		members: [
			{
				handle: "kwamemensah",
				name: "Kwame Mensah",
				avatar: null,
				role: "Owner",
				since: "2025-10-17T16:18:58.912969+00:00",
				skills: ["Deno", " Postgres ", "TypeScript", 7],
				is_freelancer: true,
				departments: [],
			},
			{
				handle: "tomaszwojcik",
				name: "Tomasz Wójcik",
				avatar: null,
				role: "Member",
				since: "2026-04-20T16:18:58.912969+00:00",
				skills: [],
				is_freelancer: true,
				departments: [],
			},
		],
	};
	const { members } = rosterOf(doc);
	assertEquals(members[0].skills, ["Deno", "Postgres"]);
	assertStrictEquals(members[0].role, "Owner");
	assertStrictEquals(members[0].since, "2025-10-17T16:18:58.912969+00:00");
	// No skills on record: the row carries no skills key, so nothing renders for it.
	assertStrictEquals("skills" in members[1], false);
});
// #endregion

// #region Portfolio pieces (Decision #688)
const STORAGE = "https://storage.example.test";

function withStorage<T>(run: () => T): T {
	const previous = Deno.env.get("SUPABASE_PUBLIC_URL");
	Deno.env.set("SUPABASE_PUBLIC_URL", STORAGE);
	try {
		return run();
	} finally {
		if (previous === undefined) Deno.env.delete("SUPABASE_PUBLIC_URL");
		else Deno.env.set("SUPABASE_PUBLIC_URL", previous);
	}
}

const still = (id: string) => ({
	id,
	bucket: "showcase",
	path: `u1/showcase/${id}/full.webp`,
	mime: "image/webp",
	width: 1600,
	height: 1000,
	variants: {
		md: { bucket: "showcase", path: `u1/showcase/${id}/md.webp`, width: 1280, height: 800 },
		lg: { bucket: "showcase", path: `u1/showcase/${id}/lg.webp`, width: 1600, height: 1000 },
	},
});
const clip = {
	id: "v1",
	bucket: "showcase",
	path: "u1/showcase/v1/full.mp4",
	mime: "video/mp4",
	width: 1920,
	height: 1080,
	variants: { md: { bucket: "showcase", path: "u1/showcase/v1/md.webp", width: 1280, height: 720 } },
};
const model = { id: "m1", bucket: "showcase", path: "u1/showcase/m1/model.glb", mime: "model/gltf-binary" };

const rawPiece = (over: Partial<RawPiece> = {}): RawPiece => ({
	id: "p1",
	title: "Lantern",
	client: null,
	category: "  ",
	description: null,
	is_public: true,
	created_at: "2026-11-02T10:00:00Z",
	cover: null,
	items: [
		{ kind: "video", position: 1, caption: null, media: clip, file_id: "v1" },
		{ kind: "model", position: 2, caption: " Turntable ", media: model, file_id: "m1" },
		{ kind: "image", position: 3, caption: null, media: still("i1") },
	],
	...over,
});

Deno.test("workPieceOf — items keep their order and kind; the first is the tile", () =>
	withStorage(() => {
		const piece = workPieceOf(rawPiece())!;
		assertEquals(piece.items.map((i) => i.kind), ["video", "model", "image"]);
		assertEquals(piece.media.kind, "video");
		assertEquals(piece.media.poster, `${STORAGE}/storage/v1/object/public/showcase/u1/showcase/v1/md.webp`);
		assertEquals(piece.items[1].aspect, 16 / 10);
		assertEquals(piece.items[1].src, `${STORAGE}/storage/v1/object/public/showcase/u1/showcase/m1/model.glb`);
		assertEquals(piece.items[1].caption, "Turntable");
		assertEquals(piece.items[1].fileId, "m1");
		assertEquals(piece.items[2].fileId, undefined);
		assertEquals(piece.category, "Work");
		assertEquals(piece.publishedAt, "2026-11-02T10:00:00Z");
		assertEquals(piece.cover, undefined);
	}));

Deno.test("workPieceOf — a still cover overrides the tile; the href is its largest tier", () =>
	withStorage(() => {
		const piece = workPieceOf(rawPiece({ cover: still("c1"), cover_file_id: "c1" }))!;
		assertEquals(piece.cover?.fileId, "c1");
		assertEquals(piece.media, piece.cover);
		assertEquals(piece.href, `${STORAGE}/storage/v1/object/public/showcase/u1/showcase/c1/lg.webp`);
		assertEquals(piece.items.length, 3);
	}));

Deno.test("workPieceOf — a model is never guessed from a mime, a video never drawn as a model", () =>
	withStorage(() => {
		const piece = workPieceOf(rawPiece({
			items: [
				{ kind: "image", media: model },
				{ kind: "model", media: clip },
			],
		}))!;
		assertEquals(piece.items.map((i) => i.kind), ["image", "video"]);
	}));

Deno.test("workPieceOf — nothing drawable is no piece", () =>
	withStorage(() => {
		assertEquals(workPieceOf(rawPiece({ items: [] })), null);
		assertEquals(workPieceOf(rawPiece({ items: [{ kind: "image", media: { junk: true } }] })), null);
	}));
// #endregion
