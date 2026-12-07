import { assertEquals } from "@std/assert";
import type { ProfileEditModel } from "@projective/types/profile";
import { draftOf, errorFor, errorsFromIssues, isDirty, patchOf } from "./edit-model.ts";

const SECTIONS = {
	identity: true,
	about: true,
	languages: true,
	skills: true,
	experience: true,
	location: true,
	visibility: true,
};

function model(): ProfileEditModel {
	return {
		handle: "@ada",
		kind: "freelancer",
		ownerType: "user",
		firstName: "Ada",
		lastName: "Lovelace",
		name: "",
		headline: "Engines",
		story: "Notes.",
		city: "London",
		country: "UK",
		timezone: "Europe/London",
		visibility: "public",
		languages: [{ code: "EN", level: "native" }],
		skills: ["Mathematics"],
		experience: [{
			id: "8a8b2d8e-2f7a-4cbc-9a5f-8a4f7d1f0c11",
			orgName: "Analytical Engine",
			role: "Programmer",
			startYear: "1842",
			endYear: null,
			isCurrent: true,
			summary: "",
		}],
		education: [],
		certifications: [{
			id: "0b8e7c1d-5a86-4bde-8a9f-3c3f5e5d7a22",
			name: "Cert",
			issuer: "Body",
			issuedYear: "2020",
			expiresYear: null,
			credentialUrl: null,
			verified: true,
		}],
		settings: { allowAvatarExpand: false, showLocation: true, showLocalTime: true },
		avatar: null,
		showcase: [],
		sections: SECTIONS,
	};
}

Deno.test("an untouched draft sends nothing", () => {
	const base = draftOf(model());
	assertEquals(patchOf(base, draftOf(model()), SECTIONS, true), {});
	assertEquals(isDirty(base, draftOf(model()), SECTIONS, true), false);
});

Deno.test("only the changed fields and sections travel", () => {
	const base = draftOf(model());
	const draft = { ...base, headline: " Analytical engines ", skills: ["Mathematics", " Poetry "] };
	assertEquals(patchOf(base, draft, SECTIONS, true), {
		headline: "Analytical engines",
		skills: ["Mathematics", "Poetry"],
	});
});

Deno.test("a current role drops its end year, and verification never travels", () => {
	const base = draftOf(model());
	const draft = {
		...base,
		experience: base.experience.map((e) => ({ ...e, endYear: "1843" })),
		certifications: base.certifications.map((c) => ({ ...c, name: "Cert II" })),
	};
	const patch = patchOf(base, draft, SECTIONS, true);
	assertEquals(patch.experience?.[0].endYear, null);
	assertEquals("verified" in (patch.certifications?.[0] ?? {}), false);
	assertEquals(patch.certifications?.[0].name, "Cert II");
});

// #region Months
Deno.test("an unset month is no edit, whether the row omits it or holds null", () => {
	const stored = model();
	stored.experience = stored.experience.map((e) => ({ ...e, startMonth: null, endMonth: null }));
	const base = draftOf(stored);
	const omitted = {
		...base,
		experience: base.experience.map(({ startMonth: _s, endMonth: _e, ...row }) => row),
	};
	assertEquals(patchOf(base, omitted, SECTIONS, true), {});
	assertEquals(isDirty(base, omitted, SECTIONS, true), false);
	const reordered = {
		...base,
		experience: base.experience.map(({ startMonth, endMonth, ...row }) => ({
			endMonth,
			startMonth,
			...row,
		})),
	};
	assertEquals(isDirty(base, reordered, SECTIONS, true), false);
});

Deno.test("a month change travels with the whole list", () => {
	const base = draftOf(model());
	const draft = { ...base, experience: base.experience.map((e) => ({ ...e, startMonth: 3 })) };
	const patch = patchOf(base, draft, SECTIONS, true);
	assertEquals(patch.experience?.[0].startMonth, 3);
	assertEquals(patch.experience?.[0].endMonth, null);
});

Deno.test("a current role drops its end month with its end year", () => {
	const base = draftOf(model());
	const draft = {
		...base,
		experience: base.experience.map((e) => ({ ...e, startMonth: 3, endYear: "1843", endMonth: 6 })),
	};
	const sent = patchOf(base, draft, SECTIONS, true).experience?.[0];
	assertEquals([sent?.startMonth, sent?.endYear, sent?.endMonth], [3, null, null]);
});

