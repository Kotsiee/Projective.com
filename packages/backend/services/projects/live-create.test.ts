import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { CreateProjectSchema } from "@projective/types/projects";
import type { CreateProject } from "@projective/types/projects";
import type { ReadActor } from "../read-actor.ts";
import { createProjectPayload, insertProject } from "./live-writes.ts";

/**
 * live-create_test — the Quick-Init create's live path: ONE `projects.create_project` call, so the
 * project, its root stage and both rooms commit together or not at all.
 *
 * The fake sits at `globalThis.fetch`, so the real supabase-js builder is what `insertProject` talks
 * to. The contract half reads the migration text, so a key renamed on either side fails without a
 * database.
 */

// #region Fake PostgREST
interface FakeRequest {
	method: string;
	schema: string;
	name: string;
	rpc: boolean;
	body: unknown;
}

interface PgFailure {
	fail: true;
	status: number;
	body: { code: string; message: string; details: string | null; hint: string | null };
}

function pgFail(code: string, message: string, status = 400): PgFailure {
	return { fail: true, status, body: { code, message, details: null, hint: null } };
}

function isFailure(value: unknown): value is PgFailure {
	return typeof value === "object" && value !== null && (value as PgFailure).fail === true;
}

const ENV_KEYS = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"] as const;

async function withPostgrest<T>(
	routes: Record<string, unknown>,
	body: (calls: FakeRequest[]) => Promise<T>,
): Promise<T> {
	const calls: FakeRequest[] = [];
	const realFetch = globalThis.fetch;
	const savedEnv = ENV_KEYS.map((key) => [key, Deno.env.get(key)] as const);
	Deno.env.set("SUPABASE_URL", "http://postgrest.fake");
	Deno.env.set("SUPABASE_ANON_KEY", "XXXX-XXXX");
	Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "XXXX-XXXX");

	globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
		const request = new Request(input, init);
		const path = new URL(request.url).pathname.replace(/^\/rest\/v1\//, "");
		const rpc = path.startsWith("rpc/");
		const text = await request.text();
		const req: FakeRequest = {
			method: request.method,
			schema: request.headers.get("content-profile") ?? request.headers.get("accept-profile") ??
				"public",
			name: rpc ? path.slice(4) : path,
			rpc,
			body: text ? JSON.parse(text) : null,
		};
		calls.push(req);
		const key = `${req.schema}.${rpc ? "rpc." : ""}${req.name}`;
		const answer = key in routes ? routes[key] : null;
		const status = isFailure(answer) ? answer.status : 200;
		return new Response(JSON.stringify(isFailure(answer) ? answer.body : answer), {
			status,
			headers: { "content-type": "application/json" },
		});
	};

	try {
		return await body(calls);
	} finally {
		globalThis.fetch = realFetch;
		for (const [key, value] of savedEnv) {
			if (value === undefined) Deno.env.delete(key);
			else Deno.env.set(key, value);
		}
	}
}

async function quietly<T>(run: () => Promise<T>): Promise<T> {
	const real = console.error;
	console.error = () => {};
	try {
		return await run();
	} finally {
		console.error = real;
	}
}
// #endregion

// #region Fixtures
const OWNER: ReadActor & { accessToken: string } = {
	userId: "11111111-1111-4111-8111-111111111111",
	contextId: "",
	contextType: "personal",
	accessToken: "XXXX-XXXX",
};
const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const SLUG = "prj-crea7e2345";
const RPC = "projects.rpc.create_project";

/**
 * The create's clearance before the door (T&S SN4): the owner, verified, and the screen with the gate
 * off in development, so these tests reach the door; the screen's own refusal is tested below.
 */
const CLEAR = {
	acting: () => Promise.resolve({ ok: true as const, userId: OWNER.userId }),
	screen: { development: true, gate: false },
};

function payloadOf(overrides: Record<string, unknown> = {}): CreateProject {
	return CreateProjectSchema.parse({
		title: "Northwind Rebrand",
		format: "pipeline",
		currency: "GBP",
		...overrides,
	});
}

function sentPayload(calls: FakeRequest[]): Record<string, unknown> {
	const call = calls.find((c) => c.rpc && c.name === "create_project");
	assert(call, "create_project was never called");
	return (call.body as { payload: Record<string, unknown> }).payload;
}
// #endregion

