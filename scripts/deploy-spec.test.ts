/**
 * `scripts/deploy-spec.ts` and `deploy/digitalocean/app-spec.ts` (OPS6 step 4, PRD-G8; Decision #512
 * (a)) on `deploy:check`'s two complete fixture env files and the committed gates file. No network,
 * no real environment, no file written: `run` gets in-memory fakes. Pins the rendered spec's shape,
 * which keys reach the host and as what, the refusals, and that no value reaches the output.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { parse as parseDotenv } from "@std/dotenv";
import { HOSTED_TARGETS, manifestEntry } from "@projective/backend/core/env-manifest.ts";
import { HTTP_PORT, INSTANCE, REGION, REPOSITORY } from "../deploy/digitalocean/app-spec.ts";
import { LIVENESS_PATH } from "../deploy/liveness.ts";
import { hostEnvs, isEnvNamed, run } from "./deploy-spec.ts";
import { test } from "@projective/testing";
import { readFile } from "node:fs/promises";

// #region Harness
type Target = typeof HOSTED_TARGETS[number];

const read = (path: string) => readFile(new URL(path, import.meta.url), "utf8");

/** A missing file as the scripts' `readText` reports it: an error named `NotFound`. */
const notFound = (path: string) => Object.assign(new Error(path), { name: "NotFound" });

const FIXTURE_TEXT: Record<Target, string> = {
	staging: await read("./deploy-check.staging.fixture.env"),
	production: await read("./deploy-check.production.fixture.env"),
};
const FIXTURES: Record<Target, Record<string, string>> = {
	staging: parseDotenv(FIXTURE_TEXT.staging.replaceAll("\r", "")),
	production: parseDotenv(FIXTURE_TEXT.production.replaceAll("\r", "")),
};
const GATES_TEXT = await read("../deploy/release-gates.json");

const DIGEST = `sha256:${"a1".repeat(32)}`;
const VPC = "0f1e2d3c-4b5a-4968-8776-655443322110";

interface Outcome {
	code: number;
	out: string;
	written: Map<string, string>;
}

async function render(
	target: Target,
	options: { env?: string; extra?: string[]; args?: string[] } = {},
): Promise<Outcome> {
	const lines: string[] = [];
	const written = new Map<string, string>();
	const files: Record<string, string> = {
		"host.env": options.env ?? FIXTURE_TEXT[target],
		"deploy/release-gates.json": GATES_TEXT,
	};
	const args = options.args ?? [
		"--env-file",
		"host.env",
		"--target",
		target,
		"--digest",
		DIGEST,
		"--vpc-id",
		VPC,
		"--out",
		`.env.${target}.app.json`,
		...(options.extra ?? []),
	];
	const code = await run({
		args,
		readText: (path) => {
			const text = files[path];
			return text === undefined ? Promise.reject(notFound(path)) : Promise.resolve(text);
		},
		writeText: (path, text) => {
			written.set(path, text);
			return Promise.resolve();
		},
		print: (line) => lines.push(line),
	});
	return { code, out: lines.join("\n"), written };
}

// oxlint-disable-next-line typescript/no-explicit-any
type Spec = any;

function specOf(outcome: Outcome, target: Target): Spec {
	const text = outcome.written.get(`.env.${target}.app.json`);
	assert(text, "the spec was written");
	return JSON.parse(text);
}

/** Every secret's value in the fixture, which no output line may hold. */
function secretish(target: Target): string[] {
	return Object.entries(FIXTURES[target])
		.filter(([key, value]) => manifestEntry(key)?.kind === "secret" && value.length >= 8)
		.map(([, value]) => value);
}
// #endregion

