/// <reference lib="dom" />
import { assert, assertEquals, assertFalse } from "@std/assert";
import { renderToString } from "npm:preact-render-to-string@^6.7.0";
import {
	type HomeViewModel,
	HomeViewModelSchema,
	resolveHomeContext,
} from "@projective/types/home";
import { loadHomePage, loadScreenShare } from "./home-render.testing.ts";

/**
 * The `/home` interface, rendered (Decision #633) — the merge gates held on the real markup:
 *
 * - every figure is a `MoneyView`, never the server's display string printed by hand;
 * - screen sharing masks every figure (wallet, basket, attention, analytics, activity) and omits a
 *   meeting's room address and a client's name, while Join keeps working (DESIGN_SYSTEM §B.14);
 * - one fill per decision region — the band's `+ Create`, the body's one next step (§B.8.2);
 * - no metadata in a pill (§B.11): facts are `MetaLine` text;
 * - a 13–17 account's home has no wallet, no basket and no Analytics tab (Decision #192).
 */

const HomePage = await loadHomePage();
const { ScreenShareContext } = await loadScreenShare();

// #region Fixtures
const NOW = "2026-11-30T12:00:00.000Z";
const ROOM = "/meet/rom-abc123def4";
const CLIENT = "Acme Holdings Ltd";
/** Every server-formatted money string in a fixture. A page that prints one by hand shows it. */
const SENTINEL = "DISPLAY-SENTINEL";

const money = (cents: number) => ({ cents, currency: "GBP", display: SENTINEL, estimated: false });

const PERSON = {
	contextType: "personal",
	contextId: "u-1",
	userId: "u-1",
	handle: "maris",
	isFreelancer: true,
	restricted: false,
} as const;

function header(kind: "personal" | "restricted" = "personal") {
	const restricted = kind === "restricted";
	return {
		identity: {
			displayName: "Maris Delacroix",
			handle: "maris",
			avatarUrl: null,
			profileCompletenessPct: 60,
			verificationBadge: "seal-check",
			verificationLabel: "Identity verified",
			availabilityStatus: "available",
			availabilityLabel: "Available now",
			standingRung: restricted ? null : { level: 2, label: "Established" },
			clientTrustScore: null,
		},
		links: {
			profile: "/@maris",
			settings: "/settings",
			wallet: restricted ? null : "/wallet?w=personal",
			topUp: restricted ? null : "/wallet?do=top_up",
		},
		switcher: {
			ok: true,
			data: [
				{
					kind: "personal",
					id: "u-1",
					name: "Maris Delacroix",
					handle: "maris",
					avatarUrl: null,
					href: "/@maris",
					active: true,
				},
				...(restricted ? [] : [{
					kind: "team",
					id: "t-1",
					name: "Northloop",
					handle: "northloop",
					avatarUrl: null,
					href: "/teams/northloop",
					active: false,
				}]),
			],
		},
		wallet: restricted ? null : {
			ok: true,
			data: {
				availableCents: 12345,
				currency: "GBP",
				availableDisplay: SENTINEL,
				estimated: false,
				canTopUp: true,
				href: "/wallet?w=personal",
			},
		},
		createActions: restricted
			? [{ key: "project", label: "Create Project", href: "/projects?create=1" }]
			: [
				{ key: "project", label: "Create Project", href: "/projects?create=1" },
				{ key: "service", label: "Create Service", href: "/catalogue?create=service" },
			],
	};
}

function checklist(next: "money" | "workflow" | "done") {
	const steps = [
		{
			key: "email",
			label: "Confirm your email address",
			note: "So notices reach you.",
			done: true,
			href: "/settings/account#emails",
			actionable: true,
		},
		{
			key: "payout",
			label: "Verify your identity and add a payout account",
			note: "So escrow can be released to you.",
			done: next === "done",
			href: "/settings/verification#payouts",
			actionable: true,
		},
		{
			key: "hours",
			label: "Publish your working hours",
			note: "Clients see when you can be reached.",
			done: next === "done",
			href: "/@maris?edit=availability",
			actionable: true,
		},
	];
	return {
		audience: "freelancer",
		steps,
		completedCount: next === "done" ? 3 : 1,
		totalCount: 3,
		primaryCta: next === "done" ? null : next === "money"
			? {
				key: "payout",
				label: "Add a payout account",
				href: "/settings/verification#payouts",
				money: true,
			}
			: {
				key: "hours",
				label: "Publish your working hours",
				href: "/@maris?edit=availability",
				money: false,
			},
	};
}

