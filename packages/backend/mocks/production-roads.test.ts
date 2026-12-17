import { assert, assertEquals } from "@std/assert";
import { FeedbackBoardQuerySchema } from "@projective/types/community";
import type { ConversationListParams } from "@projective/types/messaging";
import type { InstantiateServiceInput } from "@projective/types/services";
import {
	FIXTURES_REFUSED_REASON,
	fixturesRefused,
	fixturesRefusedMessage,
	isFixturesRefused,
} from "../core/fixture-road.ts";
import { ArcCache } from "../core/cache.ts";
import { type BackendGate, MOCK_DOMAINS, MOCK_REGISTRY, type MockDomain } from "./registry.ts";
import { ANONYMOUS_READER, type ReadActor } from "../services/read-actor.ts";
import { AuthBackendService } from "../services/auth/AuthBackendService.ts";
import { draftOf } from "../services/booking/BookingBackendService.ts";
import { CatalogueAnalyticsBackendService } from "../services/catalogue/CatalogueAnalyticsBackendService.ts";
import { NotificationInboxBackendService } from "../services/comms/NotificationInboxBackendService.ts";
import { FeedbackBackendService } from "../services/community/FeedbackBackendService.ts";
import { ContactBackendService } from "../services/contact/ContactBackendService.ts";
import { StageFundingBackendService } from "../services/finance/stage-funding.ts";
import { LegalAcceptanceBackendService } from "../services/legal/LegalAcceptanceBackendService.ts";
import { createPublicMetricsService } from "../services/marketing/PublicMetricsService.ts";
import { MessagingBackendService } from "../services/messaging/MessagingBackendService.ts";
import { NewsletterBackendService } from "../services/newsletter/NewsletterBackendService.ts";
import { PromotionsBackendService } from "../services/promotions/PromotionsBackendService.ts";
import { ProjectBackendService } from "../services/projects/ProjectBackendService.ts";
import { instantiateDraft, resetDraftStore } from "../services/projects/draft-store.ts";
import { InterestBackendService } from "../services/search/InterestBackendService.ts";
import { SessionBackendService } from "../services/sessions/SessionBackendService.ts";
import { NotificationCenterBackendService } from "../services/user/NotificationCenterBackendService.ts";
import { channelThread } from "../services/workspace/live-channels.ts";
import { SlidingWindowLimiter } from "../core/rate-limit.ts";
import { test } from "@projective/testing";
import process from "node:process";

/**
 * LD4 (PRD-B5): in production no domain's fixture road is reachable. Every registry entry with a
 * fixture road carries a production ruling; each one that `refuses` has a representative call here,
 * which under `DENO_ENV=production` with every gate off answers the fixtures refusal (a 503 naming
 * the domain, or a thrown `FixturesRefusedError`), and under `DENO_ENV=development` still answers from
 * its fixture road. A new fixture road fails the first test until it is ruled, and a new refusing
 * road fails the second until it has a probe here.
 */

// #region Environment
const GATES: readonly BackendGate[] = [
	"AUTH_BACKEND_LIVE",
	"EXPLORE_BACKEND_LIVE",
	"PROJECTS_BACKEND_LIVE",
	"MESSAGING_BACKEND_LIVE",
	"CATALOGUE_BACKEND_LIVE",
	"NEWSLETTER_BACKEND_LIVE",
	"FINANCE_BACKEND_LIVE",
	"FILES_BACKEND_LIVE",
	"INTEGRATIONS_BACKEND_LIVE",
	"LOGGING_BACKEND_LIVE",
	"EDITORIAL_BACKEND_LIVE",
	"COMMUNITY_BACKEND_LIVE",
	"CONTACT_BACKEND_LIVE",
];

/** Every gate off, no database configured, no mock switch: only the environment name differs. */
function gatesOff(denoEnv: string): Record<string, string | undefined> {
	return {
		...Object.fromEntries(GATES.map((gate) => [gate, "false"])),
		USE_MOCKS: undefined,
		VITE_USE_MOCKS: undefined,
		SUPABASE_URL: undefined,
		SUPABASE_ANON_KEY: undefined,
		DENO_ENV: denoEnv,
	};
}