// #region Rendering
for (const target of HOSTED_TARGETS) {
	test(`deploy:spec renders ${target}'s spec from its checked fixture`, async () => {
		const outcome = await render(target);
		assertEquals(outcome.code, 0, outcome.out);
		const spec = specOf(outcome, target);
		const host = new URL(FIXTURES[target].APP_URL).hostname;

		assertEquals(spec.name, `projective-${target}`);
		assertEquals(spec.region, REGION);
		assertEquals(spec.vpc, { id: VPC });
		assertEquals(spec.services.length, 1);
		const web = spec.services[0];
		assertEquals(web.image, { registry_type: "DOCR", repository: REPOSITORY, digest: DIGEST });
		assertFalse("tag" in web.image, "pinned by digest, never a tag");
		assertEquals(web.instance_size_slug, INSTANCE[target].slug);
		assertEquals(web.http_port, HTTP_PORT);
		for (const check of [web.health_check, web.liveness_health_check]) {
			assertEquals(check.http_path, LIVENESS_PATH);
			assertEquals(check.port, HTTP_PORT);
		}
		assert(
			web.liveness_health_check.initial_delay_seconds * web.liveness_health_check.failure_threshold >
				web.health_check.initial_delay_seconds * web.health_check.failure_threshold,
			"a restart waits longer than taking the instance out of routing",
		);
		assertEquals(spec.domains[0], { domain: host, type: "PRIMARY" });
		const lastRule = spec.ingress.rules.at(-1);
		assertEquals(lastRule, { match: { path: { prefix: "/" } }, component: { name: "web" } });
	});
}

test("deploy:spec: production answers www and 301s it to the apex; staging has one host", async () => {
	const production = specOf(await render("production"), "production");
	const apex = new URL(FIXTURES.production.APP_URL).hostname;
	assertEquals(production.domains, [
		{ domain: apex, type: "PRIMARY" },
		{ domain: `www.${apex}`, type: "ALIAS" },
	]);
	assertEquals(production.ingress.rules[0].match.authority, { exact: `www.${apex}` });
	assertEquals(production.ingress.rules[0].redirect, {
		authority: apex,
		scheme: "https",
		redirect_code: 301,
	});
	assertFalse("component" in production.ingress.rules[0], "a rule redirects or routes, never both");

	const staging = specOf(await render("staging"), "staging");
	assertEquals(staging.domains.length, 1);
	assertEquals(staging.ingress.rules.length, 1);
});

test("deploy:spec: the host gets every live app key, secrets as SECRET, in file order", async () => {
	for (const target of HOSTED_TARGETS) {
		const envs: { key: string; value: string; scope: string; type: string }[] =
			specOf(await render(target), target).services[0].envs;
		const expected = Object.keys(FIXTURES[target]).filter((key) => {
			const entry = manifestEntry(key);
			return entry?.reader === "app" && entry.status === "live" && !entry.confine;
		});
		assertEquals(envs.map((entry) => entry.key), expected);
		for (const entry of envs) {
			assertEquals(entry.scope, "RUN_TIME");
			assertEquals(entry.type, manifestEntry(entry.key)?.kind === "secret" ? "SECRET" : "GENERAL");
			assertEquals(entry.value, FIXTURES[target][entry.key]);
		}
		assert(envs.some((entry) => entry.key === "SUPABASE_SERVICE_ROLE_KEY" && entry.type === "SECRET"));
		assert(envs.some((entry) => entry.key === "APP_URL" && entry.type === "GENERAL"));
	}
});

test("deploy:spec: a CLI-only or unknown key stays behind and is named, never valued", async () => {
	const env = `${FIXTURE_TEXT.staging}\nSUPABASE_AUTH_SMTP_ADMIN_EMAIL=ops-probe@example.com\nNOT_A_KNOWN_KEY=zz-probe-value-zz\n`;
	const outcome = await render("staging", { env });
	assertEquals(outcome.code, 0, outcome.out);
	const keys = specOf(outcome, "staging").services[0].envs.map((entry: { key: string }) => entry.key);
	assertFalse(keys.includes("SUPABASE_AUTH_SMTP_ADMIN_EMAIL"));
	assertFalse(keys.includes("NOT_A_KNOWN_KEY"));
	assertStringIncludes(outcome.out, "SUPABASE_AUTH_SMTP_ADMIN_EMAIL  is read by supabase-cli, not the app");
	assertStringIncludes(outcome.out, "NOT_A_KNOWN_KEY  is not in the env manifest");
	assertFalse(outcome.out.includes("ops-probe@example.com"));
	assertFalse(outcome.out.includes("zz-probe-value-zz"));
});