Deno.test("an ended role keeps its end month; with no end year it sends none", () => {
	const base = draftOf(model());
	const ended = {
		...base,
		experience: base.experience.map((e) => ({
			...e,
			isCurrent: false,
			endYear: "1843",
			endMonth: 6,
		})),
	};
	assertEquals(patchOf(base, ended, SECTIONS, true).experience?.[0].endMonth, 6);
	const open = {
		...base,
		experience: base.experience.map((e) => ({ ...e, isCurrent: false, endYear: "", endMonth: 6 })),
	};
	const sent = patchOf(base, open, SECTIONS, true).experience?.[0];
	assertEquals([sent?.endYear, sent?.endMonth], [null, null]);
});

Deno.test("a certification stored without months is untouched by a draft that holds nulls", () => {
	const base = draftOf(model());
	const nulls = {
		...base,
		certifications: base.certifications.map((c) => ({
			...c,
			issuedMonth: null,
			expiresMonth: null,
		})),
	};
	assertEquals(patchOf(base, nulls, SECTIONS, true), {});
	assertEquals(isDirty(base, nulls, SECTIONS, true), false);
});

Deno.test("a certification's issue month travels; an expiry month with no expiry year does not", () => {
	const base = draftOf(model());
	const draft = {
		...base,
		certifications: base.certifications.map((c) => ({
			...c,
			issuedMonth: 3,
			expiresYear: "",
			expiresMonth: 6,
		})),
	};
	const sent = patchOf(base, draft, SECTIONS, true).certifications?.[0];
	assertEquals([sent?.issuedMonth, sent?.expiresYear, sent?.expiresMonth], [3, null, null]);
	const expiring = {
		...base,
		certifications: base.certifications.map((c) => ({
			...c,
			expiresYear: "2024",
			expiresMonth: 6,
		})),
	};
	const kept = patchOf(base, expiring, SECTIONS, true).certifications?.[0];
	assertEquals([kept?.expiresYear, kept?.expiresMonth], ["2024", 6]);
});

Deno.test("a qualification's months travel; an end month with no end year does not", () => {
	const stored = model();
	stored.education = [{
		id: "2c1d0e9f-8a7b-4c6d-9e5f-4a3b2c1d0e9f",
		school: "ENSAD",
		credential: "MA",
		field: "Design",
		startYear: "2018",
		endYear: "2021",
	}];
	const base = draftOf(stored);
	assertEquals(patchOf(base, draftOf(stored), SECTIONS, true), {});
	const dated = {
		...base,
		education: base.education.map((d) => ({ ...d, startMonth: 9, endMonth: 6 })),
	};
	const sent = patchOf(base, dated, SECTIONS, true).education?.[0];
	assertEquals([sent?.startMonth, sent?.endYear, sent?.endMonth], [9, "2021", 6]);
	const open = {
		...base,
		education: base.education.map((d) => ({ ...d, endYear: "", endMonth: 6 })),
	};
	const opened = patchOf(base, open, SECTIONS, true).education?.[0];
	assertEquals([opened?.endYear, opened?.endMonth], [null, null]);
});
// #endregion

Deno.test("an entity edits its name, never first/last", () => {
	const base = draftOf({ ...model(), ownerType: "team", name: "Crew" });
	const draft = { ...base, name: "Crew Two", firstName: "Ignored" };
	assertEquals(patchOf(base, draft, SECTIONS, false), { name: "Crew Two" });
});

Deno.test("a section this kind cannot edit is never sent", () => {
	const base = draftOf(model());
	const draft = { ...base, skills: ["New"] };
	assertEquals(patchOf(base, draft, { ...SECTIONS, skills: false }, true), {});
});

Deno.test("errors resolve by field, then by row", () => {
	const errors = errorsFromIssues([
		{ path: ["experience", 0, "startYear"], message: "Use a four-digit year." },
		{ path: ["certifications", 1], message: "Check the link." },
	]);
	assertEquals(errorFor(errors, "experience.0.startYear"), "Use a four-digit year.");
	assertEquals(errorFor(errors, "certifications.1.credentialUrl"), "Check the link.");
	assertEquals(errorFor(errors, "experience.1.role"), undefined);
});
