import { assert, assertEquals } from "@std/assert";
import {
	UpdateMemberInputSchema,
	UpdatePayoutInputSchema,
	UpdateSpendInputSchema,
	UpsertRoleInputSchema,
	WORKSPACE_CAPABILITIES_MAX,
	WORKSPACE_MONEY_MEMBERS_MAX,
	WorkspaceCapability,
} from "./mod.ts";
import { AUTO_RESPONSE_CAP, MessagingSettingsSchema } from "../messaging/mod.ts";
import { test } from "@projective/testing";

/**
 * Every list a request sends has a maximum (Decision #771): the one it was given is accepted whole, one
 * more is refused, and the refusal is the list's own, so a long list is never checked item by item.
 */

// #region Cases

const capability = WorkspaceCapability.options[0];
const member = (i: number) => `m-${i}`;

/** Each list: the schema, its path, its maximum, and a whole body holding `n` of its items. */
const LISTS = [
	...(["granted", "revoked", "relinquish"] as const).map((name) => ({
		name,
		schema: UpdateMemberInputSchema,
		max: WORKSPACE_CAPABILITIES_MAX,
		body: (n: number) => ({
			kind: "team",
			workspaceId: "w",
			memberId: "m",
			[name]: Array.from({ length: n }, () => capability),
		}),
	})),
	{
		name: "capabilities",
		schema: UpsertRoleInputSchema,
		max: WORKSPACE_CAPABILITIES_MAX,
		body: (n: number) => ({
			kind: "team",
			workspaceId: "w",
			name: "Role",
			capabilities: Array.from({ length: n }, () => capability),
		}),
	},
	{
		name: "stakes",
		schema: UpdatePayoutInputSchema,
		max: WORKSPACE_MONEY_MEMBERS_MAX,
		body: (n: number) => ({
			workspaceId: "w",
			stakes: Array.from({ length: n }, (_, i) => ({ memberId: member(i), shareBp: 1 })),
		}),
	},
	...(["approverIds", "contributorIds"] as const).map((name) => ({
		name,
		schema: UpdateSpendInputSchema,
		max: WORKSPACE_MONEY_MEMBERS_MAX,
		body: (n: number) => ({
			workspaceId: "w",
			[name]: Array.from({ length: n }, (_, i) => member(i)),
		}),
	})),
	{
		name: "limits",
		schema: UpdateSpendInputSchema,
		max: WORKSPACE_MONEY_MEMBERS_MAX,
		body: (n: number) => ({
			workspaceId: "w",
			limits: Array.from({ length: n }, (_, i) => ({ memberId: member(i), limitMinor: 1 })),
		}),
	},
	{
		name: "autoResponses",
		schema: MessagingSettingsSchema,
		max: AUTO_RESPONSE_CAP,
		body: (n: number) => ({
			autoResponsesEnabled: true,
			autoResponses: Array.from({ length: n }, (_, i) => ({
				id: `ar-${i}`,
				enabled: true,
				name: "Greeting",
				trigger: "any",
				serviceId: null,
				serviceName: null,
				productId: null,
				productName: null,
				keyword: null,
				statusCondition: null,
				startsAt: null,
				endsAt: null,
				message: "Hello",
				aiAssist: false,
			})),
			notifications: {
				muteAll: false,
				newMessage: true,
				mentions: true,
				groupActivity: true,
				serviceInquiries: true,
				sound: true,
				quietHoursEnabled: false,
				quietStart: "22:00",
				quietEnd: "07:00",
			},
			readReceipts: true,
			showTypingIndicator: true,
		}),
	},
];

// #endregion

test("a capability list holds each capability once, and no more", () => {
	assertEquals(WORKSPACE_CAPABILITIES_MAX, new Set(WorkspaceCapability.options).size);
});

for (const { name, schema, max, body } of LISTS) {
	test(`${name}: ${max} items are accepted and one more is refused as too many`, () => {
		const full = schema.safeParse(body(max));
		assert(full.success, JSON.stringify(full.error?.issues[0]));
		const over = schema.safeParse(body(max + 1));
		assertEquals(
			over.error?.issues.map((issue) => [issue.code, issue.path.join(".")]),
			[["too_big", name]],
		);
	});

	test(`${name}: a long list of invalid items answers one problem, not one for each`, () => {
		const hostile = { ...body(1), [name]: Array.from({ length: 50_000 }, () => 0) };
		const issues = schema.safeParse(hostile).error?.issues ?? [];
		assertEquals(issues.filter((issue) => issue.path[0] === name).length, 1);
	});
}
