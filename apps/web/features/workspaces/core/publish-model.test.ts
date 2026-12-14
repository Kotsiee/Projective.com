import { assertEquals } from "@std/assert";
import { BusinessReadinessPartKey, presetCapabilities } from "@projective/types/workspace";
import {
	publishAction,
	publishConfirm,
	type PublishReadInput,
	publishStep,
} from "./publish-model.ts";
import { readinessPartHref } from "./readiness-model.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

/**
 * Publish is offered to a draft's `manage_settings` holder alone (Decision #719); pressing it opens the
 * next profile part's editor while one is left, else asks to confirm (Decision #720).
 */

// #region Who is offered it
test("publish: a draft offers it to an owner, named for its kind", () => {
	assertEquals(
		publishAction({
			kind: "team",
			status: "draft",
			capabilities: presetCapabilities("owner", "team"),
		}),
		{ label: "Publish team" },
	);
	assertEquals(
		publishAction({
			kind: "business",
			status: "draft",
			capabilities: presetCapabilities("owner", "business"),
		}),
		{ label: "Publish business" },
	);
});

test("publish: never for a live or archived entity, nor a viewer without manage_settings", () => {
	const owner = presetCapabilities("owner", "business");
	assertEquals(publishAction({ kind: "business", status: "active", capabilities: owner }), null);
	assertEquals(publishAction({ kind: "business", status: "archived", capabilities: owner }), null);
	assertEquals(
		publishAction({
			kind: "business",
			status: "draft",
			capabilities: presetCapabilities("member", "business"),
		}),
		null,
	);
});
// #endregion

// #region What pressing it does (#720)
const draft = (overrides: Partial<PublishReadInput> = {}): PublishReadInput => ({
	kind: "business",
	name: "Acme",
	handle: "acme",
	status: "draft",
	visibility: "invite_only",
	memberCount: 1,
	publishBlocker: null,
	...overrides,
});

test("publish (#720): a profile part left opens its editor, never the confirm", () => {
	const next = {
		key: "brand_mark",
		label: "Upload the brand mark",
		href: "/businesses/acme/profile#photo",
	};
	assertEquals(publishStep(draft({ publishBlocker: next })), { kind: "finish", next });
});

test("publish (#720): nothing left asks to confirm; a live entity re-reads", () => {
	const step = publishStep(draft());
	assertEquals(step.kind, "confirm");
	assertEquals(publishStep(draft({ status: "active" })), { kind: "live" });
	assertEquals(publishStep(draft({ status: "archived" })), { kind: "live" });
});

test("publish (#720): the confirm says what the page does, what going live lets it do, and that it stays live", () => {
	assertEquals(publishConfirm(draft()), {
		header: "Publish Acme?",
		message:
			"Its page at /@acme stays members-only while it is invite only. It can start projects and spend. A published business never returns to draft; you can archive it later.",
		accept: "Publish business",
		reject: "Not yet",
	});
	const team = (memberCount: number) =>
		publishConfirm(
			draft({ kind: "team", name: "Fern", handle: "fern", visibility: "public", memberCount }),
		)
			.message;
	assertEquals(
		team(2),
		"Its page at /@fern opens to everyone and is listed in the directory. It can apply for work. A published team never returns to draft; you can archive it later.",
	);
	assertEquals(team(1).includes("It can apply for work once it has 2 members."), true);
	assertEquals(
		publishConfirm(draft({ visibility: "unlisted" })).message.startsWith(
			"Its page at /@acme opens to anyone with the link, kept out of the directory.",
		),
		true,
	);
});

test("publish (#720): org.fn_publish_blocker opens a business part where the readiness rows do", () => {
	const sql = readFileSync(
		new URL(
			"../../../../../supabase/migrations/00001020_functions_org_entities.sql",
			import.meta.url,
		),
		"utf8",
	).replace(/\r\n/g, "\n");
	const start = sql.indexOf("FUNCTION org.fn_publish_blocker");
	const body = sql.slice(start, sql.indexOf("$$;", start));
	const anchors = Object.fromEntries(
		[...body.matchAll(/WHEN '([a-z_]+)' THEN '([a-z]+)'/g)].map((m) => [m[1], m[2]]),
	);
	for (const key of BusinessReadinessPartKey.options) {
		const anchor = anchors[key] ?? key;
		assertEquals(
			`/businesses/acme/profile#${anchor}`,
			readinessPartHref({ handle: "acme" }, key),
			key,
		);
	}
});
// #endregion