test("deploy:spec: two renders of one file are byte-identical", async () => {
	const first = (await render("staging")).written.get(".env.staging.app.json");
	const second = (await render("staging")).written.get(".env.staging.app.json");
	assertEquals(first, second);
});
// #endregion

// #region Refusals
test("deploy:spec refuses an env file that breaks deploy:check, and writes nothing", async () => {
	const broken = FIXTURE_TEXT.staging.replace(/^ENCRYPTION_KEY=.*$/m, "ENCRYPTION_KEY=XXXX-XXXX");
	const outcome = await render("staging", { env: broken });
	assertEquals(outcome.code, 1);
	assertEquals(outcome.written.size, 0);
	assertStringIncludes(outcome.out, "encryption-key");
	assertStringIncludes(outcome.out, "nothing written");

	const liveKeyInStaging = await render("staging", { env: FIXTURE_TEXT.production });
	assertEquals(liveKeyInStaging.code, 1, "a production env file is not a staging one");
	assertEquals(liveKeyInStaging.written.size, 0);
});

test("deploy:spec: a bad argument exits 2 and writes nothing", async () => {
	const base = ["--env-file", "host.env", "--target", "staging"];
	const cases: string[][] = [
		[...base, "--digest", "sha256:abc", "--vpc-id", VPC, "--out", ".env.staging.app.json"],
		[...base, "--digest", `projective-web:latest`, "--vpc-id", VPC, "--out", ".env.x.json"],
		[...base, "--digest", DIGEST, "--vpc-id", "vpc-london", "--out", ".env.staging.app.json"],
		[...base, "--digest", DIGEST, "--vpc-id", VPC, "--out", "staging-app.json"],
		[...base, "--digest", DIGEST, "--vpc-id", VPC, "--out", "deploy/.env."],
		["--env-file", "host.env", "--target", "uat", "--digest", DIGEST, "--vpc-id", VPC, "--out", ".env.a"],
		[...base, "--digest", DIGEST, "--vpc-id", VPC],
		[...base, "positional"],
		["--env-file", "missing.env", "--target", "staging", "--digest", DIGEST, "--vpc-id", VPC, "--out", ".env.s.json"],
	];
	for (const args of cases) {
		const outcome = await render("staging", { args });
		assertEquals(outcome.code, 2, args.join(" "));
		assertEquals(outcome.written.size, 0, args.join(" "));
	}
	assertEquals((await render("staging", { args: ["--help"] })).code, 0);
});

test("deploy:spec never prints a value", async () => {
	for (const target of HOSTED_TARGETS) {
		const outcome = await render(target);
		assertEquals(outcome.code, 0);
		for (const value of secretish(target)) {
			assertFalse(outcome.out.includes(value), `${target}: a value reached the output`);
		}
	}
});

test("isEnvNamed: only an .env.* basename holds rendered values", () => {
	for (const ok of [".env.staging.app.json", "ops/.env.production.app.json", "C:\\ops\\.env.staging.json"]) {
		assert(isEnvNamed(ok), ok);
	}
	for (const bad of [".env", ".env.", "env.staging.json", "staging.env.json", "app.json", ".envrc"]) {
		assertFalse(isEnvNamed(bad), bad);
	}
});

test("hostEnvs keeps operator and development keys out even if a file holds them", () => {
	const { envs, omitted } = hostEnvs({
		APP_URL: "https://staging.example.com",
		CRON_VAULT_DB_URL: "postgresql://probe",
		VOYAGE_API_BASE: "http://localhost:9",
	});
	assertEquals(envs.map((entry) => entry.key), ["APP_URL"]);
	assertEquals(omitted.map((entry) => entry.key), ["CRON_VAULT_DB_URL", "VOYAGE_API_BASE"]);
});
// #endregion
