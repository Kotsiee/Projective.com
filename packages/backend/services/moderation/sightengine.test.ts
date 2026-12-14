import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import {
	checkImage,
	checkText,
	glassFrontImage,
	type GlassFrontTarget,
	glassFrontText,
	PrivateZoneError,
	sightengineConfig,
	textParts,
	usableApiSecret,
	usableApiUser,
} from "./sightengine.ts";
import { test } from "@projective/testing";

const CONFIG = { apiUser: "1234567", apiSecret: "s3cret-".repeat(4) };

function recorder() {
	const calls: Array<{ url: string; form: FormData }> = [];
	const fetcher = (input: string, init: RequestInit) => {
		calls.push({ url: input, form: init.body as FormData });
		return Promise.resolve(
			Response.json({ status: "failure", error: { type: "x", code: 1 } }, { status: 401 }),
		);
	};
	return { calls, fetcher };
}

test("a private-zone call cannot be built: no Glass Front target exists for it", () => {
	for (
		const purpose of [
			"message",
			"dm_message",
			"stage_submission",
			"library",
			"quarantine",
			"",
			"AVATAR",
		]
	) {
		assertThrows(() => glassFrontImage(purpose), PrivateZoneError);
	}
	for (const surface of ["dm_message", "project_message", "submission", "dispute", "review", ""]) {
		assertThrows(() => glassFrontText(surface), PrivateZoneError);
	}
	// Every public purpose and surface does build one.
	for (const purpose of ["avatar", "showcase", "catalogue", "group_photo", "public_copy"]) {
		assertEquals(glassFrontImage(purpose).zone, "glass_front");
	}
	for (const surface of ["profile", "listing", "product", "article", "service", "project_brief"]) {
		assertEquals(glassFrontText(surface).kind, "text");
	}
});

test("a forged target stops before anything is sent", () => {
	const { calls, fetcher } = recorder();
	const forgedImage = {
		kind: "image",
		purpose: "stage_submission",
		zone: "glass_front",
	} as unknown as
		& GlassFrontTarget
		& { kind: "image" };
	assertThrows(() => checkImage(forgedImage, new Blob(["x"]), CONFIG, fetcher), PrivateZoneError);
	const forgedText = { kind: "text", surface: "dm_message", zone: "glass_front" } as unknown as
		& GlassFrontTarget
		& { kind: "text" };
	assertThrows(() => checkText(forgedText, "hello", ["en"], CONFIG, fetcher), PrivateZoneError);
	// An image target used for text, or the zone dropped, is refused too.
	const crossed = glassFrontImage("avatar") as unknown as GlassFrontTarget & { kind: "text" };
	assertThrows(() => checkText(crossed, "hello", ["en"], CONFIG, fetcher), PrivateZoneError);
	assertEquals(calls.length, 0);
});

test("the requests carry the models, the mode and the credentials as form fields only", async () => {
	const { calls, fetcher } = recorder();
	await checkImage(glassFrontImage("showcase"), new Blob(["x"]), CONFIG, fetcher);
	await checkText(glassFrontText("profile"), "Hello there", ["en"], CONFIG, fetcher);
	assertEquals(calls.map((c) => c.url), [
		"https://api.sightengine.com/1.0/check.json",
		"https://api.sightengine.com/1.0/text/check.json",
	]);
	assertEquals(calls[0].form.get("models"), "violence,offensive-2.0");
	assertFalse(String(calls[0].form.get("models")).includes("nudity"), "nudity stays on the node");
	assertEquals(
		[calls[1].form.get("mode"), calls[1].form.get("models"), calls[1].form.get("lang")],
		["ml", "general", "en"],
	);
	assertEquals(calls[1].form.get("api_user"), CONFIG.apiUser);
});

test("credentials: the placeholder and ill-shaped values count as absent", () => {
	assertEquals(usableApiUser("XXXX-XXXX"), null);
	assertEquals(usableApiUser("abc"), null);
	assertEquals(usableApiUser(" 1234567 "), "1234567");
	assertEquals(usableApiSecret("XXXX-XXXX"), null);
	assertEquals(usableApiSecret("short"), null);
	assertEquals(usableApiSecret("has space in it 1234"), null);
	assertEquals(sightengineConfig({ sightengineApiUser: "1234567" }), null);
	assert(
		sightengineConfig({ sightengineApiUser: "1234567", sightengineApiSecret: CONFIG.apiSecret }),
	);
});

test("long text is screened in parts of at most 10,000 characters, split at whitespace", () => {
	const word = "lorem ";
	const text = word.repeat(4000); // 24,000 characters
	const parts = textParts(text);
	assert(parts.length === 3);
	assert(parts.every((p) => p.length <= 10_000));
	assertEquals(parts.join(" ").replace(/\s+/g, " ").trim(), text.trim());
	assertEquals(textParts("short"), ["short"]);
	assertEquals(textParts("   "), []);
});