// #region One transaction
Deno.test("a create is exactly one create_project call — no follow-up stage or room writes", async () => {
	await withPostgrest({ [RPC]: { id: PROJECT_ID, slug: SLUG } }, async (calls) => {
		const outcome = await insertProject(OWNER, payloadOf(), CLEAR);
		assertEquals(outcome, { data: { id: PROJECT_ID, slug: SLUG, invitation: null } });
		assertEquals(calls.length, 1);
		assertEquals(calls[0].schema, "projects");
		assertEquals(calls[0].name, "create_project");
	});
});

Deno.test("a refused create returns the refusal and writes nothing else", async () => {
	await withPostgrest({ [RPC]: pgFail("23514", "Name your project.") }, async (calls) => {
		const outcome = await insertProject(OWNER, payloadOf(), CLEAR);
		assert(outcome && "refusal" in outcome);
		assertEquals(outcome.refusal.status, 422);
		assertEquals(calls.length, 1);
	});
});

Deno.test("a workspace the caller does not belong to is a 403 in the database's words", async () => {
	await withPostgrest(
		{ [RPC]: pgFail("42501", "You are not an active member of this team") },
		async () => {
			const outcome = await insertProject(OWNER, payloadOf(), CLEAR);
			assert(outcome && "refusal" in outcome);
			assertEquals(outcome.refusal.status, 403);
		},
	);
});

Deno.test("an RPC that answers without a project is a refusal, never a success", async () => {
	await withPostgrest({ [RPC]: null }, async () => {
		const outcome = await quietly(() => insertProject(OWNER, payloadOf(), CLEAR));
		assert(outcome && "refusal" in outcome);
		assert(outcome.refusal.status >= 500);
	});
});

Deno.test("a returned slug that is not a prj- address is refused rather than navigated to", async () => {
	await withPostgrest({ [RPC]: { id: PROJECT_ID, slug: PROJECT_ID } }, async () => {
		const outcome = await quietly(() => insertProject(OWNER, payloadOf(), CLEAR));
		assert(outcome && "refusal" in outcome);
	});
});
// #endregion

Deno.test("the brief is screened before the door: a flagged title writes nothing (T&S SN4)", async () => {
	await withPostgrest({ [RPC]: { id: PROJECT_ID, slug: SLUG } }, async (calls) => {
		const flagged = {
			status: "success",
			request: { id: "req_1" },
			moderation_classes: {
				available: ["sexual", "discriminatory", "insulting", "violent", "toxic"],
				sexual: 0.01,
				discriminatory: 0.95,
				insulting: 0.01,
				violent: 0.01,
				toxic: 0.01,
			},
		};
		const outcome = await quietly(() =>
			insertProject(OWNER, payloadOf(), {
				acting: CLEAR.acting,
				screen: {
					development: false,
					gate: true,
					config: { apiUser: "1234567", apiSecret: "s3cret-".repeat(4) },
					thresholds: () =>
						Promise.resolve({
							image: { nazi: 0.75 },
							text: { discriminatory: 0.75 },
							textLanguages: ["en" as const],
						}),
					fetch: () => Promise.resolve(Response.json(flagged)),
				},
			})
		);
		assert(outcome && "refusal" in outcome);
		assertEquals(outcome.refusal.status, 422);
		assert(outcome.refusal.errors?.title);
		assertEquals(calls.length, 0, "nothing reached the door");
	});
});

Deno.test("the door is called as the service role for the verified owner (p_actor)", async () => {
	await withPostgrest({ [RPC]: { id: PROJECT_ID, slug: SLUG } }, async (calls) => {
		await insertProject(OWNER, payloadOf(), CLEAR);
		assertEquals((calls[0].body as { p_actor: string }).p_actor, OWNER.userId);
	});
});
// #endregion

// #region The payload
Deno.test("a pipeline's baseline prices the root stage only", async () => {
	await withPostgrest({ [RPC]: { id: PROJECT_ID, slug: SLUG } }, async (calls) => {
		await insertProject(OWNER, payloadOf({ baselineAmountCents: 12_000 }), CLEAR);
		const sent = sentPayload(calls);
		assertEquals(sent.format, "pipeline");
		assertEquals(sent.structure_variation, "standard");
		assertEquals(sent.currency, "GBP");
		assertEquals(sent.budget_type, "fixed_price");
		assertEquals(sent.budget_amount_cents, null);
		assertEquals(sent.stages, [{
			name: "Stage 1",
			description: { html: "" },
			description_text: "",
			unit_price_cents: 12_000,
		}]);
	});
});