/** Run `fn` with these variables set (`undefined` deletes one), restoring every one afterwards. */
async function withEnv<T>(
	vars: Record<string, string | undefined>,
	fn: () => Promise<T>,
): Promise<T> {
	const prior = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
	const apply = (values: Record<string, string | undefined>) => {
		for (const [key, value] of Object.entries(values)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	};
	apply(vars);
	try {
		return await fn();
	} finally {
		apply(prior);
	}
}
// #endregion

// #region Probes
const ADA = "00000000-0000-4000-8000-00000000ada0";
const member: ReadActor & { accessToken: string } = {
	userId: ADA,
	contextId: ADA,
	contextType: "personal",
	accessToken: "token",
};
const SERVICE_ID = "svc-production-roads";

/** The one call per refusing domain that reaches its fixture road when the road is open. */
const PROBES: Record<string, () => Promise<unknown>> = {
	auth: () =>
		AuthBackendService.authenticate({
			identifier: "ada@example.com",
			password: "x",
			redirectTo: "/",
		}),
	booking: async () => {
		// The draft a stub instantiate left behind: development reads it back, production never does.
		resetDraftStore();
		instantiateDraft(
			{ serviceId: SERVICE_ID, idempotencyKey: "production-roads-0001" } as InstantiateServiceInput,
			{
				serviceId: SERVICE_ID,
				title: "Brand refresh",
				stageCount: 1,
				userId: ADA,
				workspaceId: null,
			},
		);
		const draft = await draftOf(
			{ id: SERVICE_ID } as Parameters<typeof draftOf>[0],
			{ blueprintId: null } as Parameters<typeof draftOf>[1],
			{ userId: ADA, handle: "ada" },
		);
		resetDraftStore();
		return draft ?? fixturesRefused("booking");
	},
	catalogue: () => CatalogueAnalyticsBackendService.digest(member, "GBP"),
	comms: () => NotificationInboxBackendService.summary(member),
	community: () =>
		FeedbackBackendService.board(FeedbackBoardQuerySchema.parse({}), ANONYMOUS_READER),
	contact: () =>
		ContactBackendService.submit(
			{
				intent: "support",
				name: "Ada",
				email: "ada@example.com",
				topic: "escrow-and-payments",
				message: "Our payout has not arrived seven days after approval.",
			},
			member,
			{ clientKey: "203.0.113.7" },
			{
				engagements: () => Promise.resolve([]),
				limiters: {
					ip: new SlidingWindowLimiter({ max: 100, windowMs: 60_000 }),
					email: new SlidingWindowLimiter({ max: 100, windowMs: 60_000 }),
					attachments: new SlidingWindowLimiter({ max: 100, windowMs: 60_000 }),
				},
			},
		),
	finance: () =>
		StageFundingBackendService.quoteTicket({ project: "prj-nope", ticket: "tkt-nope" }, member),
	legal: () =>
		LegalAcceptanceBackendService.reaccept({
			acceptTerms: true,
			redirectTo: "/",
			accessToken: member.accessToken,
		}),
	marketing: async () => {
		const warned: string[] = [];
		const result = await createPublicMetricsService({
			cache: new ArcCache<unknown>({ maxEntries: 4, ttlMs: 60_000 }),
			warn: (message) => warned.push(message),
		}).get();
		// The service's own catch turns the refusal into its 503; the warning names why.
		return !result.ok && warned.includes(fixturesRefusedMessage("marketing"))
			? fixturesRefused("marketing")
			: result;
	},
	messaging: () => MessagingBackendService.conversations({} as ConversationListParams, member),
	newsletter: () =>
		NewsletterBackendService.subscribe({ email: "reader@example.com" }, {
			limiter: new SlidingWindowLimiter({ max: 100, windowMs: 60_000 }),
			captcha: () => Promise.resolve(null),
		}),
	projects: () => ProjectBackendService.detail("prj-production-roads", member),
	promotions: () =>
		PromotionsBackendService.record({
			sessionId: "session-production-roads",
			events: [{ kind: "view", token: "token-production-roads" }],
		}, member),
	search: () =>
		InterestBackendService.record({
			sessionId: "session-production-roads",
			surface: "explore.home",
			events: [{ name: "discovery.rail_depth", rail: "services", depth: 0.5, items: 8, at: 1 }],
		}, member),
	sessions: () =>
		SessionBackendService.workspace("prj-production-roads", member, {
			projectId: "prj-production-roads",
			kind: "normal",
			viewerIsClient: true,
		}),
	user: () => NotificationCenterBackendService.center(member),
	workspace: () => channelThread("team", "northwind", "general", member),
};

/** Whether a probe's answer is the fixtures refusal for `domain`. */
async function refusedBy(domain: MockDomain, probe: () => Promise<unknown>): Promise<boolean> {
	let outcome: unknown;
	try {
		outcome = await probe();
	} catch (error) {
		if (isFixturesRefused(error)) return error.domain === domain;
		throw error;
	}
	const result = outcome as { ok?: boolean; status?: number; details?: Record<string, unknown> };
	return result?.ok === false && result.status === 503 &&
		result.details?.reason === FIXTURES_REFUSED_REASON && result.details?.domain === domain;
}
// #endregion

const refusing = MOCK_DOMAINS.filter((d) => MOCK_REGISTRY[d].production?.road === "refuses");

test("every fixture road carries a production ruling, and only these three serve", () => {
	for (const domain of MOCK_DOMAINS) {
		const info = MOCK_REGISTRY[domain];
		assertEquals(
			info.production !== undefined,
			info.fixtureRoad,
			`${domain}: a production ruling exactly when there is a fixture road`,
		);
		if (info.production?.road === "refuses") assert(info.production.message.length > 0, domain);
		if (info.production?.road === "serves") assert(info.production.why.length > 0, domain);
	}
	// Editorial's authored content, files' "not checked" verdict and logging's console sink are the
	// ruled exceptions (Decision #738). A fourth needs a ruling of its own, not an edit here.
	assertEquals(
		MOCK_DOMAINS.filter((d) => MOCK_REGISTRY[d].production?.road === "serves"),
		["editorial", "files", "logging"],
	);
});

test("every refusing road has a representative call here", () => {
	assertEquals(Object.keys(PROBES).sort(), [...refusing].sort());
});

for (const domain of refusing) {
	test(`production, gates off: ${domain}'s fixture road answers 503`, async () => {
		const probe = PROBES[domain];
		assert(probe, `${domain} has no probe`);
		const refused = await withEnv(gatesOff("production"), () => refusedBy(domain, probe));
		assert(refused, `${domain}: production must refuse rather than serve its fixture road`);
	});

	test(`DENO_ENV unset, gates off: ${domain}'s fixture road answers 503`, async () => {
		const probe = PROBES[domain];
		assert(probe, `${domain} has no probe`);
		const refused = await withEnv(gatesOff(""), async () => {
			delete process.env.DENO_ENV;
			return await refusedBy(domain, probe);
		});
		assert(refused, `${domain}: an unset DENO_ENV counts as production`);
	});

	test(`development, gates off: ${domain} still answers from its fixture road`, async () => {
		const probe = PROBES[domain];
		assert(probe, `${domain} has no probe`);
		const refused = await withEnv(
			gatesOff("development"),
			() =>
				refusedBy(domain, probe).catch((error) => {
					// A workspace channel reads its entity live (ungated) before its gate, so with no
					// database development fails that read: a failure, never the fixtures refusal.
					if (domain === "workspace" && !isFixturesRefused(error)) return false;
					throw error;
				}),
		);
		assert(!refused, `${domain}: development keeps its fixture road`);
	});
}
