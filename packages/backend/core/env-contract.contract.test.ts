/**
 * env-contract.contract — the env manifest (`core/env-manifest.ts`) is the one list of names, and
 * every copy of it is held equal to it (OPERATIONS CFG1; PRD-H4, PRD-H5):
 *
 * - `core/env.ts` reads exactly the manifest's live `app` names, each through `firstEnv`;
 * - `supabase/config.toml`'s `env(…)` references are exactly its `supabase-cli` names;
 * - no runtime code under `apps/` or `packages/` reads the environment outside `env.ts`;
 * - SYSTEM_ARCHITECTURE.md §Environment Variable Contract and `.env.example` name every manifest
 *   name, grouped by reader, a planned one with the work order that makes it live;
 * - `.env.example` holds no name the manifest does not, `XXXX-XXXX` for every secret and `false`
 *   for every gate.
 *
 * Pure file reads, no network. Each failure names the key and the three places a key is written
 * in one change.
 */
import { test } from "@projective/testing";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { parse as parseToml } from "@std/toml";
import { readFileSync } from "node:fs";
import { ENV_MANIFEST, type EnvEntry, isSchedulerBearer, manifestEntry } from "./env-manifest.ts";
import { isTurnstileTestKey } from "./turnstile.ts";
import { codeOnly, isTestPath, REPO, sourceFiles } from "./source-scan.testing.ts";

// #region Sources
const ENV_TS = "packages/backend/core/env.ts";
const read = (path: string) => readFileSync(new URL(path, REPO), "utf8").replace(/\r\n/g, "\n");

/** Where a key is written, all in one change (`reference/pr-checklist.md`). */
const THREE_PLACES =
	"packages/backend/core/env-manifest.ts, documentation/architecture/system-architecture/env-contract.md " +
	"§Environment Variable Contract and .env.example";

/** One failure line: the key, what is wrong, and where a key goes. */
function problem(name: string, what: string): string {
	return `${name}: ${what}. A key is named in all three places in one change: ${THREE_PLACES}.`;
}

/** The manifest's entries with this reader and status. */
function entries(reader: EnvEntry["reader"], status: EnvEntry["status"] = "live"): EnvEntry[] {
	return ENV_MANIFEST.filter((entry) => entry.reader === reader && entry.status === status);
}
// #endregion

// #region env.ts
/**
 * `env.ts` functions that read a name chosen at run time, each bounded by the manifest, with why.
 * A `firstEnv` call with a non-literal argument anywhere else fails.
 */
const DYNAMIC_READERS: Readonly<Record<string, string>> = {
	schedulerBearerEnv:
		"a job's bearer by its registry secret_name, only a live app scheduler bearer",
};

/**
 * `env.ts` functions that write the environment, with why. Only a boot loader writes: it sets the
 * names an env file holds and the process does not, so it touches names no manifest bounds.
 */
const ENV_FILE_LOADERS: Readonly<Record<string, string>> = {
	exportEnvFiles:
		"the server entry's boot: .env.local then .env, setting only names the process does not hold",
};

/** What `env.ts` reads: every literal `firstEnv` name, the calls that pass a name at run time. */
interface EnvTsReads {
	names: Set<string>;
	/** A non-literal `firstEnv` argument, with the function it sits in. */
	dynamic: { fn: string; line: number }[];
	/** Lines whose `firstEnv` use this scan cannot read (a multi-line call, a passed reference). */
	unparsed: number[];
	/** Lines outside `firstEnv` and {@link ENV_FILE_LOADERS} that touch `Deno.env` or `process.env`. */
	strayReads: number[];
	/** The {@link ENV_FILE_LOADERS} functions that touch the environment. */
	loaders: Set<string>;
}

/** The function a line of code sits in, by the nearest `function` declaration above it. */
function enclosingFunction(code: string[], index: number): string {
	for (let i = index; i >= 0; i--) {
		const found = /^(?:export\s+)?(?:async\s+)?function\s+(\w+)/.exec(code[i]);
		if (found) return found[1];
	}
	return "(module)";
}