Deno.test("a one-off's baseline is the project budget AND the root stage's price", () => {
	const sent = createProjectPayload(payloadOf({ format: "one_off", baselineAmountCents: 250_000 }));
	assertEquals(sent.budget_amount_cents, 250_000);
	assertEquals(sent.structure_variation, "one_off");
	assertEquals((sent.stages as Array<Record<string, unknown>>)[0].name, "Delivery");
	assertEquals((sent.stages as Array<Record<string, unknown>>)[0].unit_price_cents, 250_000);
});

Deno.test("a Task maps to the stage-less structure", () => {
	const sent = createProjectPayload(payloadOf({ format: "one_off", hasStages: false }));
	assertEquals(sent.structure_variation, "single_task");
});

Deno.test("an unwritten brief sends no description, and a written one sends both columns", () => {
	assertEquals("description" in createProjectPayload(payloadOf()), false);
	const sent = createProjectPayload(payloadOf({ description: "Rework the wallet <flows>" }));
	assertEquals(typeof (sent.description as { html: string }).html, "string");
	assertStringIncludes(String(sent.description_text), "Rework the wallet");
});

Deno.test("the invitee never reaches the create RPC — it is a follow-up, not part of the row", () => {
	const sent = createProjectPayload(payloadOf({ inviteeHandle: "@juno" }));
	assertEquals(JSON.stringify(sent).includes("juno"), false);
});

Deno.test("a business scope bills the draft to that business; nothing else carries one (#724)", () => {
	const business = "3f1c2b4a-5d6e-4f70-8a91-b2c3d4e5f607";
	const billed = createProjectPayload(payloadOf({ scopeType: "business", scopeId: business }));
	assertEquals(billed.client_business_id, business);
	// The quick-create default (personal scope), a personal project, and a malformed id carry none.
	assertEquals("client_business_id" in createProjectPayload(payloadOf()), false);
	assertEquals(
		"client_business_id" in
			createProjectPayload(payloadOf({ scopeType: "business", scopeId: business, personal: true })),
		false,
	);
	assertEquals(
		"client_business_id" in
			createProjectPayload(payloadOf({ scopeType: "business", scopeId: "atlaslabs" })),
		false,
	);
});
// #endregion

// #region Contract with the SQL
const REPO = new URL("../../../../", import.meta.url);
const RPC_SQL = "supabase/migrations/00001100_functions_projects_read_access.sql";

/** The body the service-role door runs (`projects.fn_create_project`, T&S SN4). */
function createProjectBody(): string {
	const sql = Deno.readTextFileSync(new URL(RPC_SQL, REPO)).replaceAll("\r\n", "\n");
	const start = sql.indexOf(
		"CREATE OR REPLACE FUNCTION projects.fn_create_project (payload jsonb)",
	);
	assert(start >= 0, `projects.fn_create_project is no longer defined in ${RPC_SQL}`);
	const end = sql.indexOf("\n$$;", start);
	assert(end > start, "fn_create_project has no terminating $$;");
	return sql.slice(start, end);
}

Deno.test("every key the payload sends is one create_project reads", () => {
	const body = createProjectBody();
	const sent = createProjectPayload(
		payloadOf({ format: "one_off", baselineAmountCents: 100, description: "Brief" }),
	);
	for (const key of Object.keys(sent)) {
		assert(
			body.includes(`payload->>'${key}'`) || body.includes(`payload->'${key}'`) ||
				body.includes(`payload ? '${key}'`),
			`create_project does not read payload key "${key}"`,
		);
	}
	for (const key of Object.keys((sent.stages as Array<Record<string, unknown>>)[0])) {
		assert(
			body.includes(`v_stage->>'${key}'`) || body.includes(`v_stage->'${key}'`),
			`create_project does not read stage key "${key}"`,
		);
	}
});

