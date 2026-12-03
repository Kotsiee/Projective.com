import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { ArcCache, cacheKey, invalidatePrefix, tenantPrefix } from "../../core/cache.ts";
import { ProjectBackendService } from "./ProjectBackendService.ts";
import { findProjectSetup } from "./setup-fixtures.ts";
import { findMessagePage } from "./messages-fixtures.ts";
import { REPLY_REFUSAL_MESSAGE } from "./message-replies.ts";
import { buildStubCard, resetWriteStore, setupPatchFrom, writeOwnerOf } from "./write-store.ts";
import type { ReadActor } from "../read-actor.ts";
import {
	type CommitTicket,
	messageDeltaText,
	MessagePageSchema,
	normalizeMessageDelta,
	type SendProjectMessage,
	SETUP_VERSION_ORIGIN,
	ticketIncludesStage,
} from "@projective/types/projects";

/**
 * write-store_test — the properties the projects write path is only correct because of.
 *
 * Three of them cannot be established by reading the code. A stub that returns `ok()` and mutates
 * nothing passes every type-check and every route test, and fails the only question that matters
 * about a write — whether the change is still there on the next read. A cache that is never
 * invalidated is likewise invisible: the statement commits, the service answers `ok`, the row is
 * right, and the surface shows the old board. And an overlay keyed too loosely serves one viewer's
 * edits to another, which no single-actor test can see.
 *
 * So these tests exercise the write and then perform the READ, through the real fat service, rather
 * than asserting on the store's internals.
 */

// #region Fixtures
const SLUG = "prj-8mzxqqn6w8";
const CHANNEL = "general";

/** An acting identity. Distinct ids give distinct overlay buckets — the isolation under test. */
function actorOf(userId: string, contextId = ""): ReadActor {
	return { userId, contextId, contextType: "personal" };
}

const ALICE = actorOf("u-alice");
const BOB = actorOf("u-bob");

/** A send into the fixture channel — plain and not a reply unless overridden. */
function sendOf(text: string, overrides: Partial<SendProjectMessage> = {}): SendProjectMessage {
	return {
		projectId: SLUG,
		channelId: CHANNEL,
		text,
		delta: null,
		replyToId: null,
		attachmentIds: [],
		linkedFileIds: [],
		audio: null,
		...overrides,
	};
}

/** A minimal, valid commit payload against a real fixture stage. */
function commitOf(overrides: Partial<CommitTicket> = {}): CommitTicket {
	return {
		projectId: SLUG,
		clientId: "optimistic-1",
		title: "Audit the type ramp",
		description: "<p>Check every heading against the four registers.</p>",
		status: "backlog",
		stageId: "stage-0",
		priority: "normal",
		intensity: "standard",
		dueDate: null,
		ownerId: null,
		tasks: [],
		stages: [{
			stageId: "stage-0",
			name: "Discovery",
			order: 0,
			status: "active",
			required: true,
			brief: "",
			intensity: "standard",
			tasks: [],
			parallel: false,
			costCents: null,
			unitPriceCents: null,
		}],
		attachIds: [],
		detachIds: [],
		...overrides,
	};
}
// #endregion

// #region Cache invalidation
Deno.test("invalidatePrefix drops a tenant's entries and leaves every other tenant's alone", () => {
	const cache = new ArcCache<string>({ maxEntries: 32, ttlMs: 60_000 });
	const mine = { userId: "u-alice", contextId: "" };
	const theirs = { userId: "u-bob", contextId: "" };

	cache.set(cacheKey(mine, "projects.board", { slug: SLUG }), "mine-board");
	cache.set(cacheKey(mine, "projects.detail", { slug: SLUG }), "mine-detail");
	cache.set(cacheKey(theirs, "projects.board", { slug: SLUG }), "theirs-board");

	invalidatePrefix(cache as unknown as ArcCache<unknown>, tenantPrefix(mine));

	assertEquals(cache.get(cacheKey(mine, "projects.board", { slug: SLUG })), undefined);
	assertEquals(cache.get(cacheKey(mine, "projects.detail", { slug: SLUG })), undefined);
	assertEquals(cache.get(cacheKey(theirs, "projects.board", { slug: SLUG })), "theirs-board");
});

