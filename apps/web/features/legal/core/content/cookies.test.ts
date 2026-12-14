/**
 * The Cookie Policy's inventory, pinned by class (Decision #336, ruling I4). Every cookie Projective
 * sets is strictly necessary or remembers a choice the person made; none is non-essential, so nobody
 * under 16 meets one. A new cookie fails here until it is given a class, and a non-essential class
 * cannot be added without first checking the age band (the note beside the inventory in `cookies.ts`).
 */
import { assert, assertEquals } from "@std/assert";
import { JOIN_AGE_LOCK_COOKIE } from "@projective/types/auth";
import {
	PENDING_VERIFICATION_COOKIE,
	SB_ACCESS_COOKIE,
	SB_REFRESH_COOKIE,
	SESSION_TRANSIENT_COOKIE,
} from "@web/utils/auth-cookies.ts";
import { A11Y_COOKIE } from "@web/utils/a11y-context.ts";
import { CURRENCY_COOKIE, LOCALE_COOKIE, REGION_COOKIE } from "@web/utils/preference-cookies.ts";
import { SCREEN_SHARE_COOKIE } from "@web/utils/screen-share-context.ts";
import { CookieKeys } from "@web/utils/storage-keys.ts";
import { CONTACT_RECEIPT_COOKIE } from "@features/contact/core/contact-form.ts";
import { COOKIES_VERSIONS } from "./cookies.ts";
import { test } from "@projective/testing";

/** The two classes a cookie may have. There is no third: see the note in `cookies.ts`. */
type CookieClass = "essential" | "preference";

/** Every cookie the app sets, by the constant that names it, and its class. */
const CLASSES: Readonly<Record<string, CookieClass>> = {
	[SB_ACCESS_COOKIE]: "essential",
	[SB_REFRESH_COOKIE]: "essential",
	[SESSION_TRANSIENT_COOKIE]: "essential",
	[PENDING_VERIFICATION_COOKIE]: "essential",
	"sb-…-code-verifier": "essential",
	[JOIN_AGE_LOCK_COOKIE]: "essential",
	[CONTACT_RECEIPT_COOKIE]: "essential",
	[A11Y_COOKIE]: "preference",
	[CURRENCY_COOKIE]: "preference",
	[LOCALE_COOKIE]: "preference",
	[REGION_COOKIE]: "preference",
	[SCREEN_SHARE_COOKIE]: "preference",
	[CookieKeys.LANE_WIDTH]: "preference",
	[CookieKeys.CATALOGUE_LANE]: "preference",
};

/** The policy section that lists each class. */
const SECTION_OF: Record<CookieClass, string> = {
	essential: "essential",
	preference: "preferences",
};

/** The cookie names a section lists, from its definition lists. */
function listed(sectionId: string): string[] {
	const doc = COOKIES_VERSIONS[0];
	const section = doc.sections.find((s) => s.id === sectionId);
	assert(section, `the policy has no "${sectionId}" section`);
	return section.body.flatMap((node) =>
		node.type === "dl" ? node.items.map((item) => String(item.term)) : []
	);
}

test("cookies: every cookie in the policy has a class, and every class is essential or preference", () => {
	for (const cls of Object.keys(SECTION_OF) as CookieClass[]) {
		const expected = Object.entries(CLASSES).filter(([, c]) => c === cls).map(([name]) => name);
		assertEquals(listed(SECTION_OF[cls]).sort(), expected.sort(), `${cls} cookies`);
	}
	assertEquals(new Set(Object.values(CLASSES)), new Set<CookieClass>(["essential", "preference"]));
});

test("cookies: no other section lists a cookie, so a third (non-essential) class cannot slip in", () => {
	const doc = COOKIES_VERSIONS[0];
	const lists = doc.sections.filter((s) => s.body.some((node) => node.type === "dl"));
	assertEquals(lists.map((s) => s.id).sort(), Object.values(SECTION_OF).sort());
});
