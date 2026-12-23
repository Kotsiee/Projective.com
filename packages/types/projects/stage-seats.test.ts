import { assert, assertEquals, assertFalse } from "@std/assert";
import {
	DEFAULT_STAGE_SEATS,
	limitSeats,
	MAX_STAGE_SEATS,
	ROLES_EXCEED_SEATS,
	roleSeatMax,
	seatBudgetOf,
	type StageSeats,
	UpdateProjectSchema,
} from "./setup.ts";
import { MAX_ACCEPT_TOKENS } from "../files/accept.ts";
import { test } from "@projective/testing";

/**
 * A stage's named roles can never take more seats than the stage has. The form steps, the save gate, the
 * write schema and the service all ask `seatBudgetOf`, so the rule is pinned once, here.
 */

// #region Fixtures
const limited = (seatCount: number, ...quantities: number[]): StageSeats => ({
	capacity: "limited",
	seatCount,
	roles: quantities.map((quantity) => ({ quantity })),
});

const open = (...quantities: number[]): StageSeats => ({
	capacity: "unlimited",
	seatCount: null,
	roles: quantities.map((quantity) => ({ quantity })),
});

const role = (quantity: number) => ({
	id: `r${quantity}`,
	name: "Designer",
	quantity,
	description: "",
	budgetCents: null,
});
// #endregion

// #region The budget
test("fixed seats are counted down by the roles that take them", () => {
	assertEquals(seatBudgetOf(limited(3)), { limit: 3, assigned: 0, unassigned: 3, over: 0 });
	assertEquals(seatBudgetOf(limited(3, 2)), { limit: 3, assigned: 2, unassigned: 1, over: 0 });
	assertEquals(seatBudgetOf(limited(3, 2, 1)), { limit: 3, assigned: 3, unassigned: 0, over: 0 });
	assertEquals(seatBudgetOf(limited(3, 4, 1)), { limit: 3, assigned: 5, unassigned: 0, over: 2 });
});

test("an open stage and a personal one have no limit to pass", () => {
	assertEquals(seatBudgetOf(open(40, 60)), {
		limit: null,
		assigned: 100,
		unassigned: null,
		over: 0,
	});
	assertEquals(seatBudgetOf({ ...limited(1, 5), personal: true }).over, 0);
});

test("stepping every role to its cap fills the stage and never passes it", () => {
	const quantities = [1, 1, 1];
	for (let i = 0; i < quantities.length; i++) {
		quantities[i] = roleSeatMax(seatBudgetOf(limited(7, ...quantities)), quantities[i]);
	}
	assertEquals(quantities, [5, 1, 1]);
	assertEquals(seatBudgetOf(limited(7, ...quantities)).unassigned, 0);
	assertEquals(
		roleSeatMax(seatBudgetOf(limited(3, 5)), 5),
		5,
		"a role already over may only go down",
	);
	assertEquals(roleSeatMax(seatBudgetOf(open(1)), 1), MAX_STAGE_SEATS);
});

test("limiting a stage never cuts the seats its roles already take", () => {
	assertEquals(limitSeats(open(), null).seatCount, DEFAULT_STAGE_SEATS);
	assertEquals(limitSeats(open(4, 2), null).seatCount, 6);
	assertEquals(limitSeats(limited(6, 4), 2).seatCount, 4);
	assertEquals(limitSeats(limited(6, 1), 5).seatCount, 5);
	assertEquals(limitSeats(limited(6), 0).seatCount, 1);
	assertEquals(limitSeats(limited(6), 400).seatCount, MAX_STAGE_SEATS);
});
// #endregion

// #region The write door
test("a save whose roles pass the seats is refused with the sentence the form shows", () => {
	const parse = (stage: Record<string, unknown>) =>
		UpdateProjectSchema.safeParse({ stages: [stage] });

	const over = parse({ capacity: "limited", seatCount: 2, roles: [role(2), role(1)] });
	assertFalse(over.success);
	assertEquals(over.error!.issues[0].message, ROLES_EXCEED_SEATS);
	assertEquals(over.error!.issues[0].path, ["stages", 0, "roles"]);

	assert(parse({ capacity: "limited", seatCount: 3, roles: [role(2), role(1)] }).success);
	assert(parse({ capacity: "unlimited", seatCount: null, roles: [role(40)] }).success);
	assert(parse({ roles: [role(40)] }).success, "half a patch is the service's to check");
	assert(parse({ capacity: "limited", seatCount: 2 }).success);
});

test("a save takes accept tokens and refuses anything else in the list", () => {
	const parse = (allowedFileKinds: string[]) =>
		UpdateProjectSchema.safeParse({ stages: [{ allowedFileKinds }] }).success;
	assert(parse(["image", "doc/sheet", ".usd"]));
	assert(parse([]), "empty means any file");
	assertFalse(parse(["not a token"]));
	assertFalse(parse(Array.from({ length: MAX_ACCEPT_TOKENS + 1 }, (_, i) => `.x${i}`)));
});
// #endregion