Deno.test("invalidatePrefix forgets the ghost too, so a re-set cannot shift the adaptation", () => {
	// A ghost is capacity evidence — "I evicted this and I may have been wrong". After an
	// invalidation that evidence describes a value that no longer exists, and letting the next `set`
	// of the same key act on it would move `p` on the strength of a key the cache was told to forget.
	const cache = new ArcCache<string>({ maxEntries: 2, ttlMs: 60_000 });
	const mine = { userId: "u-alice", contextId: "" };
	const a = cacheKey(mine, "n", { i: 1 });

	cache.set(a, "1");
	cache.set(cacheKey(mine, "n", { i: 2 }), "2");
	cache.set(cacheKey(mine, "n", { i: 3 }), "3");

	const before = cache.stats().p;
	invalidatePrefix(cache as unknown as ArcCache<unknown>, tenantPrefix(mine));
	cache.set(a, "1-again");
	assertEquals(cache.stats().p, before);
});
// #endregion

// #region Persistence — the acceptance criterion
Deno.test("a committed ticket is on the board the next read returns", async () => {
	resetWriteStore();
	const before = await ProjectBackendService.board({ projectId: SLUG, view: "stages" }, ALICE);
	const countBefore = before.data!.page.cards.length;

	const written = await ProjectBackendService.commitTicket(commitOf(), ALICE);
	assert(written.ok, written.message);
	const card = written.data!.card;

	const after = await ProjectBackendService.board({ projectId: SLUG, view: "stages" }, ALICE);
	assertEquals(after.data!.page.cards.length, countBefore + 1);
	assert(after.data!.page.cards.some((c) => c.id === card.id));
});

Deno.test("a committed ticket is given a server id, never the client's optimistic one", async () => {
	resetWriteStore();
	const written = await ProjectBackendService.commitTicket(
		commitOf({ clientId: "optimistic-42" }),
		ALICE,
	);
	assertNotEquals(written.data!.card.id, "optimistic-42");
});

Deno.test("a committed ticket's description and stage briefs are stored sanitised", async () => {
	resetWriteStore();
	const base = commitOf();
	const written = await ProjectBackendService.commitTicket(
		commitOf({
			description: '<p onclick="alert(1)">Done means <strong>shipped</strong></p>' +
				"<script>alert(1)</script><img src=x onerror=alert(1)>",
			stages: [{ ...base.stages[0], brief: '<p>Brief</p><iframe src="//evil"></iframe>' }],
		}),
		ALICE,
	);
	assert(written.ok, written.message);
	const board = await ProjectBackendService.board({ projectId: SLUG, view: "stages" }, ALICE);
	const card = board.data!.page.cards.find((c) => c.id === written.data!.card.id)!;
	assertEquals(card.description, "<p>Done means <strong>shipped</strong></p>");
	assertEquals(card.stages[0].brief, "<p>Brief</p>");
});

Deno.test("a moved ticket keeps its new column across a fresh board read", async () => {
	resetWriteStore();
	const board = await ProjectBackendService.board({ projectId: SLUG, view: "stages" }, ALICE);
	const target = board.data!.page.cards.find((c) =>
		c.status === "backlog" && ticketIncludesStage(c, "stage-1")
	)!;

	const moved = await ProjectBackendService.moveTicket({
		projectId: SLUG,
		ticketId: target.id,
		status: "todo",
		stageId: "stage-1",
		sortOrder: null,
	}, ALICE);
	assert(moved.ok, moved.message);

	const after = await ProjectBackendService.board({ projectId: SLUG, view: "stages" }, ALICE);
	const reread = after.data!.page.cards.find((c) => c.id === target.id)!;
	assertEquals(reread.status, "todo");
	assertEquals(reread.stageId, "stage-1");
});

