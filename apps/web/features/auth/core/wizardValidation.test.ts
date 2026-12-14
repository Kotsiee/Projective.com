/// <reference lib="dom" />
import { assertEquals } from "@std/assert";
import { createJoinStore, type JoinInit } from "./wizardStore.ts";
import { stepOwningError } from "./wizardValidation.ts";
import { test } from "@projective/testing";

/**
 * wizardValidation_test — a field the server refuses lands on the step that renders it (PRD-D24,
 * Decision #748): a name the public-copy floor refuses is shown under First or Last name, not only
 * as the form's banner on the last step.
 */

const REFUSED = "Public text can't include phone numbers.";

function storeAtLastStep(init: Partial<JoinInit>) {
	const store = createJoinStore({
		redirectTo: "/home",
		accountType: "individual",
		intent: "client",
		prefill: null,
		...init,
	});
	store.stepIndex.value = store.steps.value.length - 1;
	return store;
}

test("an individual's refused name lands on the Profile step", () => {
	const store = storeAtLastStep({});
	const at = stepOwningError(store, { lastName: REFUSED });
	assertEquals(store.steps.value[at]?.id, "identity");
});

test("an enterprise owner's refused name lands on the step that asks for the owner", () => {
	const store = storeAtLastStep({ accountType: "enterprise", intent: "" });
	const at = stepOwningError(store, { ownerFirstName: REFUSED });
	assertEquals(store.steps.value[at]?.id, "credentials");
});

test("a profile-less owner's one step owns their name", () => {
	const store = storeAtLastStep({ accountType: "enterprise", intent: "", complete: "owner" });
	assertEquals(stepOwningError(store, { firstName: REFUSED }), store.steps.value.length - 1);
});

test("a refusal no step renders stays on the banner", () => {
	const store = storeAtLastStep({});
	assertEquals(stepOwningError(store, { somethingElse: REFUSED }), -1);
	assertEquals(stepOwningError(store, { firstName: null }), -1);
});
