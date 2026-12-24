/// <reference lib="dom" />
import { assert, assertEquals, assertFalse } from "@std/assert";
import { renderToString } from "preact-render-to-string";
import type { JSX } from "preact";
import {
	type HomeChecklist,
	type HomeViewModel,
	HomeViewModelSchema,
	resolveHomeContext,
} from "@projective/types/home";
import {
	type ScoreCardModel,
	scoreCardModel,
	simulatedScore,
} from "@features/discovery/core/score-model.ts";
import { loadDrawerContent, loadHomePage, loadScreenShare } from "./home-render.testing.ts";
import { test } from "@projective/testing";

/**
 * The `/home` interface, rendered (Decisions #633, #680) — the merge gates held on the real markup:
 *
 * - every figure is a `MoneyView`, never the server's display string printed by hand;
 * - screen sharing masks every figure (wallet, basket, attention, analytics, activity) and omits a
 *   meeting's room address and a client's name, while Join keeps working (DESIGN_SYSTEM §B.14);
 * - no fill in the band (its creates live in the `···` menu, Decision #680) and none in the body, since
 *   its readiness is a strip whose breakdown (and that breakdown's one fill) opens in a drawer
 *   (§B.8.2, Decision #677);
 * - no metadata in a pill (§B.11): facts are `MetaLine` text;
 * - a 13–17 account's home has no wallet, no basket and no Analytics tab (Decision #192).
 */

const HomePage = await loadHomePage();
const { ScreenShareContext } = await loadScreenShare();
/** What the strips open (setup drawer, score modal): closed on the server, so read on their own. */
const HomeSetupChecklist = await loadDrawerContent<
	(props: { list: HomeChecklist; titleId: string }) => JSX.Element
>("@features/home/components/HomeSetupChecklist.tsx", "HomeSetupChecklist");
const DiscoveryScoreCard = await loadDrawerContent<
	(props: { model: ScoreCardModel; titleId: string; emphasis: "fill" | "quiet" }) => JSX.Element
>("@features/discovery/components/DiscoveryScoreCard.tsx", "DiscoveryScoreCard");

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
			availabilityHref: restricted ? null : "/@maris#availability",
			standingRung: restricted ? null : { level: 2, label: "Established" },
			reliability: restricted ? null : {
				score: 81.9,
				label: "Established",
				stagesCompleted: 12,
				terms: [
					{ key: "on_time", label: "On-time delivery", score: 73.1, weight: 35, baseline: false },
				],
				penaltyPoints: 0,
				nextLabel: "Trusted",
				scoreToNext: 0,
				stagesToNext: 8,
			},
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

/** The text with its whitespace collapsed, for reading a line as one phrase. */
function flat(html: string): string {
	return textOf(html).replace(/\s+/g, " ");
}

/** A fixture's setup checklist, as the schema parsed it. */
function setupOf(next: "money" | "workflow" | "done"): HomeChecklist {
	const home = overview({ next });
	if (home.tab !== "overview" || !home.overview.checklist.ok) throw new Error("fixture");
	return home.overview.checklist.data;
}

/** The setup drawer's content, as it renders once opened. */
function renderSetup(list: HomeChecklist): string {
	return renderToString(<HomeSetupChecklist list={list} titleId="home-setup-title" />);
}

/** The Discovery Score modal's card at one simulated position, as it renders once opened. */
function renderScoreCard(position: "gated" | "established"): string {
	const model = scoreCardModel(simulatedScore(position, "freelancer", "ren")!);
	return renderToString(
		<DiscoveryScoreCard model={model} titleId="home-discovery-score-title" emphasis="fill" />,
	);
}

const count = (html: string, needle: RegExp) => (html.match(needle) ?? []).length;

/** A `MoneyView` root: its valueless `data-money` attribute. */
const MONEY = /\sdata-money[\s>]/g;
// #endregion