Deno.test("the stub refuses work on an unheld ticket, mirroring the no-hold-no-work gate", async () => {
	// `trg_ticket_escrow_sync` raises PF402 on entering claimed / in_progress / in_review without a held
	// escrow (Decision #165); the stub answers the same refusal rather than moving the card.
	resetWriteStore();
	const board = await ProjectBackendService.board({ projectId: SLUG, view: "stages" }, ALICE);
	const target = board.data!.page.cards.find((c) => c.status === "backlog" && !c.escrowHeld)!;
	assertEquals(target.funding?.canStart, false);

	const refused = await ProjectBackendService.moveTicket({
		projectId: SLUG,
		ticketId: target.id,
		status: "in_progress",
		stageId: "stage-1",
		sortOrder: null,
	}, ALICE);
	assertEquals([refused.ok, refused.status, refused.errors?.status], [false, 402, "needs_funding"]);
});

Deno.test("a move applies sortOrder only in the backlog lane, mirroring the ordering guard", async () => {
	// `fn_ticket_ordering_guard` RAISES when `sort_order` changes while `status <> 'backlog'`. A stub
	// that reordered anyway would accept a drag that the database refuses the day the gate flips.
	resetWriteStore();
	const board = await ProjectBackendService.board({ projectId: SLUG, view: "stages" }, ALICE);
	const target = board.data!.page.cards.find((c) =>
		c.status === "backlog" && ticketIncludesStage(c, "stage-1")
	)!;

	const outside = await ProjectBackendService.moveTicket({
		projectId: SLUG,
		ticketId: target.id,
		status: "todo",
		stageId: "stage-1",
		sortOrder: 9,
	}, ALICE);
	assertEquals(outside.data!.card.sortOrder, target.sortOrder);

	const inside = await ProjectBackendService.moveTicket({
		projectId: SLUG,
		ticketId: target.id,
		status: "backlog",
		stageId: null,
		sortOrder: 9,
	}, ALICE);
	assertEquals(inside.data!.card.sortOrder, 9);
});

Deno.test("a saved configuration survives the next setup read and re-derives the ladder", async () => {
	resetWriteStore();
	const saved = await ProjectBackendService.updateProject(
		SLUG,
		{ title: "Monarch Design System v2", status: "draft", expectedUpdatedAt: SETUP_VERSION_ORIGIN },
		ALICE,
	);
	assert(saved.ok, saved.message);

	const reread = await ProjectBackendService.setup(SLUG, ALICE);
	assertEquals(reread.data!.setup.title, "Monarch Design System v2");
	// `publish` is a ladder row, so returning to draft must LOWER the percentage. An echoed payload
	// would have reported the old figure and the bar would disagree with the project.
	assert(reread.data!.setup.completeness < 100);
});

Deno.test("a save made from a stale copy is refused with the current version, never merged (ST1)", async () => {
	resetWriteStore();
	const read = await ProjectBackendService.setup(SLUG, ALICE);
	const version = read.data!.setup.updatedAt;

	// Two tabs read the same copy. The first save lands and moves the version on.
	const first = await ProjectBackendService.updateProject(
		SLUG,
		{ description: "<p>Tab one.</p>", expectedUpdatedAt: version },
		ALICE,
	);
	assert(first.ok, first.message);
	assertNotEquals(first.data!.setup.updatedAt, version);

	// The second still carries the version it was made from: refused, and told the current one.
	const second = await ProjectBackendService.updateProject(
		SLUG,
		{ description: "<p>Tab two.</p>", expectedUpdatedAt: version },
		ALICE,
	);
	assertEquals(second.status, 409);
	assertEquals(second.errors?.form, "stale_write");
	assertEquals(second.details?.current, first.data!.setup.updatedAt);
	const after = await ProjectBackendService.setup(SLUG, ALICE);
	assertEquals(after.data!.setup.description, "<p>Tab one.</p>");

	// One tab alone keeps saving: each save carries the version the last one returned.
	const next = await ProjectBackendService.updateProject(
		SLUG,
		{ description: "<p>Tab one, again.</p>", expectedUpdatedAt: first.data!.setup.updatedAt },
		ALICE,
	);
	assert(next.ok, next.message);
});

