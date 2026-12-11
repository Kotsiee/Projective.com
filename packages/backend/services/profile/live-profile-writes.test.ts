import { assertEquals } from "@std/assert";
import { ProfileSavePatchSchema, SavePortfolioPieceSchema } from "@projective/types/profile";
import {
	portfolioPayload,
	profileScreenFields,
	refusalFrom,
	savePayload,
} from "./live-profile-writes.ts";

/**
 * live-profile-writes_test — the snake_case piece `org.save_portfolio_piece` reads (Decisions #439,
 * #688): every field travels, an empty client or category as none, each new item and the cover as
 * the RENDITION the pipeline cut — never the library asset the editor named — and an absent cover or
 * item list as no key at all, because the door reads a present `null` as "clear it".
 */

Deno.test("a new piece travels with its renditions, not the library assets", () => {
	const input = SavePortfolioPieceSchema.parse({
		title: " Calm onboarding ",
		client: "  ",
		category: "Mobile",
		isPublic: false,
		media: [{ sourceAssetId: "0b7c1e2d-3f4a-4b5c-8d6e-7f8091a2b3c4", caption: " Hero " }],
		cover: { sourceAssetId: "1b7c1e2d-3f4a-4b5c-8d6e-7f8091a2b3c4" },
	});
	assertEquals(
		portfolioPayload(input, [{ file_id: "rendition-1", kind: "video", caption: "Hero" }], "rendition-2"),
		{
			id: null,
			title: "Calm onboarding",
			client: null,
			category: "Mobile",
			description: "",
			is_public: false,
			media: [{ file_id: "rendition-1", kind: "video", caption: "Hero" }],
			cover_file_id: "rendition-2",
		},
	);
});

Deno.test("an edit that keeps its items and cover sends neither key", () => {
	const input = SavePortfolioPieceSchema.parse({
		id: "6f1d2b8e-4a1c-4c55-9d1e-2f6b0e3a7c10",
		title: "Night mode",
		client: "Lantern Commerce",
		category: null,
		description: "Contrast and type at low light.",
		isPublic: true,
	});
	assertEquals(portfolioPayload(input, undefined, undefined), {
		id: "6f1d2b8e-4a1c-4c55-9d1e-2f6b0e3a7c10",
		title: "Night mode",
		client: "Lantern Commerce",
		category: null,
		description: "Contrast and type at low light.",
		is_public: true,
	});
});

Deno.test("clearing the cover sends an explicit null", () => {
	const input = SavePortfolioPieceSchema.parse({
		id: "6f1d2b8e-4a1c-4c55-9d1e-2f6b0e3a7c10",
		title: "Night mode",
		isPublic: true,
		cover: null,
	});
	assertEquals(portfolioPayload(input, undefined, null).cover_file_id, null);
	assertEquals("cover_file_id" in portfolioPayload(input, undefined, null), true);
});

// #region Role months
Deno.test("a role's months travel as start_month / end_month; a year-only role sends nulls", () => {
	const patch = ProfileSavePatchSchema.parse({
		experience: [
			{
				orgName: "Atelier",
				role: "Lead",
				startYear: "2019",
				startMonth: 3,
				isCurrent: true,
				summary: "",
			},
			{
				orgName: "Nova",
				role: "Designer",
				startYear: "2016",
				startMonth: 1,
				endYear: "2019",
				endMonth: 2,
				isCurrent: false,
				summary: "",
			},
			{
				orgName: "Fern",
				role: "Intern",
				startYear: "2014",
				endYear: "2015",
				isCurrent: false,
				summary: "",
			},
		],
	});
	const rows = savePayload(patch).experience as Array<Record<string, unknown>>;
	assertEquals(
		rows.map((r) => [r.org_name, r.start_year, r.start_month, r.end_year, r.end_month]),
		[
			["Atelier", "2019", 3, null, null],
			["Nova", "2016", 1, "2019", 2],
			["Fern", "2014", null, "2015", null],
		],
	);
});

Deno.test("refusalFrom: a month refusal lands on the role's row", () => {
	assertEquals(
		refusalFrom({ code: "22023", message: "experience.1: an end month needs an end year" }).errors,
		{ "experience.1": "An end month needs an end year" },
	);
});
// #endregion

// #region Qualification and certification months (Decision #695)
Deno.test("a qualification's months travel; an end month without an end year never does", () => {
	const patch = ProfileSavePatchSchema.parse({
		education: [
			{
				school: "ENSAD",
				credential: "MA",
				field: "Design",
				startYear: "2018",
				startMonth: 9,
				endYear: "2021",
				endMonth: 6,
			},
			{ school: "UCL", credential: "BSc", field: "Maths", startYear: "2024", startMonth: 9 },
			{ school: "Fern", credential: "Cert", field: "", startYear: "2014", endYear: "2015" },
		],
	});
	const rows = savePayload(patch).education as Array<Record<string, unknown>>;
	assertEquals(
		rows.map((r) => [r.school, r.start_year, r.start_month, r.end_year, r.end_month]),
		[
			["ENSAD", "2018", 9, "2021", 6],
			["UCL", "2024", 9, null, null],
			["Fern", "2014", null, "2015", null],
		],
	);
});

