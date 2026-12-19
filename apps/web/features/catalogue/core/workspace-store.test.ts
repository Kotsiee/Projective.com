import { assert, assertEquals } from "@std/assert";
import {
	type ListingDetail,
	ListingDetailSchema,
	type ListingMediaSlot,
	type UpdateListingInput,
	UpdateListingInputSchema,
	WORKSPACE_DEFAULTS,
} from "../types/catalogue-types.ts";
import type { CatalogueResult } from "../types/results.ts";
import {
	activeSectionOf,
	beaconFlush,
	buildPatch,
	diffFields,
	isOwnBump,
	nextSaveState,
	nextWorkspaceUrl,
	readinessSentence,
	reconcileDraft,
	saveLabel,
	type SaveState,
	workspacePanelOf,
} from "./workspace-model.ts";
import {
	autoSaveEnabled,
	configureWorkspace,
	conflictCopy,
	draft,
	edit,
	flush,
	flushBeacon,
	heldIntake,
	holdsUnsavedEdits,
	hydrateWorkspace,
	markBodyPage,
	notice,
	overwriteWithMine,
	reloadTheirs,
	removeMedia,
	requestStatus,
	resetWorkspace,
	retry,
	saved,
	saveFieldErrors,
	saveIntake,
	saveState,
	setAutoSave,
	setWorkspaceUrl,
	startWorkspaceSync,
	UPDATE_URL,
	type WorkspaceTransport,
	workspaceUrl,
} from "./workspace-store.ts";
import { test } from "@projective/testing";

// #region Fixtures
const T0 = "2026-10-14T09:00:00.000Z";
const T1 = "2026-10-14T09:00:05.000Z";
const T2 = "2026-10-14T09:00:09.000Z";

function listing(overrides: Record<string, unknown> = {}): ListingDetail {
	return ListingDetailSchema.parse({
		id: "svc-23456789ab",
		ownerId: "maris",
		kind: "service",
		serviceType: "One-Off",
		title: "Brand identity sprint",
		category: "",
		status: "draft",
		currency: "GBP",
		cover: null,
		price: { mode: "fixed", display: "£1,200" },
		metrics: {
			views: 0,
			orders: 0,
			revenue: 0,
			revenueLabel: "£0",
			avgRating: 0,
			ratingCount: 0,
			trend: [],
		},
		updatedAt: T0,
		updatedLabel: "Edited today",
		promoted: false,
		needsAttention: false,
		owner: { handle: "maris", name: "Maris Okafor", avatar: "", kind: "freelancer" },
		description: "<p>Logo, palette and type.</p>",
		descriptionText: "Logo, palette and type.",
		media: [],
		skills: [],
		tags: ["branding"],
		pricing: {
			amount: 1200,
			ticketPrice: null,
			sessionPrice: null,
			seatsPerSession: null,
			freeRevisions: null,
			extraRevisionPrice: null,
		},
		delivery: "",
		createCategory: null,
		offer: { archetype: "one_off", milestones: [], turnaroundDays: null, scope: [], teamRoles: [] },
		seo: { seoTitle: "", seoDescription: "" },
		availabilityBinding: null,
		collections: [],
		...overrides,
	});
}

function slot(position: number, kind: "image" | "video" = "image"): ListingMediaSlot {
	return {
		position,
		kind,
		fileId: crypto.randomUUID(),
		thumb: `/t/${position}.webp`,
		src: `/s/${position}`,
		alt: "",
	};
}

const okListing = (l: ListingDetail): CatalogueResult<{ listing: ListingDetail }> => ({
	ok: true,
	data: { listing: l },
});

const STALE: CatalogueResult<{ listing: ListingDetail }> = {
	ok: false,
	message: "This listing changed in another tab.",
	details: { current: T1 },
};