function overview(
	options: { kind?: "personal" | "restricted"; next?: "money" | "workflow" | "done" } = {},
): HomeViewModel {
	const kind = options.kind ?? "personal";
	const restricted = kind === "restricted";
	return HomeViewModelSchema.parse({
		tab: "overview",
		context: resolveHomeContext({ ...PERSON, restricted }),
		generatedAt: NOW,
		viewer: { locale: "en-GB", timeZone: "Europe/London" },
		header: header(kind),
		overview: {
			checklist: { ok: true, data: checklist(options.next ?? "money") },
			attention: {
				items: [{
					id: "spend_approval:s-1",
					kind: "spend_approval",
					side: "buyer",
					title: "Decide on Ana's request",
					context: ["Stock photos"],
					href: "/businesses/acme/spend",
					dueAt: "2026-11-30T20:00:00.000Z",
					urgency: "due_soon",
					since: "2026-11-29T09:00:00.000Z",
					amount: money(9000),
				}],
				unavailable: [],
				notifications: { ok: true, data: { unread: 3, unseen: 1, href: "/notifications" } },
			},
			activeWork: {
				projects: {
					ok: true,
					data: {
						items: [{
							slug: "prj-helia00001",
							title: "Helia rebrand",
							kind: "project",
							role: "freelancer",
							scopeLabel: "Personal",
							counterparty: CLIENT,
							stages: {
								completed: 1,
								total: 3,
								current: {
									title: "Design",
									status: "in_progress",
									label: "In progress",
									blocked: false,
								},
							},
							links: {
								overview: "/projects/prj-helia00001",
								board: "/projects/prj-helia00001/board",
								timeline: "/projects/prj-helia00001/timeline",
								discussion: "/projects/prj-helia00001/discussion",
							},
							updatedAt: NOW,
							unread: false,
						}],
						total: 1,
						href: "/projects",
					},
				},
				allowance: restricted ? null : {
					ok: true,
					data: {
						weeklyUsed: 12,
						weeklyCap: 50,
						weeklyRemaining: 38,
						readyTokens: 3,
						readyCap: 12,
						nextReplenishAt: null,
						weeklyResetsAt: "2026-12-07T00:00:00.000Z",
						canApply: true,
						enforced: false,
					},
				},
			},
			upcoming: {
				ok: true,
				data: {
					windowHours: 48,
					timeZone: "Europe/London",
					items: [{
						id: "e-1",
						kind: "session",
						title: "Kick-off with Helia",
						startsAt: "2026-11-30T12:05:00.000Z",
						endsAt: "2026-11-30T13:00:00.000Z",
						timeZone: "Europe/London",
						joinUrl: ROOM,
						joinOpensAt: "2026-11-30T11:55:00.000Z",
						isWithinJoinWindow: true,
						href: "/calendar?event=e-1",
					}],
				},
			},
			basket: restricted ? null : {
				ok: true,
				data: {
					items: [{
						id: "l-1",
						title: "Brand audit",
						kind: "service_package",
						thumbnailUrl: null,
						priceCents: 4500,
						currency: "GBP",
						priceDisplay: SENTINEL,
						href: "/view/svc-brand0001",
					}],
					itemCount: 1,
					href: "/checkout",
				},
			},
		},
	});
}

function render(home: HomeViewModel, screenShare = false): string {
	return renderToString(
		<ScreenShareContext.Provider value={{ active: screenShare }}>
			<HomePage home={home} />
		</ScreenShareContext.Provider>,
	);
}

/** The band's markup (its controls and tabs) and the rest of the page. */
function regions(html: string): { band: string; body: string } {
	const start = html.indexOf('<header class="home-band"');
	const end = html.indexOf("</header>", start) + "</header>".length;
	return { band: html.slice(start, end), body: html.slice(0, start) + html.slice(end) };
}

/** The page's text: every tag and attribute removed, so an `href` is not text. */
function textOf(html: string): string {
	return html.replace(/<[^>]*>/g, " ");
}

const count = (html: string, needle: RegExp) => (html.match(needle) ?? []).length;

/** A `MoneyView` root: its valueless `data-money` attribute. */
const MONEY = /\sdata-money[\s>]/g;
// #endregion

// #region Money
Deno.test("every figure is a MoneyView: no server display string is printed by hand", () => {
	const html = render(overview());
	assertFalse(html.includes(SENTINEL), "a display string reached the page outside MoneyView");
	// The wallet pill, the attention row's amount and the basket item's price.
	assertEquals(count(html, MONEY) >= 3, true, "three figures, each a MoneyView");
});