/** Scan `env.ts`'s source for what it reads. */
function envTsReads(source: string): EnvTsReads {
	const code = codeOnly(source).split("\n");
	const raw = source.split("\n");
	const reads: EnvTsReads = {
		names: new Set(),
		dynamic: [],
		unparsed: [],
		strayReads: [],
		loaders: new Set(),
	};
	code.forEach((line, i) => {
		if (/\bDeno\s*\.\s*env\b|\bprocess\s*\.\s*env\b/.test(line)) {
			const fn = enclosingFunction(code, i);
			if (fn in ENV_FILE_LOADERS) reads.loaders.add(fn);
			else if (fn !== "firstEnv") reads.strayReads.push(i + 1);
		}
		const uses = (line.match(/\bfirstEnv\b/g) ?? []).length -
			(/\bfunction\s+firstEnv\b/.test(line) ? 1 : 0);
		if (uses === 0) return;
		const calls = [...raw[i].matchAll(/\bfirstEnv\(([^()]*)\)/g)];
		if (calls.length !== uses) {
			reads.unparsed.push(i + 1);
			return;
		}
		for (const call of calls) {
			for (const arg of call[1].split(",").map((a) => a.trim()).filter(Boolean)) {
				const literal = /^"([A-Z][A-Z0-9_]*)"$/.exec(arg);
				if (literal) reads.names.add(literal[1]);
				else reads.dynamic.push({ fn: enclosingFunction(code, i), line: i + 1 });
			}
		}
	});
	return reads;
}

/** Every disagreement between the names `env.ts` reads and the manifest's app entries. */
function envTsFailures(names: ReadonlySet<string>): string[] {
	const out: string[] = [];
	for (const name of [...names].sort()) {
		const entry = manifestEntry(name);
		if (!entry) out.push(problem(name, "env.ts reads it, and the env manifest has no entry"));
		else if (entry.reader !== "app") {
			out.push(
				problem(name, `env.ts reads it, but the manifest says its reader is ${entry.reader}`),
			);
		} else if (entry.status === "planned") {
			out.push(problem(name, `env.ts reads it, so its planned (${entry.plannedBy}) entry is live`));
		}
	}
	for (const entry of entries("app")) {
		if (!names.has(entry.name)) {
			out.push(
				problem(entry.name, "the manifest marks it a live app key, and env.ts never reads it"),
			);
		}
	}
	return out;
}
// #endregion

// #region config.toml
/** Every `env(NAME)` the Supabase CLI resolves: string values of the parsed file, so comments drop. */
function cliReferences(toml: string): Set<string> {
	const names = new Set<string>();
	const walk = (value: unknown) => {
		if (typeof value === "string") {
			const ref = /^env\(([A-Z][A-Z0-9_]*)\)$/.exec(value.trim());
			if (ref) names.add(ref[1]);
		} else if (Array.isArray(value)) value.forEach(walk);
		else if (value && typeof value === "object") Object.values(value).forEach(walk);
	};
	walk(parseToml(toml));
	return names;
}
// #endregion

// #region Runtime reads
/** An environment read: `Deno.env`, `process.env`, or Vite's `import.meta.env` past its `DEV`. */
const ENV_READ =
	/\bDeno\s*\.\s*env\b|\bprocess\s*\.\s*env\b|\bimport\s*\.\s*meta\s*\.\s*env\b(?!\s*\.\s*DEV\b)/;

