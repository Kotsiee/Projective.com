/**
 * The audit packs page as the server renders it (LEGAL LG5, Decision #646): the request form posts its
 * one field to the page, a stale sign-in is offered a fresh one, a 13–17 account and a closing account
 * are offered nothing, each pack is a plain row whose one control is its download while it is ready,
 * and a refusal is said in words. Rendered without the style anchor (its island imports CSS, which
 * `deno test` cannot load).
 */
import { assert, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToString } from "npm:preact-render-to-string@^6.7.0";
import type { AuditPackState } from "@projective/types/legal";
import { AuditPacksView } from "./AuditPackViews.tsx";
import {
	AUDIT_PACK_SIGN_IN_HREF,
	AUDIT_PACKS_HREF,
	auditPackDownloadHref,
} from "../core/audit-packs.ts";
import { test } from "@projective/testing";

const NOW = new Date("2026-11-30T16:00:00.000Z");

const STATE: AuditPackState = {
	minor: false,
	signInFresh: true,
	accountClosing: false,
	projects: [
		{
			slug: "prj-2a3b4c5d6e",
			title: "Brand refresh",
			sides: ["client"],
			open: false,
			nextRequestAt: null,
		},
	],
	packs: [
		{
			slug: "apk-2a3b4c5d6e",
			projectSlug: "prj-2a3b4c5d6e",
			projectTitle: "Brand refresh",
			side: "client",
			status: "ready",
			requestedAt: "2026-11-30T15:00:00.000Z",
			readyAt: "2026-11-30T15:05:00.000Z",
			expiresAt: "2026-12-07T15:05:00.000Z",
			byteSize: 421_888,
			fileCount: 9,
			manifestSha256: "ab".repeat(32),
			failureReason: null,
			forDispute: false,
		},
		{
			slug: "apk-3b4c5d6e7f",
			projectSlug: "prj-2a3b4c5d6e",
			projectTitle: "Brand refresh",
			side: "client",
			status: "building",
			requestedAt: "2026-11-30T15:50:00.000Z",
			readyAt: null,
			expiresAt: null,
			byteSize: null,
			fileCount: null,
			manifestSha256: null,
			failureReason: null,
			forDispute: false,
		},
	],
};

const render = (
	state: AuditPackState | { error: string },
	notice: Parameters<typeof AuditPacksView>[0]["notice"] = null,
) => renderToString(<AuditPacksView state={state} notice={notice} now={NOW} />);

test("the request form posts its one field to the page", () => {
	const html = render(STATE);
	assertStringIncludes(
		html,
		`<form class="lgl-ws__form" method="post" action="${AUDIT_PACKS_HREF}">`,
	);
	assertStringIncludes(html, 'name="pack"');
	assertStringIncludes(html, 'value="prj-2a3b4c5d6e|client"');
	assertStringIncludes(html, "Brand refresh: client's pack");
	assertFalse(
		html.includes(AUDIT_PACK_SIGN_IN_HREF),
		"a fresh sign-in is not asked to sign in again",
	);
});

test("a ready pack's one control is its download; one being prepared has none", () => {
	const html = render(STATE);
	assertStringIncludes(html, `href="${auditPackDownloadHref("apk-2a3b4c5d6e")}"`);
	assertFalse(html.includes(auditPackDownloadHref("apk-3b4c5d6e7f")));
	assertStringIncludes(html, "Ready until 7 Dec 2026");
	assertStringIncludes(html, "Being prepared");
	assertStringIncludes(html, `Manifest SHA-256 ${"ab".repeat(32)}`);
	assertFalse(html.includes("lgl-card"), "a pack is a plain row, never a card");
});

test("a stale sign-in is offered a fresh one", () => {
	assertStringIncludes(
		render({ ...STATE, signInFresh: false }),
		`href="${AUDIT_PACK_SIGN_IN_HREF.replaceAll("&", "&amp;")}"`,
	);
});

test("a 13–17 account and a closing account are offered nothing", () => {
	const minor = render({ ...STATE, minor: true, projects: [], packs: [] });
	assertStringIncludes(minor, "available to accounts under 18");
	assertFalse(minor.includes("<form"));
	const closing = render({ ...STATE, accountClosing: true });
	assertStringIncludes(closing, "scheduled for deletion");
	assertFalse(closing.includes("<form"));
});

test("what happened to a request is said once, a refusal in words", () => {
	assertStringIncludes(render(STATE, { kind: "requested" }), "Requested.");
	const refused = render(STATE, {
		kind: "refused",
		message: "For your security, sign in again.",
		signIn: true,
	});
	assertStringIncludes(refused, 'role="status"');
	assertStringIncludes(refused, "For your security, sign in again.");
	assert(
		refused.includes(AUDIT_PACK_SIGN_IN_HREF.replaceAll("&", "&amp;")) ||
			refused.includes(AUDIT_PACK_SIGN_IN_HREF),
	);
});

test("a failed read is said in words, with no form and no list", () => {
	const html = render({ error: "Your audit packs couldn't be read just now." });
	assertStringIncludes(html, "Your audit packs couldn't be read just now.");
	assertFalse(html.includes("<form"));
});