Deno.test("a save that names no version is refused 428, never accepted (ST1)", async () => {
	resetWriteStore();
	const unversioned = await ProjectBackendService.updateProject(
		SLUG,
		{ title: "Old client" },
		ALICE,
	);
	assertEquals(unversioned.status, 428);
	const read = await ProjectBackendService.setup(SLUG, ALICE);
	assertNotEquals(read.data!.setup.title, "Old client");
});

Deno.test("a saved title reaches the detail projection the sidebar renders", async () => {
	resetWriteStore();
	await ProjectBackendService.updateProject(
		SLUG,
		{ title: "Renamed", expectedUpdatedAt: SETUP_VERSION_ORIGIN },
		ALICE,
	);
	const detail = await ProjectBackendService.detail(SLUG, ALICE);
	assertEquals(detail.data!.detail.title, "Renamed");
});

Deno.test("archiving twice reports the instant of the first decision, not the second", async () => {
	resetWriteStore();
	const first = await ProjectBackendService.archiveProject(SLUG, {}, ALICE);
	const second = await ProjectBackendService.archiveProject(SLUG, {}, ALICE);
	assertEquals(second.data!.archivedAt, first.data!.archivedAt);
});
// #endregion

// #region Isolation
Deno.test("one viewer's stub writes are invisible to another", async () => {
	resetWriteStore();
	await ProjectBackendService.commitTicket(commitOf(), ALICE);

	const hers = await ProjectBackendService.board({ projectId: SLUG, view: "stages" }, ALICE);
	const his = await ProjectBackendService.board({ projectId: SLUG, view: "stages" }, BOB);
	assertEquals(hers.data!.page.cards.length, his.data!.page.cards.length + 1);
});

Deno.test("the overlay bucket key cannot be collided by two contexts of one user", () => {
	// The same person acting personally and acting as a team is reading two different feeds — the
	// distinction `ReadActor` exists to draw, and the one a single-field key would collapse.
	assertNotEquals(writeOwnerOf(actorOf("u", "team-a")), writeOwnerOf(actorOf("u", "team-b")));
});

Deno.test("a write is refused when nobody is signed in", async () => {
	resetWriteStore();
	const guest = actorOf("");
	const result = await ProjectBackendService.commitTicket(commitOf(), guest);
	assertEquals(result.ok, false);
	assertEquals(result.status, 401);
});
// #endregion

// #region Messages
Deno.test("a sent message lands on the latest page and not on an older cursor page", async () => {
	resetWriteStore();
	const sent = await ProjectBackendService.sendMessage(sendOf("Kicking off the audit."), ALICE);
	assert(sent.ok, sent.message);

	const latest = await ProjectBackendService.messages(
		{ projectId: SLUG, channelId: CHANNEL },
		ALICE,
	);
	assert(latest.data!.page.messages.some((m) => m.id === sent.data!.message.id));

	// A sent message postdates the whole channel, so folding it into a page fetched by the scroll-up
	// cursor would insert it into history it comes after — and the feed would render it twice.
	const older = await ProjectBackendService.messages(
		{ projectId: SLUG, channelId: CHANNEL, before: latest.data!.page.messages[0].id },
		ALICE,
	);
	assert(!older.data!.page.messages.some((m) => m.id === sent.data!.message.id));
});