Deno.test("create_project opens the stage room and the Discussion room inside the same function", () => {
	const body = createProjectBody();
	assertStringIncludes(
		body,
		"PERFORM comms.get_or_create_project_channel(v_project_id, v_stage_id, v_stage_name);",
	);
	assertStringIncludes(
		body,
		"PERFORM comms.get_or_create_project_channel(v_project_id, NULL, 'Discussion');",
	);
	assertStringIncludes(body, "security.mint_slug('prj')");
	assertStringIncludes(body, "'draft'::project_status");
});

Deno.test("create_project is the service role's door, acting for the person it is passed", () => {
	const sql = Deno.readTextFileSync(new URL(RPC_SQL, REPO)).replaceAll("\r\n", "\n");
	assertStringIncludes(
		sql,
		"CREATE OR REPLACE FUNCTION projects.create_project(p_actor uuid, payload jsonb)",
	);
	assertStringIncludes(sql, "v_out := projects.fn_create_project (payload);");
	const grants = Deno.readTextFileSync(
		new URL("supabase/migrations/00002510_permissions_function_grants.sql", REPO),
	);
	assert(
		/REVOKE ALL ON FUNCTION projects\.create_project \(uuid, jsonb\) FROM PUBLIC, anon, authenticated;/
			.test(grants),
	);
	assert(
		/GRANT EXECUTE ON FUNCTION projects\.create_project \(uuid, jsonb\) TO service_role;/.test(
			grants,
		),
	);
});
// #endregion

// #region Linked projects (Decision #678)
const PIPELINE_ID = "44444444-4444-4444-8444-444444444444";
const TICKET_ID = "55555555-5555-4555-8555-555555555555";
const LINK = { projectSlug: "prj-p2pe33ne23", ticketSlug: "tkt-t2cket2345" };

/** A refusal the create door raises over the link, with its DETAIL. */
function linkFail(code: string, message: string): PgFailure {
	return { fail: true, status: 400, body: { code, message, details: "link_source", hint: null } };
}

Deno.test("a linked create resolves both slugs under the creator's JWT and sends the ids", async () => {
	await withPostgrest({
		"projects.projects": [{ id: PIPELINE_ID }],
		"projects.tickets": [{ id: TICKET_ID }],
		[RPC]: { id: PROJECT_ID, slug: SLUG },
	}, async (calls) => {
		const outcome = await insertProject(
			OWNER,
			payloadOf({ format: "one_off", source: LINK }),
			CLEAR,
		);
		assertEquals(outcome, { data: { id: PROJECT_ID, slug: SLUG, invitation: null } });
		const sent = sentPayload(calls);
		assertEquals(sent.source_project_id, PIPELINE_ID);
		assertEquals(sent.source_ticket_id, TICKET_ID);
		// The slugs never reach the door, and the reads ran as the creator rather than the service role.
		assertEquals(JSON.stringify(sent).includes("prj-p2pe33ne23"), false);
		assertEquals(calls.filter((c) => !c.rpc).map((c) => c.name), ["projects", "tickets"]);
	});
});

Deno.test("a project-level link sends the pipeline alone", () => {
	const sent = createProjectPayload(payloadOf(), { projectId: PIPELINE_ID, ticketId: null });
	assertEquals(sent.source_project_id, PIPELINE_ID);
	assertEquals("source_ticket_id" in sent, false);
	const plain = createProjectPayload(payloadOf());
	assertEquals("source_project_id" in plain || "source_ticket_id" in plain, false);
});

Deno.test("a pipeline the creator cannot read is refused before the door", async () => {
	await withPostgrest(
		{ "projects.projects": [], [RPC]: { id: PROJECT_ID, slug: SLUG } },
		async (calls) => {
			const outcome = await insertProject(OWNER, payloadOf({ source: LINK }), CLEAR);
			assert(outcome && "refusal" in outcome);
			assertEquals(outcome.refusal.status, 403);
			assertEquals(outcome.refusal.errors?.source, "not_permitted");
			assertEquals(calls.some((c) => c.rpc), false, "nothing reached the door");
		},
	);
});

Deno.test("a ticket of another pipeline is refused on the source field", async () => {
	await withPostgrest(
		{ "projects.projects": [{ id: PIPELINE_ID }], "projects.tickets": [] },
		async (calls) => {
			const outcome = await insertProject(OWNER, payloadOf({ source: LINK }), CLEAR);
			assert(outcome && "refusal" in outcome);
			assertEquals(outcome.refusal.status, 422);
			assertEquals(outcome.refusal.errors?.source, "link_source");
			assertEquals(calls.some((c) => c.rpc), false);
		},
	);
});

