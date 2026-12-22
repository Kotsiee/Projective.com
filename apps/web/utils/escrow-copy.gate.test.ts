import { assert, assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { readdir, readFile } from "node:fs/promises";
import { AUTO_APPROVE_NOTE } from "./escrow-copy.ts";

/**
 * No screen promises that approval is the only way money leaves escrow. The 14-day silent-client approval
 * (Decision #599), a Fair Exit and a dispute ruling release it too, so "only when you approve" and "held
 * until you approve" are false (`documentation/business/marketing-plan.md` §1.3).
 */

const FEATURES = new URL("../features/", import.meta.url);
const FALSE_PROMISE =
	/\bonly (?:when|once|after) you(?:'ve)? (?:approved?|accept(?:ed)?)\b|\buntil (?:you|the client) (?:approves?|accepts?)\b/i;

async function walk(dir: URL, rel: string, out: string[]): Promise<void> {
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		const path = `${rel}${entry.name}`;
		if (entry.isDirectory()) {
			await walk(new URL(`${entry.name}/`, dir), `${path}/`, out);
			continue;
		}
		if (!/\.tsx?$/.test(entry.name) || entry.name.includes(".test.")) continue;
		const source = (await readFile(new URL(entry.name, dir), "utf8"))
			.replace(/\/\*[\s\S]*?\*\//g, "")
			.replace(/(^|\s)\/\/.*$/gm, "$1")
			.replace(/\s+/g, " ");
		const hit = source.match(FALSE_PROMISE);
		if (hit) out.push(`${path}: ${hit[0]}`);
	}
}

test("no screen says money is held until, or released only when, the client approves", async () => {
	const found: string[] = [];
	await walk(FEATURES, "", found);
	assertEquals(found, []);
});

test("the gate still recognises the sentences it was written for", () => {
	for (
		const claim of [
			"released only when you approve the work",
			"release the money only once you've approved",
			"Held in escrow until you approve the work.",
			"$450 held until the client approves.",
		]
	) assert(FALSE_PROMISE.test(claim), claim);
	assert(!FALSE_PROMISE.test("Held in escrow and released when you approve the work."));
});

test("the automatic approval note states the platform's own window", () => {
	assertEquals(
		AUTO_APPROVE_NOTE,
		"Work you don't review within 14 days is approved automatically.",
	);
});