Deno.test("a sent message is attributed to the viewer the corpus already knows", async () => {
	resetWriteStore();
	const sent = await ProjectBackendService.sendMessage(sendOf("Second note."), ALICE);

	const page = await ProjectBackendService.messages(
		{ projectId: SLUG, channelId: CHANNEL },
		ALICE,
	);
	const fixtureOwn = page.data!.page.messages.find((m) =>
		m.isOwn && m.id !== sent.data!.message.id
	);
	// Two faces on one person's messages inside a single conversation is what minting a second
	// identity here would produce.
	assertEquals(sent.data!.message.sender!.id, fixtureOwn!.sender!.id);
	assertEquals(sent.data!.message.sender!.avatar, fixtureOwn!.sender!.avatar);
});

Deno.test("the channel fixtures carry formatting that spells its text and quotes of their own channel", () => {
	const latest = findMessagePage({ projectId: SLUG, channelId: CHANNEL })!;
	// The page the route serialises must satisfy the SSOT — a quote over its bounds or a Delta the
	// schema rejects fails here rather than in a browser.
	MessagePageSchema.parse(latest);

	const formatted = latest.messages.filter((m) => m.delta !== null);
	assert(formatted.length >= 3);
	for (const m of formatted) assertEquals(messageDeltaText(m.delta!), m.text);

	const replies = latest.messages.filter((m) => m.replyTo !== null);
	assertEquals(replies.length, 3);
	for (const reply of replies) {
		const original = latest.messages.find((m) => m.id === reply.replyTo!.id);
		assert(original, "a quote names a message of the same channel");
		assertEquals(reply.replyTo!.isOwn, original.isOwn);
	}
	assert(replies.some((m) => m.replyTo!.isOwn), "one reply quotes the viewer's own message");
	assert(latest.pinned.some((m) => m.replyTo !== null), "the pinned banner keeps its quote");
});

Deno.test("a stub reply quotes a message of its own channel and refuses any other", async () => {
	resetWriteStore();
	const corpus = findMessagePage({ projectId: SLUG, channelId: CHANNEL })!.messages;
	const memo = corpus.find((m) => m.isOwn && m.audio !== null)!;

	const reply = await ProjectBackendService.sendMessage(
		sendOf("Booked for Thursday.", { replyToId: memo.id }),
		ALICE,
	);
	assert(reply.ok, reply.message);
	// A text-less original is labelled by what it carried, so its quote is not an empty line.
	assertEquals(reply.data!.message.replyTo, {
		id: memo.id,
		senderName: memo.sender!.name,
		isOwn: true,
		excerpt: "",
		media: "audio",
		available: true,
	});

	// The viewer's own sent message is quotable — it is on the page the composer shows.
	const followUp = await ProjectBackendService.sendMessage(
		sendOf("Moved to Friday.", { replyToId: reply.data!.message.id }),
		ALICE,
	);
	assert(followUp.ok, followUp.message);
	assertEquals(followUp.data!.message.replyTo!.excerpt, "Booked for Thursday.");

	// A system notice has no author to answer; another channel's message is outside the room; an
	// unknown id names nothing. One refusal for all three, on the field, in the trigger's own words.
	const notice = corpus.find((m) => m.type === "system")!;
	const elsewhere = findMessagePage({ projectId: SLUG, channelId: "design" })!.messages.at(-1)!;
	for (const replyToId of [notice.id, elsewhere.id, `${CHANNEL}-m-9999`]) {
		const refused = await ProjectBackendService.sendMessage(
			sendOf("Lost quote.", { replyToId }),
			ALICE,
		);
		assertEquals(refused.ok, false);
		assertEquals(refused.status, 422);
		assertEquals(refused.message, REPLY_REFUSAL_MESSAGE);
		assertEquals(refused.errors?.replyToId, "not_allowed");
	}

	// The Delta rides along only while it spells the text.
	const bold = normalizeMessageDelta([{ insert: "Locked.", attributes: { bold: true } }]);
	const formatted = await ProjectBackendService.sendMessage(
		sendOf("Locked.", { delta: bold }),
		ALICE,
	);
	assertEquals(formatted.data!.message.delta, bold);
});
// #endregion

