import { assertEquals } from "@std/assert";
import {
	checkPublicName,
	OWNER_NAME_FIELDS,
	PERSON_NAME_FIELDS,
	publicNameRefusal,
} from "./public-name.ts";
import { test } from "@projective/testing";

/**
 * public-name_test — `/join` answers a name the floor refuses under the form's own field (PRD-D24,
 * Decision #748), and a check that cannot run never fails the sign-up.
 */

const PHONE = "Public text can't include phone numbers.";
const EMAIL = "Public text can't include email addresses.";

test("a clean name is no refusal", () => {
	assertEquals(publicNameRefusal({}), null);
});

test("a refused half is a 422 under the individual form's field", () => {
	const res = publicNameRefusal({ last_name: PHONE }, PERSON_NAME_FIELDS);
	assertEquals(res?.status, 422);
	assertEquals(res?.message, PHONE);
	assertEquals(res?.errors, { lastName: PHONE });
});

test("an enterprise owner's name lands under the owner's fields, both halves at once", () => {
	const res = publicNameRefusal({ first_name: EMAIL, last_name: PHONE }, OWNER_NAME_FIELDS);
	assertEquals(res?.message, EMAIL);
	assertEquals(res?.errors, { ownerFirstName: EMAIL, ownerLastName: PHONE });
});

test("an answer that does not parse is no refusal: the floor still holds at provisioning", () => {
	assertEquals(publicNameRefusal(null), null);
	assertEquals(publicNameRefusal({ full_name: PHONE }), null);
});

test("checkPublicName asks the floor and keys its answer", async () => {
	const calls: string[][] = [];
	const res = await checkPublicName("07700", "900123", PERSON_NAME_FIELDS, (first, last) => {
		calls.push([first, last]);
		return Promise.resolve({ data: { last_name: PHONE }, error: null });
	});
	assertEquals(calls, [["07700", "900123"]]);
	assertEquals(res?.errors, { lastName: PHONE });
});

test("a check that errors or throws never fails the sign-up", async () => {
	const quiet = console.error;
	console.error = () => {};
	try {
		assertEquals(
			await checkPublicName(
				"Sam",
				"Lee",
				PERSON_NAME_FIELDS,
				() => Promise.resolve({ data: null, error: { code: "PGRST301" } }),
			),
			null,
		);
		assertEquals(
			await checkPublicName(
				"Sam",
				"Lee",
				PERSON_NAME_FIELDS,
				() => Promise.reject(new Error("down")),
			),
			null,
		);
	} finally {
		console.error = quiet;
	}
});
