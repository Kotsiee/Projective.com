import { assertEquals } from "@std/assert";
import {
	ABOUT_CONTRAST,
	ABOUT_CREDENTIALS,
	ABOUT_CTA,
	ABOUT_FOUNDERS,
	ABOUT_HERO,
	ABOUT_META,
	ABOUT_QUOTE,
	ABOUT_TOUR_COPY,
} from "./about-content.ts";
import { test } from "@projective/testing";
import { stat } from "node:fs/promises";

/**
 * The page's claims, pinned: every public sentence of `/about` lives in `about-content.ts`, and these
 * tests hold it to the rules the page is reviewed against (Decision #277).
 */

/** Every sentence the module publishes. */
function allCopy(): string {
	return [
		ABOUT_META.description,
		ABOUT_HERO.eyebrow,
		ABOUT_HERO.title,
		ABOUT_HERO.standfirst,
		...ABOUT_CONTRAST.flatMap((side) => [side.label, ...side.statements]),
		ABOUT_QUOTE.text,
		ABOUT_QUOTE.attribution,
		...ABOUT_FOUNDERS.flatMap((f) => [f.name, f.role, f.bio]),
		...ABOUT_CREDENTIALS.flatMap((c) => [c.title, c.body, c.link?.label ?? ""]),
		ABOUT_CTA.title,
		ABOUT_CTA.body,
	].join("\n");
}

test("about-content: the friction and the model are four short statements each", () => {
	assertEquals(ABOUT_CONTRAST.map((s) => s.label), ["The friction", "The model"]);
	for (const side of ABOUT_CONTRAST) {
		assertEquals(side.statements.length, 4);
		for (const s of side.statements) assertEquals(s.length <= 120, true, s);
	}
});

test("about-content: the standfirst is two sentences", () => {
	assertEquals(ABOUT_HERO.standfirst.split(/(?<=[.!?])\s+/).length, 2);
});

test("about-content: no certification, compliance badge or invented vocabulary is claimed", () => {
	const text = allCopy();
	for (
		const banned of [
			"SOC 2",
			"SOC2",
			"ISO 27001",
			"PCI",
			"certified",
			"Squad",
			"Contributor",
			"TVL",
		]
	) {
		assertEquals(text.includes(banned), false, banned);
	}
});

test("about-content: no placeholder founder is published — the list waits for the real ones", async () => {
	// Empty today (the band is not drawn); any founder added later is a real person with a real,
	// web-served portrait — never "XXXX" copy, never a stock image from /test_images.
	assertEquals(ABOUT_FOUNDERS.length, 0);
	for (const founder of ABOUT_FOUNDERS) {
		for (const text of [founder.name, founder.role, founder.bio]) {
			assertEquals(text.includes("XXXX"), false, text);
		}
		assertEquals(founder.avatar.src.startsWith("/test_images/"), false, founder.avatar.src);
		const file = new URL(`../../../../static${founder.avatar.src}`, import.meta.url);
		const info = await stat(file);
		assertEquals(info.isFile(), true, founder.avatar.src);
		assertEquals(founder.avatar.w > 0 && founder.avatar.h > 0, true);
	}
});

test("about-content: credentials link only to the fixed legal slugs, or not at all", () => {
	const LEGAL = new Set([
		"terms",
		"privacy",
		"cookies",
		"ip-transfer-deed",
		"escrow-terms",
		"acceptable-use",
	]);
	assertEquals(ABOUT_CREDENTIALS.length >= 6, true);
	assertEquals(new Set(ABOUT_CREDENTIALS.map((c) => c.id)).size, ABOUT_CREDENTIALS.length);
	for (const cred of ABOUT_CREDENTIALS) {
		if (!cred.link) continue;
		const slug = cred.link.href.match(/^\/legal\/([a-z-]+)$/)?.[1];
		assertEquals(slug !== undefined && LEGAL.has(slug), true, cred.link.href);
	}
});

test("about-content: the walkthrough leads on to the features index", () => {
	assertEquals(ABOUT_TOUR_COPY.more, {
		label: "See everything Projective does",
		href: "/features",
	});
});

test("about-content: the closing band's actions", () => {
	assertEquals(ABOUT_CTA.primary.guestHref, "/join");
	assertEquals(ABOUT_CTA.primary.memberHref, "/projects?create=1");
	assertEquals(ABOUT_CTA.secondary.href, "/contact?intent=sales");
});