/** A transport whose answers the test scripts, recording every call. */
function fakeTransport(server: { listing: ListingDetail }) {
	const updates: UpdateListingInput[] = [];
	const showcases: Array<Array<{ position: number; fileId: string; alt: string }>> = [];
	let nextUpdate: Array<CatalogueResult<{ listing: ListingDetail }> | null> = [];
	const transport: WorkspaceTransport = {
		update(patch) {
			updates.push(patch);
			const scripted = nextUpdate.shift();
			if (scripted) return Promise.resolve(scripted);
			if (patch.expectedUpdatedAt !== server.listing.updatedAt) return Promise.resolve(STALE);
			const { id: _id, expectedUpdatedAt: _at, ...fields } = patch;
			server.listing = { ...server.listing, ...fields, updatedAt: T2 };
			return Promise.resolve(okListing(server.listing));
		},
		detail: () => Promise.resolve(okListing(server.listing)),
		setStatus: () => Promise.resolve(okListing(server.listing)),
		applyMedia: () => Promise.resolve({ ok: true, data: server.listing.media }),
		reorderMedia: () => Promise.resolve({ ok: true, data: server.listing.media }),
		saveShowcase(_id, slots) {
			showcases.push(slots);
			const kept = slots.map((k) => {
				const found = server.listing.media.find((m) => m.fileId === k.fileId);
				return { ...found!, position: k.position, alt: k.alt };
			});
			server.listing = { ...server.listing, media: kept, updatedAt: T1 };
			return Promise.resolve({ ok: true, data: kept });
		},
	};
	return {
		transport,
		updates,
		showcases,
		script: (...results: Array<CatalogueResult<{ listing: ListingDetail }> | null>) => {
			nextUpdate = results;
		},
	};
}

/** Timers that only fire when the test says so. */
function manualClock() {
	const timers = new Map<number, () => void>();
	let id = 0;
	return {
		now: () => 1_000,
		set(run: () => void) {
			timers.set(++id, run);
			return id;
		},
		clear(handle: number) {
			timers.delete(handle);
		},
		fire() {
			const runs = [...timers.values()];
			timers.clear();
			runs.forEach((run) => run());
		},
		get pending() {
			return timers.size;
		},
	};
}

function setup(initial = listing()) {
	resetWorkspace();
	const server = { listing: initial };
	const fake = fakeTransport(server);
	const clock = manualClock();
	configureWorkspace({ transport: fake.transport, clock });
	hydrateWorkspace(initial, WORKSPACE_DEFAULTS);
	return { server, fake, clock };
}
// #endregion

// #region Dirty diffing
test("diffFields: nothing is dirty until a patch field differs", () => {
	const base = listing();
	assertEquals(diffFields(base, base), []);
	assertEquals(diffFields(base, { ...base, title: "Brand sprint" }), ["title"]);
	assertEquals(diffFields(base, { ...base, status: "published", updatedAt: T2 }), []);
});

test("diffFields: object fields compare by value, not key order", () => {
	const base = listing();
	const reordered = { ...base, seo: { seoDescription: "", seoTitle: "" } };
	assertEquals(diffFields(base, reordered), []);
	assertEquals(diffFields(base, { ...base, seo: { seoTitle: "Logos", seoDescription: "" } }), [
		"seo",
	]);
	assertEquals(diffFields(base, { ...base, tags: ["branding", "logo"] }), ["tags"]);
});
// #endregion

// #region Section patches
test("buildPatch sends every field of each dirty section and nothing else", () => {
	const base = listing();
	const seoOnly = { ...base, seo: { seoTitle: "Logo design", seoDescription: "" } };
	const patch = buildPatch(seoOnly, diffFields(base, seoOnly), T0);
	assertEquals(Object.keys(patch).sort(), ["expectedUpdatedAt", "id", "seo", "tags"]);
	assertEquals(patch.expectedUpdatedAt, T0);

	const titled = { ...base, title: "Logo sprint" };
	const basics = buildPatch(titled, diffFields(base, titled), T0);
	assertEquals(Object.keys(basics).sort(), [
		"createCategory",
		"description",
		"expectedUpdatedAt",
		"id",
		"serviceType",
		"skills",
		"title",
	]);
	assertEquals(UpdateListingInputSchema.safeParse(basics).success, true);
});

test("buildPatch leaves the delivery model off a product", () => {
	const product = listing({
		id: "prd-23456789ab",
		kind: "product",
		serviceType: null,
		offer: {
			archetype: "product",
			format: "download",
			licence: "personal",
			attributionRequired: false,
			attachments: [],
		},
	});
	const edited = { ...product, title: "Icon pack" };
	const patch = buildPatch(edited, diffFields(product, edited), T0);
	assertEquals("serviceType" in patch, false);
	assertEquals(patch.title, "Icon pack");
});