// #region Derivation
Deno.test("a ticket's cost comes from the stage's rate, never from the payload", () => {
	// `stage-0` is priced at 40000 minor units in the corpus. A payload claiming otherwise must not
	// move the figure: a price the client sent is a price the client chose (Decision #64).
	const board = findProjectSetup(SLUG)!;
	assert(board.stages.length > 0);

	const card = buildStubCard(
		commitOf({
			stages: [{
				stageId: "stage-0",
				name: "Discovery",
				order: 0,
				status: "active",
				required: true,
				brief: "",
				intensity: "standard",
				tasks: [],
				parallel: false,
				costCents: 1,
				unitPriceCents: 1,
			}],
		}),
		[{
			id: "stage-0",
			slug: "stg-a1b2c3d4e5",
			name: "Discovery",
			order: 0,
			status: "active",
			display: { status: "in_progress", blocked: false },
			locked: false,
			description: "",
			unitPriceCents: 40_000,
			members: [],
			ticketCount: 0,
			funding: null,
			assignmentMode: "open_pull",
			maxConcurrentIntensity: null,
			chainReaction: true,
			startAt: null,
			endAt: null,
			dependsOnStageId: null,
			waitingFor: null,
			opensAt: null,
		}],
		undefined,
		"ticket-1",
		Date.parse("2026-08-31T12:00:00Z"),
	);

	assertEquals(card.budgetCents, 40_000);
	assertEquals(card.stages[0].unitPriceCents, 40_000);
});

Deno.test("intensity moves the cost on the price scale and the capacity on the W_i scale", () => {
	const stage = {
		id: "stage-0",
		slug: "stg-a1b2c3d4e5",
		name: "Discovery",
		order: 0,
		status: "active" as const,
		display: { status: "in_progress" as const, blocked: false },
		locked: false,
		description: "",
		unitPriceCents: 40_000,
		members: [],
		ticketCount: 0,
		funding: null,
		assignmentMode: "open_pull" as const,
		maxConcurrentIntensity: null,
		chainReaction: true,
		startAt: null,
		endAt: null,
		dependsOnStageId: null,
		waitingFor: null,
		opensAt: null,
	};
	const at = Date.parse("2026-08-31T12:00:00Z");
	const ref = {
		stageId: "stage-0",
		name: "Discovery",
		order: 0,
		status: "active" as const,
		required: true,
		brief: "",
		tasks: [],
		parallel: false,
		costCents: null,
		unitPriceCents: null,
	};

	const standard = buildStubCard(
		commitOf({ intensity: "standard", stages: [{ ...ref, intensity: "standard" }] }),
		[stage],
		undefined,
		"t-standard",
		at,
	);
	const high = buildStubCard(
		commitOf({ intensity: "high", stages: [{ ...ref, intensity: "high" }] }),
		[stage],
		undefined,
		"t-high",
		at,
	);

	assertEquals(standard.budgetCents, 40_000);
	assertEquals(high.budgetCents, 60_000);
	// One choice, two scales (PRODUCT_SPEC §The Weighting Engine): High is 1.5× the price and 2× the
	// capacity.
	assertEquals(standard.workload, 1);
	assertEquals(high.workload, 2);
});