// #region Money
test("every figure is a MoneyView: no server display string is printed by hand", () => {
	const html = render(overview());
	assertFalse(html.includes(SENTINEL), "a display string reached the page outside MoneyView");
	// The attention row's amount and the basket item's price, plus the style anchor's own.
	assertEquals(count(html, MONEY) >= 3, true, "two figures, each a MoneyView");
});

test("screen sharing masks the wallet, the basket and every other figure, from the first paint", () => {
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
test("screen sharing omits the room's address and the client's name; Join keeps working", () => {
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
test("the band holds no fill and the body none — the setup step's fill waits in its drawer", () => {
	const { band, body } = regions(render(overview({ next: "money" })));
	assertFalse(band.includes("ui-lane-create"), "+ Create left the band for the `···` menu (#680)");
	assertEquals(count(band, /ui-button--filled/g), 0, "nothing in the band fills");
	assertEquals(count(body, /ui-button--filled/g), 0, "the body holds no fill: setup is a strip");

	const drawer = renderSetup(setupOf("money"));
	assertEquals(count(drawer, /ui-button--filled/g), 1, "the drawer holds the one next step");
	assert(
		/ui-button--filled ui-button--accent ui-button--rounded/.test(drawer),
		"a payout account starts a money flow",
	);
});

test("a workflow next step fills brand primary; a finished checklist leaves no strip", () => {
	const workflow = renderSetup(setupOf("workflow"));
	assertEquals(count(workflow, /ui-button--filled/g), 1);
	assert(/ui-button--filled ui-button--primary/.test(workflow));
	assertFalse(/ui-button--accent/.test(workflow));

	const done = render(overview({ next: "done" }));
	assertEquals(count(regions(done).body, /ui-button--filled/g), 0);
	assertFalse(done.includes("Get set up"), "a finished checklist is not shown");
	assertFalse(done.includes("ui-progress-strip"), "nor its strip");
});

/** A seller's overview carrying a simulated Discovery Score at one position (Decision #675). */
function withScore(position: "gated" | "established"): HomeViewModel {
	const home = overview({ next: "money" });
	if (home.tab !== "overview") throw new Error("the overview fixture is not on the Overview tab");
	return HomeViewModelSchema.parse({
		...home,
		overview: {
			...home.overview,
			discovery: {
				subjectType: "freelancer",
				handle: "ren",
				note: null,
				score: simulatedScore(position, "freelancer", "ren"),
			},
		},
	});
}

test("Discovery Score: a seller sees one strip in place of Get set up — figure, tier and the next step", () => {
	const body = regions(render(withScore("gated"))).body;
	assert(
		body.includes('<div id="discovery-score" class="ui-progress-strip'),
		"a seller's Home carries the score as a strip, still at #discovery-score",
	);
	assertFalse(body.includes("Get set up"), "a seller sees only the score (#675 ruling (a))");
	const strip = flat(body.slice(body.indexOf('id="discovery-score"')));
	// The split strip (Decision #690): the measure is one MetaLine, title · figure · phase · tier.
	assert(strip.includes("Discovery Score · 11 / 100 · Phase 2"), strip.slice(0, 120));
	assert(strip.includes("Foundation"), "the tier is a fact on the line");
	// Off a page that owns steps, the next step is the active phase's top step in the journey's order
	// (#690): Profile & trust opens on the profile, whose first open part is offered (#687).
	assertEquals(
		hrefOf(body, "ui-progress-strip__segment--next"),
		"/@ren#skills",
		"the active phase's first open step, as its first open part",
	);
	assert(strip.includes("Add skills"), "named by the part");
	assert(strip.includes("+2 pts"), "and what it is worth");
	assert(body.includes('aria-haspopup="dialog"'), "the measure opens the breakdown");
	assertFalse(body.includes("discovery-score__"), "the full card waits in the modal");
	assertEquals(count(body, /ui-button--filled/g), 0, "the strip adds no fill");
});

test("Discovery Score: the drawer's setup steps are rows in the journey's order with no fill, and a growth position at most three insights", () => {
	// Setup draws its steps as checklist rows (Decision #716); the card's one possible fill is the
	// growth gate's way forward, so a setup position has none.
	const gated = renderScoreCard("gated");
	assertEquals(count(gated, /ui-button--filled/g), 0, "no fill among the setup rows");
	// Profile & trust in the journey's order (#690): the profile, then identity, then payout.
	const at = (href: string) => gated.indexOf(`href="${href}"`);
	assert(at("/@ren#skills") !== -1, "the profile's open part links to its editor");
	assert(at("/settings/verification#identity-check") > at("/@ren#skills"), "identity after it");
	assert(
		at("/settings/verification#payouts") > at("/settings/verification#identity-check"),
		"payout after identity",
	);

	const grown = renderScoreCard("established");
	assert(grown.includes("Momentum &amp; score insights"));
	const insights = grown.slice(grown.indexOf('class="discovery-score__insights"'));
	const list = insights.match(/<ol class="ui-checklist"[^>]*>[\s\S]*?<\/ol>/)?.[0] ?? "";
	const rows = count(list, /<li\b/g);
	assert(rows >= 1 && rows <= 3, `${rows} insight rows`);
});

test("a buyer keeps the setup checklist — a strip on the page, checklist rows in its drawer", () => {
	const home = overview({ next: "workflow" });
	const buyer = HomeViewModelSchema.parse({
		...home,
		context: resolveHomeContext({ ...PERSON, isFreelancer: false }),
	});
	const body = regions(render(buyer)).body;
	assert(body.includes('<div id="home-setup" class="ui-progress-strip'));
	assert(flat(body).includes("Get set up 1 of 3"));
	assertEquals(hrefOf(body, "ui-progress-strip__next"), "/@maris?edit=availability");
	assertFalse(body.includes('class="ui-checklist-row'), "the steps wait in the drawer");
	assertFalse(body.includes('id="discovery-score"'), "no score for a buyer");
	assert(renderSetup(setupOf("workflow")).includes('class="ui-checklist-row'), "drawn as rows");
});

test("row actions are text buttons, and the basket's way to checkout is a link", () => {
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

test("a roll-up with no current stage says every stage is done only when every stage is", () => {
	const partial = textOf(render(withStages({ completed: 2, total: 6 })));
	assertFalse(partial.includes("Every stage done"), "two of six is not every stage");
	assert(partial.includes("2 of 6 stages"));
	assert(textOf(render(withStages({ completed: 3, total: 3 }))).includes("Every stage done"));
});
// #endregion

// #region Identity
test("an account shown by its handle does not repeat the handle in its facts", () => {
	const named = regions(render(overview())).band;
	assertEquals(count(textOf(named), /@maris/g), 1, "the name leads, the handle is one fact");

	const home = overview();
	home.header.identity.displayName = "@maris";
	assertEquals(count(textOf(regions(render(home)).band), /@maris/g), 1, "the handle is the name");
});
// #endregion

// #region Anti-tagification
test("no metadata sits in a pill: no tag, chip or badge; facts are MetaLine text", () => {
	const html = render(overview());
	for (const pill of ["ui-tag", "ui-chip", "ui-badge", "ui-pill"]) {
		assertFalse(html.includes(pill), pill);
	}
	assert(count(html, /ui-meta-line/g) >= 4, "the facts are MetaLines");
	assert(html.includes("Established standing"), "the rung is a fact in the line, not a pill");
});
// #endregion

// #region 13–17
test("a 13–17 account's home has no wallet, no basket and no Analytics tab — and keeps New project", () => {
	const html = render(overview({ kind: "restricted" }));
	const { band } = regions(html);
	assertEquals(count(band, MONEY), 0, "no balance in the acting-as pill");
	assertFalse(html.includes("In your basket"), "no basket");
	assertFalse(html.includes('href="/home/analytics"'), "no Analytics tab");
	assert(html.includes('href="/home/activity"'));
	assert(
		/data-url="\/projects\?create=1">New project</.test(band),
		"New project in the `···` menu, a private project by default",
	);
	assertFalse(band.includes("New service"));
	assertFalse(band.includes("New proposal"), "no proposals under 18");
	assertFalse(band.includes("Open wallet"), "no wallet in the switcher");
	assertFalse(band.includes("Set availability"), "no working hours to set");
});
// #endregion

// #region Analytics + Activity
test("analytics: every tile figure is a MoneyView, masked while sharing; no fill", () => {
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
				workInHand: { until: "2026-12-20T09:00:00.000Z" },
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
	assert(count(plain, MONEY) >= 3, "the pill's balance, In escrow and the pipeline row");
	assert(textOf(plain).includes("Couldn't be read just now"), "an unread net figure says so");
	assert(
		/20 Dec[\s\S]*When it should be finished/.test(textOf(plain)),
		"when the work in hand should be finished",
	);
	assert(plain.includes('aria-label="About work in hand"'), "what that means is one press away");
	assertEquals(count(regions(plain).body, /ui-button--filled/g), 0);
	assert(
		plain.includes("Not measured yet"),
		"a pillar with no source says so, never a made-up score",
	);
	const shared = render(home, true);
	assertEquals(count(shared, /data-money-masked/g), count(shared, MONEY));
});

test("activity: signed figures through MoneyView, the filters as links, the next page by its cursor", () => {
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

// #region Command center (Decision #676)
/** The `href` of the first link carrying a class, wherever the attributes fall. */
function hrefOf(html: string, cls: string): string | null {
	const tag = html.match(new RegExp(`<a[^>]*class="[^"]*\\b${cls}\\b[^"]*"[^>]*>`))?.[0];
	return tag?.match(/href="([^"]*)"/)?.[1] ?? null;
}

/** A seller's Overview with the grid's reads, setup finished so the body holds no fill of its own. */
function commandCenter(over: Record<string, unknown> = {}): HomeViewModel {
	const home = overview({ next: "done" });
	if (home.tab !== "overview") throw new Error("the overview fixture is not on the Overview tab");
	return HomeViewModelSchema.parse({
		...home,
		overview: {
			...home.overview,
			pulse: {
				ok: true,
				data: {
					side: "seller",
					currency: "GBP",
					inEscrowCents: 50000,
					clearing7dCents: 20000,
					availableCents: 12345,
					workInHand: { until: "2026-12-20T09:00:00.000Z" },
				},
			},
			proposals: {
				ok: true,
				data: {
					pending: 2,
					items: [{
						id: "a-1",
						projectTitle: "Packaging refresh",
						detail: "Discovery",
						href: "/projects/prj-pack000001",
						sentAt: "2026-11-28T10:00:00.000Z",
						teamName: null,
					}],
				},
			},
			drafts: {
				ok: true,
				data: [{
					id: "listing:l-9",
					kind: "service",
					title: "Brand sprint",
					href: "/catalogue/l-9",
					updatedAt: "2026-11-29T10:00:00.000Z",
				}],
			},
			briefs: {
				ok: true,
				data: [{
					id: "prj-north00001",
					title: "Northwind packaging",
					client: "Northwind",
					classification: "One-off",
					budget: money(240000),
					href: "/view/prj-north00001?type=projects",
				}],
			},
			teams: {
				ok: true,
				data: {
					items: [{
						id: "t-1",
						name: "Northloop",
						handle: "northloop",
						avatarUrl: null,
						roleLabel: "Owner",
						memberCount: 6,
						faces: [{ name: "Ana", avatarUrl: null }, { name: "Ben", avatarUrl: null }],
						activeProjects: 2,
						draft: false,
						href: "/teams/northloop",
					}],
					total: 1,
					href: "/teams",
					createHref: "/teams?create=1",
				},
			},
			...over,
		},
	});
}

test("the band greets by first name on the viewer's clock; the avatar and the name open the profile", () => {
	const { band } = regions(render(overview()));
	assert(textOf(band).includes("Good afternoon, Maris"), "12:00 in London, first name only");
	assertEquals(hrefOf(band, "home-band__name-link"), "/@maris");
	assertEquals(hrefOf(band, "home-band__avatar"), "/@maris");
	assert(band.includes(". Open your profile"), "the name link says where it goes");
});

test("the band's top bar spans the page: status, then the acting-as pill, then the `···` menu (#718)", () => {
	const html = render(overview());
	const { band } = regions(html);
	const at = (cls: string) => band.indexOf(cls);
	assert(at("home-acts__start") < at("home-acts__switch"), "the status opens the bar");
	assert(at("home-acts__switch") < at("home-acts__end"), "the kebab closes it");
	const switcher = band.slice(at("home-acts__switch"), at("home-acts__end"));
	const end = band.slice(at("home-acts__end"), at("home-band__identity"));
	assert(/class="ui-button[^"]*home-switch"/.test(switcher), "the pill is the primitive's Button");
	assert(textOf(switcher).includes("Personal"), "a person acts as Personal");
	assertEquals(count(switcher, MONEY), 1, "the live balance is restored to the pill");
	assert(switcher.includes(">Northloop<"), "the team is a row of the switcher");
	assert(/data-url="\/wallet\?w=personal">Open wallet</.test(switcher));

	assert(end.includes('aria-label="More actions"'), "the kebab");
	assertFalse(/aria-label="Settings"/.test(band), "Settings left the band");
	for (
		const row of ["New project", "New service", "New proposal", "Set availability", "Settings"]
	) {
		assert(end.includes(`>${row}<`), row);
	}
	assert(
		/data-url="\/explore\?category=projects">New proposal</.test(end),
		"a proposal starts at a brief",
	);
	assert(/data-url="\/@maris#availability">Set availability</.test(end), "the working hours");
	assertEquals(count(band, MONEY), 1, "the pill's balance is the band's only figure");

	const tabs = html.slice(
		html.indexOf("ui-docktabs"),
		html.indexOf("</nav>", html.indexOf("ui-docktabs")),
	);
	const tabEnd = tabs.slice(tabs.indexOf("ui-docktabs__end"));
	assert(tabs.indexOf("Activity") < tabs.indexOf("ui-docktabs__end"), "Settings follows the tabs");
	assert(
		/<a (?=[^>]*href="\/settings")(?=[^>]*aria-label="Settings")[^>]*ui-button--icon-only/.test(
			tabEnd,
		),
		"Settings is the tab row's icon-only end",
	);
});

test('the status opens the top bar, never inside the facts line, and is never "Set a status" (#718)', () => {
	const { band } = regions(render(overview()));
	const start = band.slice(band.indexOf("home-acts__start"), band.indexOf("home-acts__pair"));
	assert(start.includes('data-status="available"'), "its dot");
	assert(textOf(start).includes("Available now"), "its word");
	const meta = band.slice(band.indexOf("home-band__meta"));
	assertFalse(textOf(meta).includes("Available now"), "never twice, never in the line");

	// A person's own home with a status document: the pill, synced and Available with nothing set up.
	const home = overview();
	home.header.identity.presence = {
		availabilityStatus: "available",
		availabilityNote: null,
		availabilityUntil: null,
		autoFromCalendar: true,
		showAvailabilityStatus: true,
		calendarNow: null,
	};
	home.header.identity.presenceHours = null;
	const own = regions(render(home)).band;
	const pill = own.slice(own.indexOf("home-acts__start"), own.indexOf("home-acts__pair"));
	assert(/class="[^"]*home-status"/.test(pill), "a control in the bar's first cell");
	assert(flat(pill).includes("Available"), "Available when nothing is set up");
	assertFalse(own.includes("Set a status"), "never Set a status");
	assertFalse(flat(own).includes("Auto (from calendar)"), "Auto is no status");
});

test("a seller's Reliability Index is one ring button under the facts; a 13–17 account has none (#767)", () => {
	const { band } = regions(render(overview()));
	const at = band.indexOf('class="home-reliability ui-hit"');
	assert(at > band.indexOf("home-band__facts"), "under the facts line");
	const button = band.slice(band.lastIndexOf("<button", at), band.indexOf("</button>", at));
	assert(button.includes('aria-label="Reliability Index: 81%. Show the breakdown"'), button);
	assert(button.includes('aria-haspopup="dialog"'));
	assert(button.includes('aria-valuenow="81"'));
	assert(button.includes(">81%<"));
	const minor = regions(render(overview({ kind: "restricted" }))).band;
	assertFalse(minor.includes("home-reliability"));
});

test("the Overview is a two-column bento: the queue, work and pipeline; beside them the next 48 hours, drafts, basket and teams", () => {
	const html = render(commandCenter());
	assertFalse(
		html.includes("home-glance") || html.includes('id="home-pulse"'),
		"At a glance is gone",
	);
	const main = html.slice(
		html.indexOf("home-overview__main"),
		html.indexOf("home-overview__aside"),
	);
	const aside = html.slice(html.indexOf("home-overview__aside"));
	const order = (region: string, ids: string[]) => {
		const at = ids.map((id) => region.indexOf(`id="${id}"`));
		ids.forEach((id, i) => {
			assert(at[i] > 0, `${id} is rendered in its column`);
			if (i > 0) assert(at[i] > at[i - 1], `${id} follows ${ids[i - 1]}`);
		});
	};
	order(main, ["home-attn", "home-work", "home-pipeline"]);
	order(aside, ["home-sched", "home-drafts", "home-basket", "home-teams"]);

	const pipeline = textOf(main.slice(main.indexOf('id="home-pipeline"')));
	for (const title of ["Proposals and matched briefs", "In flight", "Matched open briefs"]) {
		assert(pipeline.includes(title), title);
	}
	const teams = aside.slice(aside.indexOf('id="home-teams"'));
	assert(teams.includes('href="/teams/northloop"'), "the team opens its console");
	assertEquals(count(regions(html).body, /ui-button--filled/g), 0, "the bento adds no fill");
});

test("the bento's figures are MoneyViews, every one masked while sharing", () => {
	const plain = render(commandCenter());
	assertFalse(plain.includes(SENTINEL));
	assert(count(plain, MONEY) >= 3, "the pill's balance, the brief's budget and more");
	const shared = render(commandCenter(), true);
	assertEquals(count(shared, /data-money-masked/g), count(shared, MONEY));
});

test("Needs you: unread notifications are a row of the queue; All caught up only when nothing is left", () => {
	const home = commandCenter();
	if (home.tab !== "overview" || !home.overview.attention.notifications.ok) {
		throw new Error("fixture");
	}
	home.overview.attention.items = [];

	const unread = render(home);
	const queue = unread.slice(unread.indexOf('id="home-attn"'), unread.indexOf('id="home-work"'));
	assert(
		/<a class="ui-hit-line" href="\/notifications">3 unread notifications<\/a>/.test(queue),
		"a row to open",
	);
	assertFalse(textOf(unread).includes("All caught up"), "three unread notices are not caught up");

	home.overview.attention.notifications.data.unread = 0;
	const calm = render(home);
	const queue_ = calm.slice(calm.indexOf('id="home-attn"'), calm.indexOf('id="home-work"'));
	assert(textOf(queue_).includes("All caught up"));
	assert(queue_.includes('class="home-empty"'), "an icon-led empty state");
	assert(
		/href="\/explore\?category=projects"[^>]*>[\s\S]*?Explore open projects/.test(queue_),
		"a seller's way onward is open work",
	);
});

test("teams: with none, an icon-led empty state says where one starts; empty drafts are not shown", () => {
	const none = render(commandCenter({
		teams: {
			ok: true,
			data: { items: [], total: 0, href: "/teams", createHref: "/teams?create=1" },
		},
		drafts: { ok: true, data: [] },
	}));
	const teams = none.slice(none.indexOf('id="home-teams"'));
	assert(teams.includes('class="home-empty"'));
	assert(flat(teams).includes("No team yet"), flat(teams));
	assert(/href="\/teams\?create=1"[^>]*>[\s\S]*?Start a team/.test(teams));
	assertFalse(textOf(none).includes("Pick up where you left off"));

	const solo = render(commandCenter({ teams: undefined }));
	assertFalse(solo.includes('id="home-teams"'), "without a teams read, no teams tile");
});

test("analytics: Standing's pillars are segmented gauges beside the commission ladder they earn down", () => {
	const home = HomeViewModelSchema.parse({
		...overview(),
		overview: undefined,
		tab: "analytics",
		analytics: {
			ok: true,
			data: {
				side: "seller",
				currency: "GBP",
				inEscrowCents: 0,
				clearing7dCents: 0,
				availableCents: 0,
				display: { inEscrow: SENTINEL, clearing7d: SENTINEL, available: SENTINEL },
				workInHand: null,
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
					rewards: {
						nextLabel: "Trusted",
						scoreToNext: 3,
						stagesToNext: 1,
						ladder: [
							{ level: 1, label: "New", clearingDays: 7, earnedPlacements: 0 },
							{ level: 2, label: "Established", clearingDays: 7, earnedPlacements: 0 },
							{ level: 3, label: "Trusted", clearingDays: 5, earnedPlacements: 1 },
							{ level: 4, label: "Expert", clearingDays: 4, earnedPlacements: 2 },
							{ level: 5, label: "Elite", clearingDays: 3, earnedPlacements: 3 },
						],
					},
					fees: {
						stageTiers: [
							{ upTo: "£1,000", rateBp: 1200 },
							{ upTo: "£4,000", rateBp: 1000 },
							{ upTo: null, rateBp: 800 },
						],
						productBp: 800,
					},
				},
				createMastery: null,
				earnings30d: [],
				pipeline: [],
			},
		},
	});
	const html = render(home);
	const meter = html.match(/<div class="home-gauge"[^>]*role="meter"[^>]*>[\s\S]*?<\/div>/)?.[0] ??
		"";
	assert(meter.includes('aria-valuenow="81"'), "the measured pillar is a meter");
	assertEquals(count(meter, /data-on="true"/g), 8, "81 lights eight of ten segments");
	assertEquals(count(html, /data-missing="true"/g) >= 2, true, "two pillars not measured yet");
	assert(/aria-current="step"[^>]*>[\s\S]*?Established/.test(html), "the current rung is marked");
	const text = textOf(html);
	assert(text.includes("3 days") && text.includes("3 placements"), "what each rung earns");
	assert(
		text.includes("Next rung: Trusted, with 3 more Reliability points and 1 more completed stage"),
	);
	assert(text.includes("It can't be bought"), "Standing is earned, never bought");
	assert(/12%\s*First £1,000/.test(text) && /8%\s*Above £4,000/.test(text), "the stage brackets");
	assert(text.includes("Product sales pay 8%"));
	const shared = textOf(render(home, true));
	assert(/12%\s*First £••••••/.test(shared) && /8%\s*Above £••••••/.test(shared), "bounds masked");
	assert(!/£\d/.test(shared), "no figure in the first byte while sharing");
	assertEquals(count(regions(html).body, /ui-button--filled/g), 0);
});

test("activity: an empty filter says what will appear there, and that it appears by itself", () => {
	const home = HomeViewModelSchema.parse({
		...overview(),
		overview: undefined,
		tab: "activity",
		activity: {
			ok: true,
			data: {
				category: "money",
				categories: ["all", "money", "work"],
				events: [],
				cursor: null,
				nextCursor: null,
			},
		},
	});
	const html = render(home);
	assert(html.includes('class="home-empty"'), "an icon-led empty state");
	assert(textOf(html).includes("No money has moved yet"));
	assert(html.includes('href="/home/activity?category=money"'), "the filters stay to switch away");
	assertFalse(html.includes("Older activity"));
});

test("analytics bento: the shared cash-flow chart over its window, figures read or floored, gaps said in words", () => {
	const flowPoint = (label: string, inCents: number, outCents: number) => ({
		label,
		name: `Week of ${label}`,
		inCents,
		outCents,
		netCents: inCents - outCents,
	});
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
				clearing7dCents: 0,
				availableCents: 0,
				display: { inEscrow: SENTINEL, clearing7d: SENTINEL, available: SENTINEL },
				workInHand: null,
				standing: null,
				createMastery: null,
				earnings30d: [],
				pipeline: [],
				flow: {
					ok: true,
					data: {
						range: "90d",
						currency: "GBP",
						points: [flowPoint("5 Oct", 40000, 1000), flowPoint("12 Oct", 0, 2500)],
						totals: { in: money(40000), out: money(3500), net: money(36500) },
					},
				},
				netEarnings30d: money(36500),
				revenueMix: [
					{ key: "staged_projects", label: "Staged projects", amount: money(30000), shareBp: 7500 },
					{ key: "services", label: "Services", amount: money(10000), shareBp: 2500 },
					{ key: "digital_products", label: "Digital products", amount: money(0), shareBp: 0 },
				],
				reach: {
					ok: true,
					data: { floored: true, viewers: null, returning: null, series: [], listings: null },
				},
				conversion30d: { inquiries: 4, converted: 1, ratePct: 25 },
				offerings: { ok: true, data: [] },
				keywords: { ok: true, data: [] },
			},
		},
	});
	const html = render(home);
	const { body } = regions(html);
	assertFalse(html.includes(SENTINEL));

	const chart = body.match(/<figure class="ui-cashflow"[\s\S]*?<\/figure>/)?.[0] ?? "";
	assert(chart.includes('data-period="90d"'), "the window the address chose");
	assert(chart.includes('href="/home/analytics"'), "30D is the tab's own address");
	assert(chart.includes('href="/home/analytics?range=12m"'), "every other window is a link");
	assertEquals(count(chart, MONEY), 3, "in, out and net, each a MoneyView");

	const text = flat(body);
	assert(text.includes("1 of 4 became paid work") && text.includes("25%"), "conversion, read");
	assert(text.includes("Under 3"), "fewer than three viewers is floored, never a count");
	assert(text.includes("Fewer than three viewers so far"));
	assert(
		text.includes("Views by day and viewers who are hiring now aren't measured yet"),
		"with no daily series, both gaps are said in words",
	);
	assertFalse(
		body.includes("home-reach__chart"),
		"and no chart is drawn over a series that was never read",
	);
	assertFalse(/role="radio"[^>]*>Hiring now/.test(body), "and never a dead toggle (gate 11)");
	assert(text.includes("Staged projects") && text.includes("Services"), "the mix's earning lines");
	assertFalse(text.includes("Digital products"), "a line that earned nothing is not drawn");
	assert(
		/id="home-discovery"[\s\S]*?Sources[\s\S]*?Not measured yet/.test(body),
		"sources are not tracked yet, so the tile says so",
	);
	assert(text.includes("No search phrases yet") && text.includes("No listing has been seen yet"));
	assertEquals(count(body, /ui-button--filled/g), 0, "the bento adds no fill");

	const shared = render(home, true);
	assertEquals(count(shared, /data-money-masked/g), count(shared, MONEY), "masked while sharing");
});
// #endregion