test("reconcileDraft adopts what the server normalised and keeps later edits", () => {
	const base = listing();
	const typed = { ...base, tags: ["branding", " logo "], title: "Logo sprint" };
	const sent = buildPatch(typed, diffFields(base, typed), T0);
	const server = { ...typed, tags: ["branding", "logo"], updatedAt: T2 };
	const editedSince = { ...typed, title: "Logo sprint, fast" };
	const next = reconcileDraft(editedSince, sent, server, base);
	assertEquals(next.tags, ["branding", "logo"]);
	assertEquals(next.title, "Logo sprint, fast");
	assertEquals(next.updatedAt, T2);
});

test("reconcileDraft takes a field the server re-derived when the seller left it alone", () => {
	const base = listing();
	const typed = { ...base, serviceType: "Session" as const };
	const sent = buildPatch(typed, diffFields(base, typed), T0);
	const offer = {
		archetype: "session",
		minutes: 60,
		count: 1,
		meetingProvider: null,
		plan: [],
		rolling: false,
	};
	const server = ListingDetailSchema.parse({ ...typed, offer, updatedAt: T2 });
	assertEquals(reconcileDraft(typed, sent, server, base).offer, server.offer);
	const editedOffer = { ...typed, tags: ["mine"] };
	assertEquals(reconcileDraft(editedOffer, sent, server, base).tags, ["mine"]);
});
// #endregion

// #region Save state transitions
test("nextSaveState: edits, saves, failures and conflicts", () => {
	const step = (
		from: SaveState,
		type: "edited" | "started" | "failed" | "conflicted" | "reloaded",
	) => nextSaveState(from, { type });
	assertEquals(step("saved", "edited"), "dirty");
	assertEquals(step("dirty", "started"), "saving");
	assertEquals(step("saving", "edited"), "saving");
	assertEquals(nextSaveState("saving", { type: "succeeded", dirty: false }), "saved");
	assertEquals(nextSaveState("saving", { type: "succeeded", dirty: true }), "dirty");
	assertEquals(step("saving", "failed"), "error");
	assertEquals(step("error", "edited"), "dirty");
	assertEquals(step("saving", "conflicted"), "conflict");
	assertEquals(step("conflict", "edited"), "conflict");
	assertEquals(step("conflict", "reloaded"), "saved");
});

test("isOwnBump: only fields this tab saved or beaconed count as ours", () => {
	const base = listing();
	const bumped = { ...base, updatedAt: T1, media: [slot(1)] };
	assertEquals(isOwnBump(bumped, base, null), true);
	const beaconed = { ...base, title: "Logo sprint", updatedAt: T1 };
	assertEquals(isOwnBump(beaconed, base, null), false);
	assertEquals(isOwnBump(beaconed, base, { title: "Logo sprint" }), true);
	assertEquals(isOwnBump({ ...beaconed, tags: [] }, base, { title: "Logo sprint" }), false);
});
// #endregion

// #region Beacon payload
test("beaconFlush: nothing to send when clean or in conflict", () => {
	const base = listing();
	assertEquals(beaconFlush(base, base, "saved"), null);
	assertEquals(beaconFlush(base, { ...base, title: "x" }, "conflict"), null);
});

test("beaconFlush: a section patch the update route accepts, and the values it carries", () => {
	const base = listing();
	const typed = { ...base, seo: { seoTitle: "Logo design", seoDescription: "Fast." } };
	const flushed = beaconFlush(base, typed, "dirty");
	assert(flushed);
	const body = JSON.parse(flushed.json);
	assertEquals(UpdateListingInputSchema.safeParse(body).success, true);
	assertEquals(body.expectedUpdatedAt, T0);
	assertEquals(Object.keys(flushed.sent).sort(), ["seo", "tags"]);
});
// #endregion

// #region Store
test("store: an edit saves after the debounce with a section patch", async () => {
	const { fake, clock } = setup();
	edit("title", "Logo sprint");
	assertEquals(saveState.value, "dirty");
	assertEquals(clock.pending, 1);
	clock.fire();
	await flush();
	assertEquals(fake.updates.length, 1);
	assertEquals(fake.updates[0].title, "Logo sprint");
	assertEquals(fake.updates[0].expectedUpdatedAt, T0);
	assertEquals(saveState.value, "saved");
	assertEquals(saved.value?.updatedAt, T2);
	resetWorkspace();
	configureWorkspace();
});

