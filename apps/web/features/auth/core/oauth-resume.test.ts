import { assertEquals } from "@std/assert";
import {
	decodeResume,
	encodeResume,
	type JoinResume,
	RESUME_TTL_MS,
	resumeIndex,
} from "./oauth-resume.ts";
import type { StepMeta } from "./wizardStore.ts";
import { test } from "@projective/testing";

const NOW = 1_800_000_000_000;
const place: JoinResume = {
	intent: "freelancer",
	purpose: ["find-work", "Mentoring"],
	skills: ["ui-design"],
	step: "specialize",
	savedAt: NOW - 1000,
};

const step = (id: StepMeta["id"]): StepMeta => ({ id, tag: "", label: "", optional: false });
/** A Google sign-up's path for a freelancer: no account step, no credentials step. */
const OAUTH_FREELANCER = [step("intent"), step("purpose"), step("specialize"), step("identity")];
const OAUTH_CLIENT = [step("intent"), step("purpose"), step("identity")];

test("a saved place reads back as it was written", () => {
	assertEquals(decodeResume(encodeResume(place), NOW), place);
});

test("nothing, garbage, a stale place or a future one reads as no place", () => {
	assertEquals(decodeResume(null, NOW), null);
	assertEquals(decodeResume("{not json", NOW), null);
	assertEquals(decodeResume(JSON.stringify([1, 2]), NOW), null);
	assertEquals(
		decodeResume(encodeResume({ ...place, savedAt: NOW - RESUME_TTL_MS - 1 }), NOW),
		null,
	);
	assertEquals(decodeResume(encodeResume({ ...place, savedAt: NOW + 60_000 }), NOW), null);
	assertEquals(decodeResume(JSON.stringify({ ...place, step: "elsewhere" }), NOW), null);
});

test("only the shapes the wizard uses come back: a known intent, short string tags, five at most", () => {
	const raw = JSON.stringify({
		...place,
		intent: "admin",
		purpose: ["a", 3, "", "b", "c", "d", "e", "f"],
		skills: ["x".repeat(90)],
	});
	const read = decodeResume(raw, NOW)!;
	assertEquals(read.intent, "");
	assertEquals(read.purpose, ["a", "b", "c", "d", "e"]);
	assertEquals(read.skills, ["x".repeat(40)]);
});

test("a saved step lands on the same step of the Google path, or the nearest one it has", () => {
	assertEquals(resumeIndex(OAUTH_FREELANCER, "specialize"), 2);
	assertEquals(resumeIndex(OAUTH_FREELANCER, "purpose"), 1);
	assertEquals(resumeIndex(OAUTH_FREELANCER, "account"), 0);
	assertEquals(resumeIndex(OAUTH_FREELANCER, "credentials"), 3);
	assertEquals(resumeIndex(OAUTH_CLIENT, "specialize"), 2);
});