Deno.test("a certification's months travel; no expiry year sends no expiry month", () => {
	const patch = ProfileSavePatchSchema.parse({
		certifications: [
			{
				name: "AWS SA",
				issuer: "AWS",
				issuedYear: "2022",
				issuedMonth: 3,
				expiresYear: "2025",
				expiresMonth: 3,
			},
			{ name: "Swift", issuer: "Apple", issuedYear: "2023", issuedMonth: 11 },
		],
	});
	const rows = savePayload(patch).certifications as Array<Record<string, unknown>>;
	assertEquals(
		rows.map((r) => [r.name, r.issued_year, r.issued_month, r.expires_year, r.expires_month]),
		[
			["AWS SA", "2022", 3, "2025", 3],
			["Swift", "2023", 11, null, null],
		],
	);
});

Deno.test("refusalFrom: a qualification's or certification's month refusal lands on its row", () => {
	assertEquals(
		refusalFrom({ code: "22023", message: "education.0: an end month needs an end year" }).errors,
		{ "education.0": "An end month needs an end year" },
	);
	assertEquals(
		refusalFrom({
			code: "22023",
			message: "certifications.2: it can't expire before it was issued",
		})
			.errors,
		{ "certifications.2": "It can't expire before it was issued" },
	);
});
// #endregion

// #region Public copy (T&S P2a, #634)
Deno.test("refusalFrom: public copy in the story is a 422 on story, the field the editor shows", () => {
	const result = refusalFrom({
		code: "22023",
		message: "bio: Public text can't include bank account numbers.",
		details: "bio",
		hint: "public_copy",
	});
	assertEquals(result.status, 422);
	assertEquals(result.errors, { story: "Public text can't include bank account numbers." });
});

Deno.test("refusalFrom: public copy in the headline is a 422 on headline", () => {
	assertEquals(
		refusalFrom({
			code: "22023",
			message: "headline: Public text can't include phone numbers.",
			details: "headline",
			hint: "public_copy",
		}).errors,
		{ headline: "Public text can't include phone numbers." },
	);
});

// The rest of the profile (PRD-D17): each refusal lands on the control the editor draws.
Deno.test("refusalFrom: a ledger row's public copy lands on that row's own field", () => {
	const floor = (column: string, sentence: string) =>
		refusalFrom({
			code: "22023",
			message: `${column}: ${sentence}`,
			details: column,
			hint: "public_copy",
		});
	const email = "Public text can't include email addresses.";
	assertEquals(floor("experience.1.org_name", email).errors, { "experience.1.orgName": email });
	const handle = "Public text can't include social media handles.";
	assertEquals(floor("education.0.field", handle).errors, { "education.0.field": handle });
	const link = floor("certifications.0.credential_url", "A link can't point to a payment service.");
	assertEquals(link.status, 422);
	assertEquals(link.errors, {
		"certifications.0.credentialUrl": "A link can't point to a payment service.",
	});
});

Deno.test("refusalFrom: a portfolio client, an organisation's name and a skill name their form fields", () => {
	const floor = (column: string) =>
		refusalFrom({
			code: "22023",
			message: `${column}: Public text can't include phone numbers.`,
			details: column,
			hint: "public_copy",
		}).errors;
	assertEquals(floor("client_name"), { client: "Public text can't include phone numbers." });
	assertEquals(floor("trading_name"), { name: "Public text can't include phone numbers." });
	assertEquals(floor("name"), { name: "Public text can't include phone numbers." });
	assertEquals(floor("skills"), { skills: "Public text can't include phone numbers." });
	assertEquals(floor("alt"), { alt: "Public text can't include phone numbers." });
});

Deno.test("profileScreenFields: each ledger row is one field on its row; a person's name is the floor's", () => {
	const patch = ProfileSavePatchSchema.parse({
		firstName: "Sam",
		lastName: "Lee",
		name: "Studio North",
		headline: "Designer",
		skills: ["figma", "branding"],
		experience: [{
			orgName: "Atelier",
			role: "Lead",
			startYear: "2019",
			isCurrent: true,
			summary: "",
		}],
		education: [{ school: "UCL", credential: "BA", field: "Design", startYear: "2012" }],
		certifications: [{ name: "Scrum Master", issuer: "Scrum.org", issuedYear: "2020" }],
	});
	assertEquals(profileScreenFields(patch), {
		headline: "Designer",
		story: undefined,
		name: "Studio North",
		skills: "figma\nbranding",
		"experience.0": "Atelier\nLead",
		"education.0": "UCL\nBA\nDesign",
		"certifications.0": "Scrum Master\nScrum.org",
	});
	assertEquals(profileScreenFields({ city: "Leeds" }), {
		headline: undefined,
		story: undefined,
		name: undefined,
		skills: undefined,
	});
});
// #endregion
