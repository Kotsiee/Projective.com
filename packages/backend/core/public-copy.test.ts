import { assertEquals } from "@std/assert";
import { PUBLIC_COPY_HINT, publicCopyField, publicCopyRefusal } from "./public-copy.ts";

Deno.test("publicCopyRefusal: the floor's tagged refusal names the column's field and its sentence", () => {
	assertEquals(
		publicCopyRefusal({
			code: "22023",
			message: "description_text: Public text can't include phone numbers.",
			details: "description_text",
			hint: PUBLIC_COPY_HINT,
		}),
		{
			column: "description_text",
			field: "description",
			message: "Public text can't include phone numbers.",
		},
	);
});

Deno.test("publicCopyRefusal: a refusal re-raised without the HINT is read from its sentence", () => {
	assertEquals(
		publicCopyRefusal({
			code: "22023",
			message: "screening_questions: Public text can't include email addresses and phone numbers.",
			details: null,
			hint: "basics",
		}),
		{
			column: "screening_questions",
			field: "screeningQuestions",
			message: "Public text can't include email addresses and phone numbers.",
		},
	);
});

Deno.test("publicCopyRefusal: a link refusal keeps its own sentence", () => {
	assertEquals(
		publicCopyRefusal({
			code: "22023",
			message:
				"website: A link can't point to a messaging app, a booking page or another marketplace.",
			details: "website",
			hint: PUBLIC_COPY_HINT,
		})?.message,
		"A link can't point to a messaging app, a booking page or another marketplace.",
	);
});

Deno.test("publicCopyRefusal: an alias maps a column the form names differently", () => {
	assertEquals(
		publicCopyRefusal({
			code: "22023",
			message: "bio: Public text can't include bank account numbers.",
			details: "bio",
			hint: PUBLIC_COPY_HINT,
		}, { bio: "story" })?.field,
		"story",
	);
});

Deno.test("publicCopyRefusal: any other 22023 is not the floor's", () => {
	assertEquals(
		publicCopyRefusal({ code: "22023", message: "headline: must be 160 characters or fewer" }),
		null,
	);
	assertEquals(
		publicCopyRefusal({
			code: "42501",
			message: "title: Public text can't include phone numbers.",
		}),
		null,
	);
	assertEquals(publicCopyRefusal(null), null);
});

Deno.test("publicCopyField: camelCase, and a *_text twin is its rich column's field", () => {
	assertEquals(publicCopyField("seo_description"), "seoDescription");
	assertEquals(publicCopyField("body_text"), "body");
	assertEquals(publicCopyField("stage_template"), "stageTemplate");
	assertEquals(publicCopyField("reply_comment", { reply_comment: "body" }), "body");
});