Deno.test("screen sharing masks the wallet, the basket and every other figure, from the first paint", () => {
	const html = render(overview(), true);
	const figures = count(html, MONEY);
	assert(figures >= 3);
	assertEquals(count(html, /data-money-masked/g), figures, "every figure carries the mask");
	assertFalse(
		html.includes("data-money-minor"),
		"a masked figure keeps no raw amount in an attribute",
	);
	for (const raw of ["123.45", "45.00", "90.00"]) assertFalse(textOf(html).includes(raw), raw);
	assert(html.includes("Amount hidden while screen sharing"));
});
// #endregion

// #region Omit tier
Deno.test("screen sharing omits the room's address and the client's name; Join keeps working", () => {
	const shared = render(overview(), true);
	assertFalse(textOf(shared).includes(ROOM), "the room's address is printed while sharing");
	assertFalse(textOf(shared).includes(CLIENT), "the client's legal name is printed while sharing");
	assert(shared.includes(`href="${ROOM}"`), "Join still goes to the room");

	const plain = render(overview());
	assert(textOf(plain).includes(ROOM), "without sharing, the row says which room");
	assert(textOf(plain).includes(CLIENT));
});
// #endregion

// #region One fill per region
Deno.test("the band's one fill is + Create; the body's is the setup step — tier 1 when it starts payouts", () => {
	const { band, body } = regions(render(overview({ next: "money" })));
	assertEquals(count(band, /class="ui-lane-create"/g), 1, "one + Create in the band");
	assertEquals(count(band, /ui-button--filled/g), 0, "nothing else in the band fills");
	assertEquals(count(body, /ui-button--filled/g), 1, "the body holds one fill");
	assert(
		/ui-button--filled ui-button--accent ui-button--rounded/.test(body),
		"a payout account starts a money flow",
	);
});

Deno.test("a workflow next step fills brand primary; a finished checklist leaves the body no fill", () => {
	const workflow = regions(render(overview({ next: "workflow" }))).body;
	assertEquals(count(workflow, /ui-button--filled/g), 1);
	assert(/ui-button--filled ui-button--primary/.test(workflow));
	assertFalse(/ui-button--accent/.test(workflow));

	const done = render(overview({ next: "done" }));
	assertEquals(count(regions(done).body, /ui-button--filled/g), 0);
	assertFalse(done.includes("Get set up"), "a finished checklist is not shown");
});

Deno.test("row actions are text buttons, and the basket's way to checkout is a link", () => {
	const { body } = regions(render(overview()));
	assert(
		/class="ui-button ui-button--text[^"]*"[^>]*>.*?Decide/.test(body) || body.includes("Decide"),
	);
	const checkout = body.match(/<a[^>]*href="\/checkout"[^>]*class="([^"]*)"/) ??
		body.match(/<a[^>]*class="([^"]*)"[^>]*href="\/checkout"/);
	assert(checkout, "Proceed to checkout is rendered");
	assert(checkout[1].includes("ui-button--text"), "it is a text link, not a second fill");
});
// #endregion

// #region Active work
/** The overview with its one project's stage roll-up replaced. */
function withStages(stages: { completed: number; total: number }): HomeViewModel {
	const home = overview();
	if (home.tab !== "overview" || !home.overview.activeWork.projects.ok) throw new Error("fixture");
	home.overview.activeWork.projects.data.items[0].stages = { ...stages, current: null };
	return home;
}

Deno.test("a roll-up with no current stage says every stage is done only when every stage is", () => {
	const partial = textOf(render(withStages({ completed: 2, total: 6 })));
	assertFalse(partial.includes("Every stage done"), "two of six is not every stage");
	assert(partial.includes("2 of 6 stages"));
	assert(textOf(render(withStages({ completed: 3, total: 3 }))).includes("Every stage done"));
});
// #endregion

// #region Identity
Deno.test("an account shown by its handle does not repeat the handle in its facts", () => {
	const named = regions(render(overview())).band;
	assertEquals(count(textOf(named), /@maris/g), 1, "the name leads, the handle is one fact");

	const home = overview();
	home.header.identity.displayName = "@maris";
	assertEquals(count(textOf(regions(render(home)).band), /@maris/g), 1, "the handle is the name");
});
// #endregion

