import { assert, assertEquals, assertMatch } from "@std/assert";
import {
	PERSONAL_MEMBER_CONTEXT,
	RESTRICTED_REFUSAL,
	type UserContext,
} from "@projective/types/auth";
import { TEAM_PERSONA_REFUSAL } from "@projective/types/workspace";
import { test } from "@projective/testing";
import { createOffered } from "./actions-model.ts";
import { createRefusal } from "./create-refusal.ts";
import type { CreateRequest } from "./create-request.ts";

const fresh = { belongsToTeam: false, belongsToBusiness: false, businessHeadroom: true };
const client: UserContext = { ...PERSONAL_MEMBER_CONTEXT, ...fresh };
const freelancer: UserContext = { ...client, isClient: false, isFreelancer: true };
const business: UserContext = { ...client, contextType: "business", belongsToBusiness: true };
const enterprise: UserContext = { ...client, contextType: "enterprise", role: "admin" };
const minor: UserContext = { ...freelancer, restricted: true };
const full: UserContext = { ...client, belongsToBusiness: true, businessHeadroom: false };

const REQUESTS: readonly CreateRequest[] = [
	{ entity: "project" },
	{ entity: "listing", kind: "service" },
	{ entity: "team" },
	{ entity: "business" },
];

test("a refusal is given exactly when the create is not offered, and always says why", () => {
	for (const context of [client, freelancer, business, enterprise, minor, full]) {
		for (const request of REQUESTS) {
			const refusal = createRefusal(context, request);
			assertEquals(refusal === null, createOffered(context, request), request.entity);
			if (refusal) assert(refusal.title && refusal.message);
		}
	}
});

test("a client is shown the way to a team and to selling", () => {
	const link = { kind: "link", label: "Become a freelancer", href: "/become-partner" } as const;
	const team = createRefusal(client, { entity: "team" });
	assertEquals(team?.message, TEAM_PERSONA_REFUSAL);
	assertEquals(team?.fix, link);
	const service = createRefusal(client, { entity: "listing", kind: "service" });
	assertEquals(service?.title, "You can't create a service here");
	assertEquals(service?.fix, link);
});

test("no room for another business leads to the plans", () => {
	const refusal = createRefusal(full, { entity: "business" });
	assertEquals(refusal?.title, "Your plan has no room for another business");
	assertEquals(refusal?.fix, {
		kind: "settings",
		label: "See plans",
		section: "billing",
		anchor: "plan",
	});
});

test("someone acting as a business or an enterprise is told to switch, not to change their account", () => {
	const listing = createRefusal(business, { entity: "listing" });
	assertMatch(listing?.message ?? "", /acting as a business\. Switch to your personal account/);
	assertEquals(listing?.fix, undefined);
	const created = createRefusal(enterprise, { entity: "business" });
	assertMatch(created?.message ?? "", /acting as an enterprise/);
});

test("an under-18 account hears the age rule, with no step that would not help", () => {
	for (const request of [REQUESTS[1], REQUESTS[2], REQUESTS[3]]) {
		const refusal = createRefusal(minor, request);
		assertEquals(refusal?.message, RESTRICTED_REFUSAL);
		assertEquals(refusal?.fix, undefined);
	}
	assertEquals(createRefusal(minor, { entity: "project" }), null);
});