test("store: with auto-save off an edit waits for Save now, and switching it on saves", async () => {
	const { fake, clock } = setup();
	setAutoSave(false);
	edit("title", "Logo sprint");
	assertEquals(saveState.value, "dirty");
	assertEquals(clock.pending, 0);
	assertEquals(flushBeacon(() => true), false);
	setAutoSave(true);
	assertEquals(clock.pending, 1);
	clock.fire();
	await flush();
	assertEquals(fake.updates.length, 1);
	assertEquals(saveState.value, "saved");
	setAutoSave(false);
	edit("title", "Logo sprint II");
	await flush();
	assertEquals(fake.updates.length, 2);
	assertEquals(saveState.value, "saved");
	autoSaveEnabled.value = true;
	resetWorkspace();
	configureWorkspace();
});

test("store: a stale save from another tab enters conflict, and edits wait", async () => {
	const { fake, server, clock } = setup();
	server.listing = { ...server.listing, title: "Their title", updatedAt: T1 };
	edit("title", "My title");
	await flush();
	assertEquals(saveState.value, "conflict");
	assertEquals(conflictCopy.value?.title, "Their title");
	edit("tags", ["mine"]);
	assertEquals(clock.pending, 0);
	assertEquals(saveState.value, "conflict");

	await overwriteWithMine();
	const last = fake.updates[fake.updates.length - 1];
	assertEquals(last.expectedUpdatedAt, T1);
	assertEquals(last.title, "My title");
	assertEquals(last.tags, ["mine"]);
	assertEquals(saveState.value, "saved");
	resetWorkspace();
	configureWorkspace();
});

test("store: Reload theirs discards local edits", async () => {
	const { server } = setup();
	server.listing = { ...server.listing, title: "Their title", updatedAt: T1 };
	edit("title", "My title");
	await flush();
	assertEquals(saveState.value, "conflict");
	await reloadTheirs();
	assertEquals(draft.value?.title, "Their title");
	assertEquals(saved.value?.updatedAt, T1);
	assertEquals(saveState.value, "saved");
	resetWorkspace();
	configureWorkspace();
});

test("store: a 409 our own beacon caused is retried silently", async () => {
	const { fake, server } = setup();
	edit("title", "Logo sprint");
	const sent: Array<[string, string]> = [];
	assertEquals(flushBeacon((url, body) => (sent.push([url, body]), true)), true);
	assertEquals(sent[0][0], UPDATE_URL);
	server.listing = { ...server.listing, title: "Logo sprint", updatedAt: T1 };
	edit("tags", ["branding", "logo"]);
	await flush();
	assertEquals(saveState.value, "saved");
	assertEquals(conflictCopy.value, null);
	const last = fake.updates[fake.updates.length - 1];
	assertEquals(last.expectedUpdatedAt, T1);
	assertEquals(last.tags, ["branding", "logo"]);
	resetWorkspace();
	configureWorkspace();
});

test("store: a showcase write that moved updatedAt is not a conflict", async () => {
	const { server } = setup(listing({ media: [slot(1), slot(2)] }));
	assertEquals(await removeMedia(2), true);
	assertEquals(server.listing.updatedAt, T1);
	edit("title", "Logo sprint");
	await flush();
	assertEquals(saveState.value, "saved");
	assertEquals(draft.value?.title, "Logo sprint");
	resetWorkspace();
	configureWorkspace();
});

test("store: a failed save waits for Retry", async () => {
	const { fake } = setup();
	fake.script({ ok: false, message: "Network error — please try again." });
	edit("title", "Logo sprint");
	await flush();
	assertEquals(saveState.value, "error");
	await retry();
	assertEquals(saveState.value, "saved");
	assertEquals(fake.updates.length, 2);
	resetWorkspace();
	configureWorkspace();
});

test("store: a save refused on a field keeps the field's sentence until a save lands (T&S P2a)", async () => {
	const { fake } = setup();
	fake.script({
		ok: false,
		message: "Public text can't include phone numbers.",
		errors: { description: "Public text can't include phone numbers." },
	});
	edit("title", "Logo sprint");
	await flush();
	assertEquals(saveState.value, "error");
	assertEquals(saveFieldErrors.value, { description: "Public text can't include phone numbers." });
	await retry();
	assertEquals(saveState.value, "saved");
	assertEquals(saveFieldErrors.value, {});
	resetWorkspace();
	configureWorkspace();
});

