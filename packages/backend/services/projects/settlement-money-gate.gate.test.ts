import { assert, assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { readdir, readFile } from "node:fs/promises";

/**
 * The money switch's static gate over the projects services (PRD-B7, Decision #734): the twin of
 * `services/finance/money-gate.gate.test.ts` for the money a project's lifecycle moves.
 *
 * Two halves:
 *
 * - **SQL.** Every door a projects service calls is classified from the consolidated migrations: it
 *   moves money when its body, or a function it calls (followed through direct calls, not triggers),
 *   calls a finance escrow primitive (`finance.fn_release_*`, `fn_refund_*`, `fn_hold_*`, `fn_bind_*`,
 *   `fn_reserve_*`, `fn_settle_*`, `fn_activate_*`) or writes an escrow, wallet, transaction or pending
 *   release row. Such a door must be in {@link MONEY_DOORS} (gated) or {@link NOT_GATED} (with the
 *   reason it is not). A new door that moves money fails here until someone decides.
 * - **TypeScript.** Each {@link MONEY_DOORS} door is called only from its `live-settlement.ts` helper,
 *   and every `ProjectBackendService` step that calls that helper asks `moneyStepRefused` before it.
 *
 * `settlement-money-gate.test.ts` proves the behaviour: with the switch off each gated step answers
 * 503 before any request, and the steps that move no money still reach their doors.
 */

// #region Contract
/** The doors that move money and are gated, each with the `live-settlement.ts` helper that calls it. */
const MONEY_DOORS: Readonly<Record<string, string>> = {
	review_submission: "reviewSubmissionRow",
	approve_stage: "approveStageRow",
	open_stage: "openStageRow",
	cancel_stage_fair_exit: "exitStageRow",
	cancel_ticket_fair_exit: "exitTicketRow",
	contest_fair_exit: "contestFairExitRow",
	cancel_project: "cancelProjectRow",
};

/**
 * Doors whose SQL can reach money but that the switch does not gate, with the reason. Each is a
 * board or roster write that settles money first only when the thing it removes holds some; FLAG (b)
 * of Decision #734 puts them, and the ticket triggers' claim and move money, to the owner.
 */
const NOT_GATED: Readonly<Record<string, string>> = {
	delete_stage:
		"Archiving a stage refunds what its tickets hold (fn_archive_stage). Outside the ruling's named steps; FLAG (b), awaiting the owner.",
	delete_ticket:
		"Archiving a ticket settles it first: unstarted work refunded, started work under its Fair Exit (fn_ticket_close_with_history). FLAG (b), awaiting the owner.",
	remove_project_member:
		"Removing a seat settles its tickets first, as delete_ticket does (release_ticket_to_backlog). FLAG (b), awaiting the owner.",
	apply_write_batch:
		"The board's batch carries stage deletes (delete_stage) and ticket moves. FLAG (b), awaiting the owner.",
	answer_ticket_due_date:
		"An agreed due date re-stamps a deadline bonus and refunds one that can no longer be met (fn_stamp_bonus_deadline). FLAG (b), awaiting the owner.",
};

/** Doors of the settlement region the scan must classify as moving NO money (their JSDoc says so). */
const KNOWN_NO_MONEY = [
	"request_paid_revision",
	"copy_deliverables_to_source",
	"complete_project",
	"reopen_project",
	"preview_stage_fair_exit",
	"preview_ticket_fair_exit",
	"preview_project_cancel",
	"preview_project_complete",
];

const GATE = /\bmoneyStepRefused\s*[<(]/;
const PRIMITIVE = /^finance\.fn_(?:release|refund|hold|bind|reserve|settle|activate)_(?!allowance)/;
const MONEY_WRITE = [
	/\bUPDATE\s+finance\.(?:escrows|wallets|pending_releases)\b/i,
	/\bINSERT\s+INTO\s+finance\.(?:escrows|transactions|pending_releases)\b/i,
];
// #endregion

// #region SQL scan
/** Every function's body (all its definitions), keyed `schema.name`, comments stripped. */
async function functionBodies(): Promise<Map<string, string>> {
	const dir = new URL("../../../../supabase/migrations/", import.meta.url);
	const names: string[] = [];
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		if (entry.isFile() && entry.name.endsWith(".sql")) names.push(entry.name);
	}
	names.sort();
	const sql = (await Promise.all(names.map((n) => readFile(new URL(n, dir), "utf8")))).join("\n")
		.split(/\r?\n/).map((line) => line.replace(/--.*$/, "")).join("\n");
	const create = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+([a-z_]+)\.([a-z0-9_]+)\s*\(/gi;
	const starts = [...sql.matchAll(create)].map((m) => ({ name: `${m[1]}.${m[2]}`, at: m.index! }));
	const bodies = new Map<string, string>();
	starts.forEach((start, i) => {
		let end = i + 1 < starts.length ? starts[i + 1].at : sql.length;
		const segment = sql.slice(start.at, end);
		const open = /\bAS\s+(\$[A-Za-z_]*\$)/i.exec(segment);
		if (open) {
			const close = segment.indexOf(open[1], open.index + open[0].length);
			if (close > 0) end = start.at + close + open[1].length;
		}
		bodies.set(start.name, (bodies.get(start.name) ?? "") + sql.slice(start.at, end));
	});
	return bodies;
}

/** Whether every definition of `name` is `STABLE` or `IMMUTABLE`, so it cannot write. */
function readOnly(body: string): boolean {
	const heads = body.split(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION/i).slice(1).map((part) => {
		const at = part.search(/\bAS\s+\$/i);
		return part.slice(0, at < 0 ? 600 : at);
	});
	return heads.length > 0 && heads.every((head) => /\b(?:STABLE|IMMUTABLE)\b/i.test(head));
}

/** The money a door reaches through direct calls: the first primitive or money write found, or null. */
function moneyReach(door: string, bodies: ReadonlyMap<string, string>): string | null {
	const seen = new Set<string>();
	const queue: [string, string][] = [[door, door]];
	while (queue.length) {
		const [name, path] = queue.shift()!;
		if (seen.has(name)) continue;
		seen.add(name);
		if (PRIMITIVE.test(name)) return path;
		const body = bodies.get(name) ?? "";
		const write = MONEY_WRITE.find((pattern) => pattern.test(body));
		if (write) return `${path} (${write.exec(body)![0]})`;
		for (const call of body.matchAll(/\b([a-z_]+)\.([a-z0-9_]+)\s*\(/g)) {
			const callee = `${call[1]}.${call[2]}`;
			if (callee !== name && bodies.has(callee)) queue.push([callee, `${path} > ${callee}`]);
		}
	}
	return null;
}
// #endregion

// #region TypeScript scan
/** The projects services' sources (no tests), by file name. */
async function projectSources(): Promise<Map<string, string>> {
	const dir = new URL("./", import.meta.url);
	const out = new Map<string, string>();
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		if (!entry.isFile() || !entry.name.endsWith(".ts") || entry.name.endsWith(".test.ts")) continue;
		out.set(entry.name, await readFile(new URL(entry.name, dir), "utf8"));
	}
	return out;
}

const DECLARATION = [
	/^(?:export\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/,
	/^(?:export\s+)?(?:const|let)\s+([A-Za-z_$][\w$]*)\s*[=:]/,
	/^\t(?:static\s+)(?:async\s+)?([A-Za-z_$][\w$]*)\s*[<(]/,
];

/** A reference at `index` in `source`: the declaration enclosing it and its text up to the reference. */
function enclosing(source: string, index: number): { name: string; before: string } {
	const lines = source.slice(0, index).split("\n");
	for (let i = lines.length - 1; i >= 0; i--) {
		for (const pattern of DECLARATION) {
			const match = pattern.exec(lines[i]);
			if (match) return { name: match[1], before: lines.slice(i).join("\n") };
		}
	}
	return { name: "(module)", before: source.slice(0, index) };
}

/** Every `.rpc("door")` in the projects services: its file, door and enclosing function. */
function doorCalls(
	sources: ReadonlyMap<string, string>,
): { file: string; door: string; fn: string }[] {
	const calls: { file: string; door: string; fn: string }[] = [];
	for (const [file, raw] of sources) {
		const source = raw.replace(/\r\n/g, "\n");
		for (const match of source.matchAll(/\.rpc\(\s*"([A-Za-z0-9_]+)"/g)) {
			calls.push({ file, door: match[1], fn: enclosing(source, match.index!).name });
		}
	}
	return calls;
}

/** Each call of `helper(` outside its own declaration: the function making it and whether it is gated. */
function helperCallers(
	helper: string,
	sources: ReadonlyMap<string, string>,
): { file: string; fn: string; gated: boolean }[] {
	const out: { file: string; fn: string; gated: boolean }[] = [];
	for (const [file, raw] of sources) {
		const source = raw.replace(/\r\n/g, "\n");
		for (const match of source.matchAll(new RegExp(`\\b${helper}\\s*\\(`, "g"))) {
			const lineStart = source.lastIndexOf("\n", match.index!) + 1;
			if (/^(?:export\s+)?(?:async\s+)?function\b/.test(source.slice(lineStart, match.index!))) {
				continue;
			}
			const { name, before } = enclosing(source, match.index!);
			out.push({ file, fn: name, gated: GATE.test(before) });
		}
	}
	return out;
}
// #endregion

// #region Gate
test("projects money gate: every projects door that moves money is gated or decided", async () => {
	const bodies = await functionBodies();
	const calls = doorCalls(await projectSources());
	const doors = [...new Set(calls.map((c) => c.door))].sort();
	const undecided: string[] = [];
	for (const door of doors) {
		const body = bodies.get(`projects.${door}`);
		if (!body || readOnly(body)) continue;
		const reach = moneyReach(`projects.${door}`, bodies);
		if (reach && !(door in MONEY_DOORS) && !(door in NOT_GATED)) undecided.push(reach);
	}
	assertEquals(
		undecided,
		[],
		"each of these projects doors moves money: gate its step with moneyStepRefused and list it in MONEY_DOORS, or list it in NOT_GATED with the reason",
	);
	const stale = Object.keys(NOT_GATED).filter((door) =>
		!doors.includes(door) || !moneyReach(`projects.${door}`, bodies)
	);
	assertEquals(
		stale,
		[],
		"a NOT_GATED door is no longer called, or no longer moves money: remove it",
	);
});

test("projects money gate: the classifier agrees with each door's verdict", async () => {
	const bodies = await functionBodies();
	for (const door of Object.keys(MONEY_DOORS)) {
		assert(moneyReach(`projects.${door}`, bodies), `${door} must classify as moving money`);
	}
	for (const door of KNOWN_NO_MONEY) {
		assert(bodies.has(`projects.${door}`), `${door} is not defined in the migrations`);
		assertEquals(
			moneyReach(`projects.${door}`, bodies),
			null,
			`${door} must classify as moving none`,
		);
	}
});

test("projects money gate: each money door is called only by its helper, and every caller asks the switch", async () => {
	const sources = await projectSources();
	const calls = doorCalls(sources);
	const ungated: string[] = [];
	for (const [door, helper] of Object.entries(MONEY_DOORS)) {
		const at = calls.filter((c) => c.door === door);
		assertEquals(
			at.map((c) => `${c.file}#${c.fn}`),
			[`live-settlement.ts#${helper}`],
			`${door} must be called from ${helper} alone`,
		);
		const callers = helperCallers(helper, sources);
		assert(callers.length > 0, `${helper} has no caller: is the scan still reading the files?`);
		for (const c of callers) if (!c.gated) ungated.push(`${c.file}#${c.fn} → ${helper} → ${door}`);
	}
	assertEquals(ungated, [], "these steps reach a money door without asking moneyStepRefused first");
});

test("projects money gate: moneyStepRefused asks the money switch itself", async () => {
	const source = (await projectSources()).get("ProjectBackendService.ts") ?? "";
	const lines = source.split(/\r?\n/);
	const start = lines.findIndex((l) => /^function moneyStepRefused\b/.test(l));
	assert(start >= 0, "moneyStepRefused is not declared");
	const end = lines.findIndex((l, i) => i > start && l === "}");
	const body = lines.slice(start + 1, end).join("\n");
	assert(/\bmoneyWritesLive\s*\(/.test(body), "moneyStepRefused must ask moneyWritesLive()");
	assert(/\bmoneyWritesOff\s*</.test(body), "moneyStepRefused must answer moneyWritesOff()");
});

test("projects money gate: an ungated caller is caught, a gated one is not", () => {
	const sources = new Map([[
		"synthetic.ts",
		[
			"export class Service {",
			"\tstatic async sneaky(input: X, actor: ReadActor) {",
			"\t\treturn await approveStageRow(actor, input);",
			"\t}",
			"\tstatic async guarded(input: X, actor: ReadActor) {",
			"\t\tconst off = moneyStepRefused<X>();",
			"\t\tif (off) return off;",
			"\t\treturn await approveStageRow(actor, input);",
			"\t}",
			"}",
		].join("\n"),
	]]);
	assertEquals(helperCallers("approveStageRow", sources).map((c) => [c.fn, c.gated]), [
		["sneaky", false],
		["guarded", true],
	]);
});
// #endregion
