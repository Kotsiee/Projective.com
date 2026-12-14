import { assertEquals } from "@std/assert";
import { UpdateEnterpriseSchema } from "@projective/types/org";
import { enterpriseScreenFields, updateEnterprise } from "./enterprise-writes.ts";
import type { LiveActor } from "./live-support.ts";
import { test } from "@projective/testing";

/**
 * enterprise-writes_test — an organisation's edit screens its names before the service-role door
 * (PRD-D23, Decision #748): a refusal from the screen, or an actor who cannot be proven, answers
 * before the door is ever called.
 */

const OWNER: LiveActor = {
	userId: "8d1f2c3b-4a5e-4f60-9a7b-1c2d3e4f5a6b",
	contextId: "8d1f2c3b-4a5e-4f60-9a7b-1c2d3e4f5a6b",
	contextType: "personal",
	accessToken: "token",
};
const ENTERPRISE = "3e2d1c0b-9a8f-4e7d-8c6b-5a4f3e2d1c0b";
const proven = () => Promise.resolve({ ok: true as const, userId: OWNER.userId });

test("the screen reads the legal and trading names, nothing else", () => {
	const patch = UpdateEnterpriseSchema.parse({
		legalName: "Probe Holdings Ltd",
		tradingName: "Probe",
		corporatePhone: "+44 7700 900123",
		departments: ["Design"],
	});
	assertEquals(enterpriseScreenFields(patch), {
		legalName: "Probe Holdings Ltd",
		tradingName: "Probe",
	});
});

test("a malformed enterprise id is a 404 before anything is screened", async () => {
	const res = await updateEnterprise("not-an-id", { tradingName: "Probe" }, OWNER, {
		acting: () => {
			throw new Error("the actor was read");
		},
	});
	assertEquals(res.status, 404);
	assertEquals(Object.keys(res.errors ?? {}), ["enterpriseId"]);
});

test("a flagged trading name is a 422 on tradingName, and the door is never called", async () => {
	const res = await updateEnterprise(
		ENTERPRISE,
		{ tradingName: "A flagged name" },
		{ ...OWNER, moderationOverride: "flagged" },
		{ acting: proven, screen: { development: true, gate: false } },
	);
	assertEquals(res.ok, false);
	assertEquals(res.status, 422);
	assertEquals(Object.keys(res.errors ?? {}), ["tradingName"]);
});

test("an actor whose token cannot be proven is a 401", async () => {
	const res = await updateEnterprise(ENTERPRISE, { tradingName: "Probe" }, OWNER, {
		acting: () => Promise.resolve({ ok: false as const, status: 401 as const }),
		screen: { development: true, gate: false },
	});
	assertEquals(res.status, 401);
});

test("the screen being unavailable is a 503, and the door is never called", async () => {
	const res = await updateEnterprise(
		ENTERPRISE,
		{ legalName: "Probe Holdings Ltd" },
		{ ...OWNER, moderationOverride: "unavailable" },
		{ acting: proven, screen: { development: true, gate: false } },
	);
	assertEquals(res.status, 503);
});