test("store: held questions are unsaved until their Save, which sends them (Decision #780)", async () => {
	const { fake, server } = setup();
	const fields = [{
		id: "q1",
		kind: "text" as const,
		label: "Your goal",
		required: true,
		multiple: false,
		slider: false,
		options: [],
	}];
	heldIntake.value = { listingId: "svc-23456789ab", fields };
	assertEquals(holdsUnsavedEdits(), true);
	assertEquals(await saveIntake(), null);
	assertEquals(server.listing.intake.map((f) => f.label), ["Your goal"]);
	assertEquals([heldIntake.value, saveState.value, holdsUnsavedEdits()], [null, "saved", false]);
	assertEquals(fake.updates.length, 1);
	resetWorkspace();
	configureWorkspace();
});

test("store: refused questions go back to the builder, and the draft to the saved ones", async () => {
	const { fake } = setup();
	const fields = [{
		id: "q1",
		kind: "text" as const,
		label: "Your goal",
		required: false,
		multiple: false,
		slider: false,
		options: [],
	}];
	heldIntake.value = { listingId: "svc-23456789ab", fields };
	fake.script({ ok: false, message: "Network error — please try again." });
	assertEquals(await saveIntake(), "Network error — please try again.");
	assertEquals(heldIntake.value?.fields, fields);
	assertEquals([draft.value?.intake, saveState.value], [[], "saved"]);
	assertEquals(await saveIntake([fields[0], fields[0]]), 'Two questions share the id "q1".');
	assertEquals(fake.updates.length, 1);
	resetWorkspace();
	configureWorkspace();
});

test("store: requestStatus reports a commit, and refuses while a save has failed", async () => {
	const { fake } = setup();
	assertEquals(await requestStatus("published"), true);
	fake.script({ ok: false, message: "Network error — please try again." });
	edit("title", "Logo sprint");
	assertEquals(await requestStatus("paused"), false);
	assertEquals(notice.value, "Save your changes before changing the status.");
	resetWorkspace();
	configureWorkspace();
});

test("store: emptying the cover promotes the next still and sends the kept items", async () => {
	const [cover, video, still] = [slot(1), slot(2, "video"), slot(3)];
	const { fake } = setup(listing({ media: [cover, video, still] }));
	await removeMedia(1);
	assertEquals(fake.showcases[0].map((k) => [k.fileId, k.position]), [
		[still.fileId, 1],
		[video.fileId, 2],
	]);
	assertEquals(draft.value?.media.map((m) => m.position), [1, 2]);
	resetWorkspace();
	configureWorkspace();
});
// #endregion

// #region Labels and panel
test("saveLabel and readinessSentence read as meta text", () => {
	assertEquals(saveLabel("saved", 1_000, 3_400), { text: "Saved · 2s ago", action: null });
	assertEquals(saveLabel("saving", null, 0).text, "Saving…");
	assertEquals(saveLabel("dirty", null, 0), { text: "Unsaved changes", action: "save" });
	assertEquals(saveLabel("error", null, 0), { text: "Couldn't save", action: "retry" });
	assertEquals(saveLabel("conflict", null, 0).action, "resolve");
	assertEquals(saveLabel("error", null, 0, true), { text: "Offline · not saved", action: null });
	assertEquals(saveLabel("dirty", null, 0, true).action, null);
	assertEquals(readinessSentence([]), "Ready to publish.");
	assertEquals(readinessSentence(["Set a price"]), "Set a price to publish.");
	assertEquals(
		readinessSentence(["Add a cover image", "Set a price"]),
		"Add a cover image and set a price to publish.",
	);
});

test("workspacePanelOf: inspector on Edit, client drawer on ?client=, none on Preview", () => {
	assertEquals(workspacePanelOf({ tab: "edit" }), "inspector");
	assertEquals(workspacePanelOf({ tab: "clients", client: "@ada" }), "client");
	assertEquals(workspacePanelOf({ tab: "edit", client: "@ada" }), "client");
	assertEquals(workspacePanelOf({ tab: "preview" }), null);
	assertEquals(workspacePanelOf({ tab: "preview", client: "@ada" }), null);
	assertEquals(workspacePanelOf({ tab: "analytics" }), null);
	assertEquals(workspacePanelOf({ tab: "clients" }), null);
});
// #endregion

