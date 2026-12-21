import { assert, assertEquals } from "@std/assert";
import { z } from "zod";
import { test } from "@projective/testing";
import {
	CreateListingInputSchema,
	LISTING_TITLE_REQUIRED,
	UpdateListingInputSchema,
} from "@projective/types/catalogue";
import {
	CreateProjectSchema,
	PROJECT_TITLE_REQUIRED,
	UpdateProjectSchema,
} from "@projective/types/projects";
import { humanIssue } from "./human-issue.ts";

/** Zod's own wording, in any of its forms. */
const ZOD_WORDS = /expected|received|>=|<=|Invalid (input|option|string|format)|Too (small|big)/;

/** The first message a value earns, parsed the way the routes parse. */
function refusal(schema: z.ZodType, value: unknown): string | undefined {
	return schema.safeParse(value, { error: humanIssue }).error?.issues[0]?.message;
}

test("a check with no sentence of its own reads as plain words", () => {
	const cases: Array<[z.ZodType, unknown, string]> = [
		[z.string().min(1), "", "This can't be empty."],
		[z.string().min(3), "ab", "Use at least 3 characters."],
		[z.string().max(1), "ab", "Keep this to 1 character or fewer."],
		[z.array(z.string()).min(1), [], "Add at least 1 item."],
		[z.array(z.string()).max(2), ["a", "b", "c"], "Add up to 2 items."],
		[z.number().min(5), 4, "Enter 5 or more."],
		[z.number().positive(), 0, "Enter a number above 0."],
		[z.number().max(5), 6, "Enter 5 or less."],
		[z.string(), undefined, "This is required."],
		[z.string(), 42, "This isn't a value we can use here."],
		[z.enum(["a", "b"]), "c", "Choose one of the options."],
		[z.email(), "nope", "This isn't in the right format."],
	];
	for (const [schema, value, message] of cases) assertEquals(refusal(schema, value), message);
});

test("a schema's own sentence is kept", () => {
	assertEquals(refusal(z.string().min(1, "Name it."), ""), "Name it.");
});

test("clearing a title says what to do, on create and on edit", () => {
	for (const title of ["", "   "]) {
		assertEquals(
			refusal(CreateListingInputSchema, { title, kind: "product", currency: "GBP" }),
			LISTING_TITLE_REQUIRED,
		);
		assertEquals(
			refusal(UpdateListingInputSchema, { id: "lst-a1b2", expectedUpdatedAt: "2026-12-21", title }),
			LISTING_TITLE_REQUIRED,
		);
		assertEquals(refusal(UpdateProjectSchema, { title }), PROJECT_TITLE_REQUIRED);
	}
	assertEquals(LISTING_TITLE_REQUIRED, "Please enter a title for your listing.");
});

test("no refusal of an empty or mistyped form carries Zod's own words", () => {
	for (
		const schema of [
			CreateListingInputSchema,
			UpdateListingInputSchema,
			CreateProjectSchema,
			UpdateProjectSchema,
		]
	) {
		const fields = Object.keys((schema as unknown as { shape?: object }).shape ?? {});
		for (const value of ["", 42, null, [], {}, -1, "x".repeat(20_000)]) {
			const body = Object.fromEntries(fields.map((field) => [field, value]));
			const issues = schema.safeParse(body, { error: humanIssue }).error?.issues ?? [];
			for (const issue of issues) {
				assert(!ZOD_WORDS.test(issue.message), `${issue.path.join(".")}: ${issue.message}`);
			}
		}
	}
});
