import { assert, assertEquals } from "@std/assert";
import type { ExternalLinkPreview } from "@projective/types/links";
import {
	connectionOf,
	destinationFor,
	hostOf,
	internalPath,
	linkSafety,
	safetyOf,
} from "./link-safety.ts";

function external(verdict: ExternalLinkPreview["verdict"], reason: string | null = null) {
	return {
		kind: "external",
		url: "https://contra.com/x",
		host: "contra.com",
		verdict,
		title: null,
		description: null,
		faviconUrl: null,
		reason,
	} satisfies ExternalLinkPreview;
}

const CONTRA = { kind: "external", url: "https://contra.com/x", host: "contra.com" } as const;

Deno.test("linkSafety: only a safe verdict opens directly; every other open link asks first", () => {
	assertEquals(linkSafety("safe").needsConsent, false);
	for (const verdict of [undefined, null, "pending", "suspicious", "unscannable"] as const) {
		assert(linkSafety(verdict).needsConsent, `${verdict} should need consent`);
		assert(linkSafety(verdict).canOpen);
	}
});

Deno.test("linkSafety: a blocked link offers no way on and asks for no consent", () => {
	const blocked = linkSafety("blocked", "Google Web Risk lists this site for malware.");
	assertEquals(blocked.canOpen, false);
	assertEquals(blocked.needsConsent, false);
	assertEquals(blocked.tone, "danger");
	assertEquals(blocked.reason, "Google Web Risk lists this site for malware.");
});

Deno.test("linkSafety: suspicious and blocked are the flagged two, with the warning glyph", () => {
	for (const verdict of ["suspicious", "blocked"] as const) {
		assert(linkSafety(verdict).flagged);
		assertEquals(linkSafety(verdict).icon, "warning");
	}
	for (const verdict of [undefined, null, "pending", "safe", "unscannable"] as const) {
		assertEquals(linkSafety(verdict).flagged, false);
	}
});

Deno.test("linkSafety: the status names the state in words, never by colour alone", () => {
	assertEquals(linkSafety("suspicious").status, "Suspicious link");
	assertEquals(linkSafety("blocked").status, "Blocked link");
	assertEquals(linkSafety(undefined).status, "Checking link…");
	assertEquals(linkSafety(null).status, "Not checked yet");
	assertEquals(linkSafety("pending").status, "Not checked yet");
});

Deno.test("linkSafety: an unscannable link keeps the scanner's reason, or says it could not be checked", () => {
	assertEquals(
		linkSafety("unscannable", "We couldn't check this site's reputation.").reason,
		"We couldn't check this site's reputation.",
	);
	assertEquals(linkSafety("unscannable").reason, "The link could not be checked.");
});

Deno.test("safetyOf: an internal link is a Projective page whatever its preview", () => {
	const reading = safetyOf(
		{ kind: "profile", url: "https://projective.io/@ana", handle: "ana" },
		null,
	);
	assertEquals(reading.state, "internal");
	assertEquals(reading.needsConsent, false);
});

Deno.test("safetyOf: in flight, settled without a card, and a scanned verdict with its reason", () => {
	assertEquals(safetyOf(CONTRA, undefined).state, "checking");
	assertEquals(safetyOf(CONTRA, null).state, "unchecked");
	const suspicious = safetyOf(CONTRA, external("suspicious", "Redirects too many times."));
	assertEquals(suspicious.state, "suspicious");
	assertEquals(suspicious.reason, "Redirects too many times.");
});

Deno.test("destinationFor: only a safe external link skips /exit", () => {
	assertEquals(destinationFor(CONTRA, external("safe")).href, "https://contra.com/x");
	for (const preview of [undefined, null, external("pending"), external("suspicious")]) {
		assertEquals(
			destinationFor(CONTRA, preview).href,
			`/exit?url=${encodeURIComponent("https://contra.com/x")}`,
		);
	}
	assertEquals(destinationFor(CONTRA, null).external, true);
});

Deno.test("destinationFor: an internal link is a same-origin path with a doubled slash collapsed", () => {
	const to = destinationFor({
		kind: "internal",
		url: "https://projective.io//evil.com?a=1#b",
		path: "//evil.com",
	}, null);
	assertEquals(to, { href: "/evil.com?a=1#b", external: false });
	assertEquals(internalPath("https://projective.io/@ana"), "/@ana");
});

Deno.test("hostOf and connectionOf read the URL itself", () => {
	assertEquals(hostOf("https://WWW.YouTube.com/watch?v=1"), "www.youtube.com");
	assertEquals(hostOf("not a url"), "");
	assertEquals(connectionOf("https://contra.com"), "Encrypted (HTTPS)");
	assertEquals(connectionOf("http://contra.com"), "Not encrypted (HTTP)");
});