test("nextWorkspaceUrl keeps a section on Edit only and a buyer on Clients only", () => {
	const editing = { ...WORKSPACE_DEFAULTS, section: "seo" as const };
	assertEquals(nextWorkspaceUrl(editing, { section: "media" }).section, "media");
	assertEquals("section" in nextWorkspaceUrl(editing, { tab: "preview" }), false);
	const buyer = { ...WORKSPACE_DEFAULTS, tab: "clients" as const, client: "@ada" };
	assertEquals(nextWorkspaceUrl(buyer, { tab: "analytics" }).client, undefined);
	assertEquals(nextWorkspaceUrl(buyer, { period: "90d" }).client, "@ada");
	assertEquals(
		nextWorkspaceUrl(WORKSPACE_DEFAULTS, { tab: "clients", client: "@ada" }).client,
		"@ada",
	);
});

test("activeSectionOf: the last section past the reading line, or the last at the bottom", () => {
	const tops = [
		{ section: "media" as const, top: -900 },
		{ section: "basics" as const, top: 120 },
		{ section: "seo" as const, top: 640 },
	];
	assertEquals(activeSectionOf(tops, 270, false), "basics");
	assertEquals(activeSectionOf(tops, 270, true), "seo");
	assertEquals(activeSectionOf([{ section: "media", top: 400 }], 270, false), "media");
	assertEquals(activeSectionOf([], 270, false), null);
});

// #region Partial swaps (Decision #704)
/** A fake address and history, installed on `globalThis` for the length of `run`. */
function withAddress(path: string, state: unknown, run: (port: AddressPort) => void): void {
	const port: AddressPort = {
		assigned: [],
		writes: [],
		href: `http://localhost${path}`,
		get pathname() {
			return new URL(this.href).pathname;
		},
		get search() {
			return new URL(this.href).search;
		},
		assign(url: string) {
			this.assigned.push(url);
		},
		reload() {},
	};
	const history = {
		state,
		pushState(data: unknown, _: string, url?: string) {
			history.state = data;
			if (url) port.href = `http://localhost${url}`;
			port.writes.push(["push", url ?? ""]);
		},
		replaceState(data: unknown, _: string, url?: string) {
			history.state = data;
			if (url) port.href = `http://localhost${url}`;
			port.writes.push(["replace", url ?? ""]);
		},
	};
	const before = {
		location: Object.getOwnPropertyDescriptor(globalThis, "location"),
		history: Object.getOwnPropertyDescriptor(globalThis, "history"),
	};
	Object.defineProperty(globalThis, "location", { value: port, configurable: true });
	Object.defineProperty(globalThis, "history", { value: history, configurable: true });
	try {
		run(port);
	} finally {
		resetWorkspace();
		configureWorkspace();
		for (const key of ["location", "history"] as const) {
			const descriptor = before[key];
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else Reflect.deleteProperty(globalThis, key);
		}
	}
}

interface AddressPort {
	assigned: string[];
	writes: Array<["push" | "replace", string]>;
	href: string;
	readonly pathname: string;
	readonly search: string;
	assign(url: string): void;
	reload(): void;
}

test("on a sub-page the Edit tab swaps the workspace in, and other tabs navigate", () => {
	withAddress("/catalogue/svc-23456789ab/plan", null, (port) => {
		const swapped: string[] = [];
		resetWorkspace();
		configureWorkspace({ swap: (href) => swapped.push(href) });
		hydrateWorkspace(listing(), WORKSPACE_DEFAULTS);
		markBodyPage("plan");
		setWorkspaceUrl({ tab: "preview" }, "push");
		setWorkspaceUrl({ section: "pricing" }, "replace");
		setWorkspaceUrl({ tab: "clients", client: "@ada" }, "push");
		assertEquals(port.assigned, [
			"/catalogue/svc-23456789ab?tab=preview",
			"/catalogue/svc-23456789ab?tab=clients&client=@ada",
		]);
		assertEquals(swapped, ["/catalogue/svc-23456789ab?section=pricing"]);
		assertEquals(port.writes, []);
	});
});

test("the workspace writes its address only over its own path, never a sub-page's", () => {
	withAddress("/catalogue/svc-23456789ab/questions", { fClientNav: true }, (port) => {
		resetWorkspace();
		hydrateWorkspace(listing(), WORKSPACE_DEFAULTS);
		// The departing workspace body's scroll-spy, while the swap to /questions is in flight.
		setWorkspaceUrl({ section: "seo" }, "replace");
		assertEquals(port.writes, []);
		assertEquals(port.pathname, "/catalogue/svc-23456789ab/questions");
	});
	withAddress("/catalogue/svc-23456789ab", { fClientNav: true }, (port) => {
		resetWorkspace();
		hydrateWorkspace(listing(), WORKSPACE_DEFAULTS);
		setWorkspaceUrl({ section: "seo" }, "replace");
		assertEquals(port.writes, [["replace", "/catalogue/svc-23456789ab?section=seo"]]);
	});
});