Deno.test("the door's link refusals land on the source field: 403 for authority, 422 for a rule", async () => {
	const routes = (fail: PgFailure) => ({
		"projects.projects": [{ id: PIPELINE_ID }],
		"projects.tickets": [{ id: TICKET_ID }],
		[RPC]: fail,
	});
	await withPostgrest(
		routes(linkFail("42501", "You can only link a project to a pipeline you manage.")),
		async () => {
			const outcome = await insertProject(OWNER, payloadOf({ source: LINK }), CLEAR);
			assert(outcome && "refusal" in outcome);
			assertEquals(outcome.refusal.status, 403);
			assertEquals(outcome.refusal.errors, { source: "not_permitted" });
		},
	);
	await withPostgrest(
		routes(
			linkFail("23514", "That ticket was archived. Choose another, or link to the pipeline alone."),
		),
		async () => {
			const outcome = await insertProject(OWNER, payloadOf({ source: LINK }), CLEAR);
			assert(outcome && "refusal" in outcome);
			assertEquals(outcome.refusal.status, 422);
			assertEquals(outcome.refusal.errors, { source: "link_source" });
			assertStringIncludes(outcome.refusal.message, "archived");
		},
	);
});

Deno.test("both link keys are ones create_project reads", () => {
	const body = createProjectBody();
	const sent = createProjectPayload(payloadOf(), { projectId: PIPELINE_ID, ticketId: TICKET_ID });
	for (const key of ["source_project_id", "source_ticket_id"]) {
		assert(
			key in sent && body.includes(`payload->>'${key}'`),
			`create_project does not read "${key}"`,
		);
	}
});
// #endregion

// #region Files carried into a linked project (Decision #679)
const FILE_A = "a1111111-1111-4111-8111-111111111111";
const FILE_B = "b2222222-2222-4222-8222-222222222222";

Deno.test("a ticket link carries the ticked files, each once, to the door", () => {
	const sent = createProjectPayload(
		payloadOf({ source: { ...LINK, fileIds: [FILE_A, FILE_B, FILE_A] } }),
		{ projectId: PIPELINE_ID, ticketId: TICKET_ID },
	);
	assertEquals(sent.carry_file_ids, [FILE_A, FILE_B]);
});

Deno.test("no ticked file, or no ticket, carries nothing", () => {
	const none = createProjectPayload(payloadOf({ source: LINK }), {
		projectId: PIPELINE_ID,
		ticketId: TICKET_ID,
	});
	assertEquals("carry_file_ids" in none, false);
	// The schema refuses files without a ticket; the builder drops them too, should one get past it.
	const input = payloadOf({ source: { projectSlug: LINK.projectSlug } });
	const projectLevel = createProjectPayload(
		{ ...input, source: { projectSlug: LINK.projectSlug, fileIds: [FILE_A] } },
		{ projectId: PIPELINE_ID, ticketId: null },
	);
	assertEquals("carry_file_ids" in projectLevel, false);
});

Deno.test("carry_file_ids is a key create_project reads", () => {
	assertStringIncludes(createProjectBody(), "payload->'carry_file_ids'");
});

Deno.test("the door's refusal of a carried file lands on the source field as a 422", async () => {
	await withPostgrest({
		"projects.projects": [{ id: PIPELINE_ID }],
		"projects.tickets": [{ id: TICKET_ID }],
		[RPC]: {
			fail: true,
			status: 400,
			body: {
				code: "23514",
				message: "One of those files is no longer on the ticket.",
				details: "carry_files",
				hint: null,
			},
		},
	}, async () => {
		const outcome = await insertProject(
			OWNER,
			payloadOf({ source: { ...LINK, fileIds: [FILE_A] } }),
			CLEAR,
		);
		assert(outcome && "refusal" in outcome);
		assertEquals(outcome.refusal.status, 422);
		assertEquals(outcome.refusal.errors, { source: "carry_files" });
		assertStringIncludes(outcome.refusal.message, "no longer on the ticket");
	});
});
// #endregion