Deno.test("a stage sold at one fixed intensity holds the ticket to its intensity and price", () => {
	const fixed = {
		id: "stage-f",
		slug: "stg-f1f2f3f4f5",
		name: "Logo",
		order: 0,
		status: "active" as const,
		display: { status: "in_progress" as const, blocked: false },
		locked: false,
		description: "",
		unitPriceCents: 50_000,
		members: [],
		ticketCount: 0,
		funding: null,
		assignmentMode: "open_pull" as const,
		maxConcurrentIntensity: null,
		chainReaction: true,
		startAt: null,
		endAt: null,
		dependsOnStageId: null,
		waitingFor: null,
		opensAt: null,
		defaultIntensity: "high" as const,
		intensityLocked: true,
	};
	const card = buildStubCard(
		commitOf({
			intensity: "low",
			dueDate: null,
			stages: [{
				stageId: "stage-f",
				name: "Logo",
				order: 0,
				status: "active" as const,
				required: true,
				brief: "",
				tasks: [],
				parallel: false,
				intensity: "low",
				dueAt: "2026-12-02",
				costCents: null,
				unitPriceCents: null,
			}],
		}),
		[fixed],
		undefined,
		"t-fixed",
		Date.parse("2026-08-31T12:00:00Z"),
	);
	assertEquals(card.stages[0].intensity, "high");
	assertEquals(card.budgetCents, 50_000);
	assertEquals(card.workload, 2);
	assertEquals(card.dueDate, "2026-12-02");
});

Deno.test("an unpriced ticket reports null, never zero", () => {
	// An unknown price and a free ticket are different facts, and a footer that renders `$0` for the
	// first has answered a question nobody asked it.
	const card = buildStubCard(
		commitOf({ stages: [] }),
		[],
		undefined,
		"t-unpriced",
		Date.now(),
	);
	assertEquals(card.budgetCents, null);
	assertEquals(card.budgetLabel, null);
});

Deno.test("committing never invents escrow", async () => {
	resetWriteStore();
	const written = await ProjectBackendService.commitTicket(commitOf(), ALICE);
	assertEquals(written.data!.card.escrowHeld, false);
	assertEquals(written.data!.card.claimed, false);
	assertEquals(written.data!.card.payments.length, 0);
});
// #endregion

// #region Setup patch reconciliation
Deno.test("setupPatchFrom creates and updates stages by id, and keeps the ones it omits", () => {
	const base = findProjectSetup(SLUG)!;
	const keep = base.stages[0];

	const patch = setupPatchFrom({
		stages: [
			{ id: keep.id, unitPriceCents: 99_900 },
			{ name: "A brand new stage" },
		],
	}, base);

	// A PATCH never removes a stage, as the live reconcile does not: the omitted ones follow.
	assertEquals(patch.stages!.length, base.stages.length + 1);
	assertEquals(patch.stages!.slice(2).map((s) => s.id), base.stages.slice(1).map((s) => s.id));
	// An UPDATE merges over the base row: a section that sends only a price must not blank the scope
	// prose beside it.
	assertEquals(patch.stages![0].id, keep.id);
	assertEquals(patch.stages![0].name, keep.name);
	assertEquals(patch.stages![0].unitPriceCents, 99_900);
	// A CREATE gets a minted id, never the caller's absent one.
	assertNotEquals(patch.stages![1].id, "");
	assertEquals(patch.stages![1].name, "A brand new stage");
	assert(base.stages.length > 2);
});

Deno.test("a minted stage id is never reused after a removal", () => {
	const base = findProjectSetup(SLUG)!;
	const first = setupPatchFrom({ stages: [{ name: "One" }] }, base);
	const second = setupPatchFrom({ stages: [{ name: "Two" }] }, base);
	// Naming a stage after its index would hand the second stage the first one's id, and every ticket
	// pointing at the old one would silently follow the new one instead.
	assertNotEquals(first.stages![0].id, second.stages![0].id);
});

Deno.test("setupPatchFrom carries only the fields the payload actually sent", () => {
	const base = findProjectSetup(SLUG)!;
	const patch = setupPatchFrom({ title: "Only the title" }, base);
	assertEquals(patch.title, "Only the title");
	assertEquals(patch.stages, undefined);
	assertEquals(patch.rules, undefined);
	assertEquals(patch.budget, undefined);
});
// #endregion