/** `import { env } from "node:process"`, which reads the environment without naming `process.env`. */
const ENV_IMPORT = /import\s*\{[^}]*\benv\b[^}]*\}\s*from\s*["'](?:node:)?process["']/;

/** Tooling: scripts and test support read the shell's environment by design. */
function isTooling(path: string): boolean {
	return isTestPath(path) || /(?:^|\/)scripts\//.test(path);
}

/** `path:line` of every environment read in runtime code outside `env.ts`. */
function runtimeEnvReads(): string[] {
	const out: string[] = [];
	for (const path of sourceFiles(["apps", "packages"])) {
		if (path === ENV_TS || isTooling(path)) continue;
		const source = read(path);
		codeOnly(source).split("\n").forEach((line, i) => {
			if (ENV_READ.test(line)) out.push(`${path}:${i + 1}`);
		});
		if (ENV_IMPORT.test(source)) out.push(`${path} (imports env from node:process)`);
	}
	return out;
}
// #endregion

// #region SYSTEM_ARCHITECTURE.md
/** §Environment Variable Contract, from its heading to the next `## `. */
function contractSection(doc: string): string {
	const start = doc.indexOf("\n## Environment Variable Contract\n");
	assert(start >= 0, "SYSTEM_ARCHITECTURE.md has no §Environment Variable Contract");
	const end = doc.indexOf("\n## ", start + 1);
	return doc.slice(start, end === -1 ? undefined : end);
}

/** The names the section's ```env block assigns, commented or not. */
function blockAssignments(section: string): Set<string> {
	const names = new Set<string>();
	for (const block of section.matchAll(/```env\n([\s\S]*?)\n```/g)) {
		for (const line of block[1].split("\n")) {
			const assigned = /^(?:#\s?)?([A-Z][A-Z0-9_]*)=/.exec(line);
			if (assigned) names.add(assigned[1]);
		}
	}
	return names;
}

/** The text of the bullet `- **<label>**…` and its indented continuation lines, or `null`. */
function bullet(section: string, label: string): string | null {
	const lines = section.split("\n");
	const at = lines.findIndex((line) => line.startsWith(`- **${label}**`));
	if (at === -1) return null;
	const out = [lines[at]];
	for (let i = at + 1; i < lines.length && /^ {2}\S/.test(lines[i]); i++) out.push(lines[i]);
	return out.join(" ");
}

/** The backticked names in `text`. */
function backticked(text: string): Set<string> {
	return new Set([...text.matchAll(/`([A-Z][A-Z0-9_]*)`/g)].map((m) => m[1]));
}

/** The SA bullet each reader's live names are listed in (the app's are the block's assignments). */
const SA_GROUPS = { "supabase-cli": "Supabase CLI, live", tooling: "Tooling, live" } as const;

/** Every way SA's contract and the manifest disagree. */
function contractFailures(section: string): string[] {
	const out: string[] = [];
	const assigned = blockAssignments(section);
	for (const entry of entries("app")) {
		if (!assigned.has(entry.name)) {
			out.push(problem(entry.name, "a live app key SA's contract block does not assign"));
		}
	}
	for (const name of assigned) {
		const entry = manifestEntry(name);
		if (!entry) {
			out.push(problem(name, "SA's contract block assigns a name the manifest does not hold"));
		} else if (entry.status === "planned") {
			out.push(problem(name, "planned, so SA names it only in its Planned list, not the block"));
		}
	}
	for (const [reader, label] of Object.entries(SA_GROUPS) as [EnvEntry["reader"], string][]) {
		const text = bullet(section, label);
		if (text === null) {
			out.push(problem(label, "SA's contract has no such list"));
			continue;
		}
		const listed = backticked(text);
		for (const entry of entries(reader)) {
			if (!listed.has(entry.name)) {
				out.push(problem(entry.name, `missing from SA's "${label}" list`));
			}
		}
		for (const name of listed) {
			const entry = manifestEntry(name);
			if (entry?.reader !== reader || entry.status !== "live") {
				out.push(problem(name, `listed under SA's "${label}", but the manifest says otherwise`));
			}
		}
	}
	const planned = bullet(section, "Planned");
	const plannedEntries = ENV_MANIFEST.filter((entry) => entry.status === "planned");
	if (planned === null) out.push(problem("Planned", "SA's contract has no such list"));
	else {
		const segments = planned.split(";");
		for (const entry of plannedEntries) {
			const named = segments.some((s) =>
				s.includes(`\`${entry.name}\``) && s.includes(entry.plannedBy ?? "?")
			);
			if (!named) {
				out.push(
					problem(entry.name, `planned; SA's Planned list must name it with ${entry.plannedBy}`),
				);
			}
		}
		for (const name of backticked(planned)) {
			if (manifestEntry(name)?.status !== "planned") {
				out.push(
					problem(name, "listed under SA's Planned, but the manifest has it live or not at all"),
				);
			}
		}
	}
	return out;
}
// #endregion

// #region .env.example
/** One `NAME=value` line of `.env.example`, active or commented out. */
interface Assignment {
	name: string;
	value: string;
	commented: boolean;
	/** A commented line's trailing `# note` (a planned key's work order). */
	note: string;
	/** The title of the section it sits in. */
	section: string;
	line: number;
}

const RULE = /^# [-=]{20,}\s*$/;
const ACTIVE = /^([A-Z][A-Z0-9_]*)=(.*)$/;
/** A whole commented-out assignment; prose that merely contains `NAME=` never matches. */
const COMMENTED = /^#\s?([A-Z][A-Z0-9_]*)=(\S*)(?:\s+#\s*(.*))?$/;

/** Every assignment in `.env.example`, with the section header it sits under. */
function exampleAssignments(text: string): Assignment[] {
	const out: Assignment[] = [];
	let section = "(top)";
	let inHeader = false;
	let expectTitle = false;
	text.split("\n").forEach((rawLine, i) => {
		const line = rawLine.trimEnd();
		if (line === "") {
			inHeader = expectTitle = false;
			return;
		}
		if (RULE.test(line)) {
			expectTitle = !inHeader;
			inHeader = !inHeader;
			return;
		}
		if (expectTitle) {
			section = line.replace(/^#\s*/, "");
			expectTitle = false;
			return;
		}
		const active = ACTIVE.exec(line);
		if (active) {
			out.push({
				name: active[1],
				value: active[2].trim(),
				commented: false,
				note: "",
				section,
				line: i + 1,
			});
			return;
		}
		const commented = COMMENTED.exec(line);
		if (commented) {
			out.push({
				name: commented[1],
				value: commented[2],
				commented: true,
				note: commented[3] ?? "",
				section,
				line: i + 1,
			});
		}
	});
	return out;
}

const CLI_SECTION = /^Supabase CLI\b/;
const PLANNED_SECTION = /^Planned\b/;
const TURNSTILE_SECRETS = new Set(["TURNSTILE_SECRET_KEY", "SUPABASE_AUTH_CAPTCHA_SECRET"]);

/** Every way `.env.example`'s names and the manifest disagree. */
function exampleNameFailures(lines: Assignment[]): string[] {
	const out: string[] = [];
	const byName = new Map<string, Assignment[]>();
	for (const a of lines) byName.set(a.name, [...(byName.get(a.name) ?? []), a]);
	for (const [name, found] of byName) {
		const entry = manifestEntry(name);
		if (!entry) {
			out.push(problem(name, `.env.example:${found[0].line} holds a name the manifest does not`));
			continue;
		}
		if (found.length > 1) {
			out.push(
				problem(
					name,
					`.env.example names it ${found.length} times (lines ${
						found.map((a) => a.line).join(", ")
					})`,
				),
			);
		}
		const [a] = found;
		if (entry.status === "planned") {
			if (
				!a.commented || !PLANNED_SECTION.test(a.section) || !a.note.includes(entry.plannedBy ?? "?")
			) {
				out.push(
					problem(
						name,
						`planned: a commented line in .env.example's Planned block, ending # ${entry.plannedBy}`,
					),
				);
			}
		} else if (PLANNED_SECTION.test(a.section)) {
			out.push(problem(name, "live, so it leaves .env.example's Planned block"));
		}
		if (entry.reader === "supabase-cli" && !CLI_SECTION.test(a.section)) {
			out.push(
				problem(
					name,
					`read only by the Supabase CLI, so it sits in .env.example's Supabase CLI block`,
				),
			);
		}
		if (entry.reader !== "supabase-cli" && CLI_SECTION.test(a.section)) {
			out.push(
				problem(name, `in .env.example's Supabase CLI block, but its reader is ${entry.reader}`),
			);
		}
	}
	for (const entry of ENV_MANIFEST) {
		if (!byName.has(entry.name)) out.push(problem(entry.name, ".env.example does not name it"));
	}
	return out;
}

/** Every secret that holds more than the placeholder, and every gate that is not `false`. */
function exampleValueFailures(lines: Assignment[]): string[] {
	const out: string[] = [];
	for (const a of lines) {
		const kind = manifestEntry(a.name)?.kind;
		if (kind === "secret" && a.value !== "XXXX-XXXX") {
			const turnstile = TURNSTILE_SECRETS.has(a.name) && isTurnstileTestKey(a.value);
			if (!turnstile) {
				out.push(`${a.name} (.env.example:${a.line}): a secret holds XXXX-XXXX, never a value`);
			}
		}
		if (kind === "gate" && a.value !== "false") {
			out.push(`${a.name} (.env.example:${a.line}): a gate holds false, its default`);
		}
	}
	return out;
}
// #endregion

// #region Contract
test("env.ts reads the environment only in firstEnv, with literal names or a bounded reader", () => {
	const reads = envTsReads(read(ENV_TS));
	assertEquals(
		reads.strayReads,
		[],
		"env.ts touches the environment outside firstEnv and ENV_FILE_LOADERS",
	);
	assertEquals(
		[...reads.loaders].sort(),
		Object.keys(ENV_FILE_LOADERS).sort(),
		"each ENV_FILE_LOADERS entry still writes the environment",
	);
	assertEquals(
		reads.unparsed,
		[],
		"a firstEnv use this scan cannot read: one call per line, quoted names",
	);
	assertEquals(
		reads.dynamic.filter((d) => !(d.fn in DYNAMIC_READERS)),
		[],
		"a firstEnv with a run-time name outside DYNAMIC_READERS",
	);
	assertEquals(
		reads.dynamic.map((d) => d.fn).sort(),
		Object.keys(DYNAMIC_READERS).sort(),
		"each DYNAMIC_READERS entry still reads a run-time name",
	);
});

test("every name env.ts reads has a manifest entry, and every live app entry is read there", () => {
	assertEquals(envTsFailures(envTsReads(read(ENV_TS)).names), []);
});

test("a firstEnv the manifest does not know fails, naming the key and the three places", () => {
	const source = `${read(ENV_TS)}\nexport function fooEnv() {\n\treturn firstEnv("FOO");\n}\n`;
	const failures = envTsFailures(envTsReads(source).names).filter((f) => f.startsWith("FOO:"));
	assertEquals(failures.length, 1);
	for (
		const place of [
			"env-manifest.ts",
			"system-architecture/env-contract.md §Environment Variable Contract",
			".env.example",
		]
	) {
		assertStringIncludes(failures[0], place);
	}
});

test("config.toml's env() references are exactly the manifest's supabase-cli names", () => {
	const referenced = cliReferences(read("supabase/config.toml"));
	const failures: string[] = [];
	for (const name of [...referenced].sort()) {
		if (manifestEntry(name)?.reader !== "supabase-cli") {
			failures.push(
				problem(
					name,
					"supabase/config.toml reads env() of it, and the manifest has no supabase-cli entry",
				),
			);
		}
	}
	for (const entry of entries("supabase-cli")) {
		if (!referenced.has(entry.name)) {
			failures.push(
				problem(entry.name, "a supabase-cli entry no env() in supabase/config.toml reads"),
			);
		}
	}
	assertEquals(failures, []);
});

test("no runtime code under apps/ or packages/ reads the environment outside env.ts", () => {
	assertEquals(
		runtimeEnvReads(),
		[],
		"Read through packages/backend/core/env.ts (serverEnv() or a single-fact reader beside it). " +
			"Only Vite's import.meta.env.DEV is allowed; tests and scripts are tooling.",
	);
});

test("SYSTEM_ARCHITECTURE §Environment Variable Contract names every manifest name in its group", () => {
	assertEquals(
		contractFailures(
			contractSection(read("documentation/architecture/system-architecture/env-contract.md")),
		),
		[],
	);
});

test(".env.example names every manifest name once, and nothing else", () => {
	assertEquals(exampleNameFailures(exampleAssignments(read(".env.example"))), []);
});

test(".env.example: every secret is XXXX-XXXX (Turnstile's test keys aside, #447), every gate false", () => {
	assertEquals(exampleValueFailures(exampleAssignments(read(".env.example"))), []);
});

test("the job registry's bearers are the app's scheduler bearers, by the same name", () => {
	const sql = read("supabase/migrations/00005060_seed_scheduled_jobs.sql").replace(/--[^\n]*/g, "");
	const bearers = new Set(
		[...sql.matchAll(/'\/api\/[^']*'\s*,\s*'([A-Z][A-Z0-9_]*)'/g)].map((m) => m[1]),
	);
	assert(bearers.size > 0, "no http job found in 00005060");
	const failures = [...bearers].sort().flatMap((name) => {
		const entry = manifestEntry(name);
		return entry?.reader === "app" && entry.status === "live" && isSchedulerBearer(name) ? [] : [
			problem(name, "an ops.scheduled_jobs secret_name that is not a live app scheduler bearer"),
		];
	});
	assertEquals(failures, []);
});

test("the .env.example scan reads commented lines and section titles, and skips prose", () => {
	const lines = exampleAssignments([
		"# ----------------------------------------",
		"# Planned",
		"# ----------------------------------------",
		"# FOO_TOKEN=XXXX-XXXX  # COMMS NT9",
		"# FOO_MODE=development, so a copied file fails closed.",
		"#   BAR_URL=https://example.test        # a share-mode example",
		"",
		"BAZ_LIVE=false",
	].join("\n"));
	assertEquals(lines.map((a) => [a.name, a.value, a.commented, a.note, a.section]), [
		["FOO_TOKEN", "XXXX-XXXX", true, "COMMS NT9", "Planned"],
		["BAZ_LIVE", "false", false, "", "Planned"],
	]);
});
// #endregion