test("a traversal onto a workspace entry while a sub-page shows swaps the workspace in", () => {
	withAddress("/catalogue/svc-23456789ab/questions", { fClientNav: true }, (port) => {
		const swapped: string[] = [];
		resetWorkspace();
		configureWorkspace({ swap: (href) => swapped.push(href) });
		hydrateWorkspace(listing(), WORKSPACE_DEFAULTS);
		markBodyPage("questions");
		startWorkspaceSync();
		const history = globalThis.history as unknown as { state: unknown };

		// An entry the runtime pushed: the runtime swaps it itself.
		port.href = "http://localhost/catalogue/svc-23456789ab";
		history.state = { fClientNav: true, index: 0 };
		globalThis.dispatchEvent(new Event("popstate"));
		assertEquals(swapped, []);

		// An entry the workspace wrote: the runtime leaves it, so the store swaps it in.
		port.href = "http://localhost/catalogue/svc-23456789ab?section=seo";
		history.state = { fClientNav: false, index: 0 };
		globalThis.dispatchEvent(new Event("popstate"));
		assertEquals(swapped, ["http://localhost/catalogue/svc-23456789ab?section=seo"]);

		// On the workspace body, a workspace entry is an in-place tab move.
		markBodyPage("workspace");
		port.href = "http://localhost/catalogue/svc-23456789ab?tab=analytics";
		globalThis.dispatchEvent(new Event("popstate"));
		assertEquals(swapped.length, 1);
		assertEquals(workspaceUrl.value.tab, "analytics");
	});
});

test("a swapped-in body's older read keeps the draft and its pending save", async () => {
	const { fake, clock } = setup();
	edit("title", "Logo sprint");
	assertEquals(saveState.value, "dirty");
	// The arriving body re-read the listing before the save: same version, new page.
	hydrateWorkspace(listing(), { ...WORKSPACE_DEFAULTS, section: "pricing" });
	assertEquals(draft.value?.title, "Logo sprint");
	assertEquals(saveState.value, "dirty");
	assertEquals(workspaceUrl.value.section, "pricing");
	clock.fire();
	await flush();
	assertEquals(fake.updates.length, 1);
	assertEquals(fake.updates[0].title, "Logo sprint");
	assertEquals(saveState.value, "saved");
	resetWorkspace();
	configureWorkspace();
});

test("a swapped-in body's read that predates a landed save keeps the saved copy", async () => {
	const { clock } = setup();
	edit("title", "Logo sprint");
	clock.fire();
	await flush();
	assertEquals(saved.value?.updatedAt, T2);
	hydrateWorkspace(listing({ updatedAt: T1 }), WORKSPACE_DEFAULTS);
	assertEquals(saved.value?.updatedAt, T2);
	assertEquals(draft.value?.title, "Logo sprint");
	resetWorkspace();
	configureWorkspace();
});

test("with auto-save off, unsaved edits survive a swap for the leave guard", () => {
	setup();
	setAutoSave(false);
	edit("title", "Logo sprint");
	hydrateWorkspace(listing({ title: "Server title", updatedAt: T1 }), WORKSPACE_DEFAULTS);
	assertEquals(draft.value?.title, "Logo sprint");
	assertEquals(saveState.value, "dirty");
	autoSaveEnabled.value = true;
	resetWorkspace();
	configureWorkspace();
});

test("a later read with nothing in hand replaces the copy, and another listing resets", () => {
	setup();
	hydrateWorkspace(listing({ title: "Their title", updatedAt: T1 }), WORKSPACE_DEFAULTS);
	assertEquals(draft.value?.title, "Their title");
	assertEquals(saved.value?.updatedAt, T1);
	hydrateWorkspace(listing({ id: "svc-98765432ab", title: "Other" }), WORKSPACE_DEFAULTS);
	assertEquals(draft.value?.id, "svc-98765432ab");
	resetWorkspace();
	configureWorkspace();
});
// #endregion
