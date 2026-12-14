import { assertEquals } from "@std/assert";
import { PUBLIC_COPY_HINT, publicCopyField, publicCopyRefusal } from "./public-copy.ts";
import { test } from "@projective/testing";

test("publicCopyRefusal: the floor's tagged refusal names the column's field and its sentence", () => {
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

test("publicCopyRefusal: a refusal re-raised without the HINT is read from its sentence", () => {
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

test("publicCopyRefusal: a link refusal keeps its own sentence", () => {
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

test("publicCopyRefusal: an alias maps a column the form names differently", () => {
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

test("publicCopyRefusal: any other 22023 is not the floor's", () => {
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

test("publicCopyField: camelCase, and a *_text twin is its rich column's field", () => {
	assertEquals(publicCopyField("seo_description"), "seoDescription");
	assertEquals(publicCopyField("body_text"), "body");
	assertEquals(publicCopyField("stage_template"), "stageTemplate");
	assertEquals(publicCopyField("reply_comment", { reply_comment: "body" }), "body");
});

test("publicCopyRefusal: a list row's refusal keeps its row in the field (PRD-D17)", () => {
	assertEquals(
		publicCopyRefusal({
			code: "22023",
			message: "experience.2.org_name: Public text can't include email addresses.",
			details: "experience.2.org_name",
			hint: PUBLIC_COPY_HINT,
		}),
		{
			column: "experience.2.org_name",
			field: "experience.2.orgName",
			message: "Public text can't include email addresses.",
		},
	);
	assertEquals(
		publicCopyRefusal({
			code: "22023",
			message: "certifications.0.credential_url: A link can't point to a payment service.",
			details: "certifications.0.credential_url",
			hint: PUBLIC_COPY_HINT,
		})?.field,
		"certifications.0.credentialUrl",
	);
	assertEquals(publicCopyField("education.1.field"), "education.1.field");
});

test("publicCopyRefusal: a row's other refusal is not the floor's", () => {
	assertEquals(
		publicCopyRefusal({
			code: "22023",
			message: "experience.2: check the enterprise, role and years",
		}),
		null,
	);
});