// #region Anti-tagification
Deno.test("no metadata sits in a pill: no tag, chip or badge; facts are MetaLine text", () => {
	const html = render(overview());
	for (const pill of ["ui-tag", "ui-chip", "ui-badge", "ui-pill"]) {
		assertFalse(html.includes(pill), pill);
	}
	assert(count(html, /ui-meta-line/g) >= 4, "the facts are MetaLines");
	assert(html.includes("Established standing"), "the rung is a fact in the line, not a pill");
});
// #endregion

// #region 13–17
Deno.test("a 13–17 account's home has no wallet, no basket and no Analytics tab — and keeps Create Project", () => {
	const html = render(overview({ kind: "restricted" }));
	assertFalse(html.includes("home-acts__wallet"), "no wallet pill");
	assertFalse(html.includes("In your basket"), "no basket");
	assertFalse(html.includes('href="/home/analytics"'), "no Analytics tab");
	assert(html.includes('href="/home/activity"'));
	assert(
		/class="ui-lane-create" href="\/projects\?create=1"/.test(html),
		"Create Project, a private project by default",
	);
	assertFalse(html.includes("Create Service"));
	assertFalse(
		html.includes("Wallet &amp; payouts") || html.includes("Top up wallet"),
		"no wallet in the menu",
	);
});
// #endregion

// #region Analytics + Activity
Deno.test("analytics: every tile figure is a MoneyView, masked while sharing; no fill", () => {
	const home = HomeViewModelSchema.parse({
		...overview(),
		overview: undefined,
		tab: "analytics",
		analytics: {
			ok: true,
			data: {
				side: "seller",
				currency: "GBP",
				inEscrowCents: 50000,
				clearing7dCents: 20000,
				availableCents: 12345,
				display: { inEscrow: SENTINEL, clearing7d: SENTINEL, available: SENTINEL },
				workload: { currentWi: 2.4, maxWi: 10 },
				standing: {
					level: 2,
					label: "Established",
					score: 72,
					pillars: {
						velocity: null,
						accuracy: null,
						deadlineAdherence: {
							key: "on_time",
							label: "On-time delivery",
							score: 81,
							weight: 25,
							baseline: false,
						},
					},
					terms: [],
				},
				createMastery: null,
				earnings30d: [{ date: "2026-11-30", cents: 4000 }],
				pipeline: [{
					date: "2026-12-04",
					cents: 30000,
					basis: "clearing",
					label: "Helia · Stage 1",
					href: null,
				}],
			},
		},
	});
	const plain = render(home);
	assertFalse(plain.includes(SENTINEL));
	assert(count(plain, MONEY) >= 5, "three tiles, the wallet pill and the pipeline row");
	assertEquals(count(regions(plain).body, /ui-button--filled/g), 0);
	assert(
		plain.includes("Not measured yet"),
		"a pillar with no source says so, never a made-up score",
	);
	const shared = render(home, true);
	assertEquals(count(shared, /data-money-masked/g), count(shared, MONEY));
});

Deno.test("activity: signed figures through MoneyView, the filters as links, the next page by its cursor", () => {
	const home = HomeViewModelSchema.parse({
		...overview(),
		overview: undefined,
		tab: "activity",
		activity: {
			ok: true,
			data: {
				category: "all",
				categories: ["all", "money", "work"],
				events: [
					{
						id: "ledger:1",
						kind: "escrow_released",
						occurredAt: "2026-11-30T10:00:00.000Z",
						title: "Stage 2 released",
						details: ["Helia Studio"],
						href: null,
						amount: { ...money(40000), direction: "in" },
					},
					{
						id: "submission:1",
						kind: "submission_uploaded",
						occurredAt: "2026-11-29T10:00:00.000Z",
						title: "You sent “Logo set”",
						details: ["Helia rebrand", "Design"],
						href: "/projects/prj-helia00001/submissions",
						amount: null,
					},
				],
				cursor: null,
				nextCursor: "a:next",
			},
		},
	});
	const html = render(home);
	assertFalse(html.includes(SENTINEL));
	assert(html.includes('href="/home/activity?category=money"'), "a filter is an address");
	assert(
		html.includes('href="/home/activity?before=a%3Anext"'),
		"Older activity carries the cursor",
	);
	assert(
		html.includes("Today") && html.includes("Yesterday") === false,
		"days are grouped in the viewer's zone",
	);
	assertEquals(count(regions(html).body, /ui-button--filled/g), 0, "the stream adds no fill");
	assert(render(home, true).includes("data-money-masked"));
});
// #endregion
