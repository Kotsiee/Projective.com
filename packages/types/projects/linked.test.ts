import { assert, assertEquals } from "@std/assert";
import { CreateProjectSchema } from "./create.ts";
import {
	canPrefillFromTicket,
	linkedCardLine,
	linkedProjectMeta,
	type LinkedProjectRef,
	prefillFromTicket,
	provenanceHref,
	provenanceItems,
} from "./linked.ts";
import { test } from "@projective/testing";

const ref = (title: string, statusLabel = "Draft"): LinkedProjectRef => ({
	slug: "prj-23456789ab",
	title,
	archetype: "task",
	status: "draft",
	statusLabel,
});

test("the card line names the first linked project and counts the rest", () => {
	assertEquals(linkedCardLine(undefined), null);
	assertEquals(linkedCardLine([]), null);
	assertEquals(linkedCardLine([ref("Logo pack")]), "Logo pack · Draft");
	assertEquals(
		linkedCardLine([ref("Logo pack", "Active"), ref("Fonts"), ref("Icons")]),
		"Logo pack · Active · +2 more",
	);
});

test("the inspector meta is archetype then status", () => {
	assertEquals(linkedProjectMeta({ ...ref("Logo pack", "Completed"), archetype: "one_off" }), [
		"One-off",
		"Completed",
	]);
});

test("provenance reads as spawned from a ticket, or linked to a pipeline", () => {
	const pipeline = { slug: "prj-23456789ab", title: "Brand pipeline" };
	const ticket = { slug: "tkt-23456789ab", title: "Logo" };
	assertEquals(provenanceItems({ pipeline, ticket }), ["Spawned from Brand pipeline", "Logo"]);
	assertEquals(provenanceItems({ pipeline, ticket: null }), ["Linked to Brand pipeline"]);
	assertEquals(
		provenanceHref({ pipeline, ticket }),
		"/projects/prj-23456789ab/board?tkv=tkt-23456789ab",
	);
	assertEquals(provenanceHref({ pipeline, ticket: null }), "/projects/prj-23456789ab");
});

test("pre-fill takes only the empty fields and never overwrites what was typed", () => {
	const ticket = { title: "Logo for the launch", brief: "Three directions, vector." };
	assertEquals(prefillFromTicket({ title: "", description: "" }, ticket), {
		title: "Logo for the launch",
		description: "Three directions, vector.",
	});
	assertEquals(prefillFromTicket({ title: "My name", description: "  " }, ticket), {
		title: "My name",
		description: "Three directions, vector.",
	});
	assert(!canPrefillFromTicket({ title: "Mine", description: "Also mine" }, ticket));
	assert(canPrefillFromTicket({ title: "Mine", description: "" }, ticket));
	assertEquals(
		prefillFromTicket({ title: "", description: "" }, { title: "x".repeat(300), brief: "" }).title
			.length,
		160,
	);
});

test("the create payload takes a slug-addressed link and refuses a uuid", () => {
	const base = { title: "Logo pack", format: "one_off", currency: "GBP" };
	const linked = CreateProjectSchema.safeParse({
		...base,
		source: { projectSlug: "prj-23456789ab", ticketSlug: "tkt-23456789ab" },
	});
	assert(linked.success);
	assertEquals(linked.data.source?.ticketSlug, "tkt-23456789ab");
	assert(
		CreateProjectSchema.safeParse({ ...base, source: { projectSlug: "prj-23456789ab" } }).success,
	);
	assert(
		!CreateProjectSchema.safeParse({
			...base,
			source: { projectSlug: "3febfec7-9ca8-4dd5-a12f-c864c41a8519" },
		}).success,
	);
	assertEquals(CreateProjectSchema.parse(base).source, undefined);
});
