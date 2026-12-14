import { assertEquals } from "@std/assert";
import {
	type ListingFrame,
	listingNav,
	listingPageLabel,
	listingPageOf,
	listingSwapOwns,
} from "./listing-nav.ts";
import { test } from "@projective/testing";

const SLUG = "svc-23456789ab";
const OTHER = "svc-98765432ab";
const ORIGIN = "http://127.0.0.1:14725";

const at = (path: string) => new URL(path, ORIGIN);

const personal: ListingFrame = { slug: SLUG, panel: "inspector" };
const team: ListingFrame = { slug: SLUG, team: "studio-nova", panel: "inspector" };

// #region Addresses
test("listingPageOf reads the workspace and its sub-pages, personal and team", () => {
	assertEquals(listingPageOf(`/catalogue/${SLUG}`), { slug: SLUG, page: "workspace" });
	assertEquals(listingPageOf(`/catalogue/${SLUG}/`), { slug: SLUG, page: "workspace" });
	assertEquals(listingPageOf(`/catalogue/${SLUG}/plan`), { slug: SLUG, page: "plan" });
	assertEquals(listingPageOf(`/catalogue/${SLUG}/questions`), { slug: SLUG, page: "questions" });
	assertEquals(listingPageOf(`/teams/studio-nova/catalogue/${SLUG}/questions`), {
		slug: SLUG,
		team: "studio-nova",
		page: "questions",
	});
	assertEquals(listingPageOf(`/teams/studio-nova/catalogue/${SLUG}`), {
		slug: SLUG,
		team: "studio-nova",
		page: "workspace",
	});
});

test("listingPageOf is null off the editor: console, simulation, a non-slug, elsewhere", () => {
	assertEquals(listingPageOf("/catalogue"), null);
	assertEquals(listingPageOf(`/catalogue/${SLUG}/simulate`), null);
	assertEquals(listingPageOf("/catalogue/new"), null);
	assertEquals(listingPageOf(`/catalogue/${SLUG}/plan/extra`), null);
	assertEquals(listingPageOf("/teams/studio-nova/catalogue"), null);
	assertEquals(listingPageOf(`/view/${SLUG}`), null);
	assertEquals(listingPageOf("/settings"), null);
});
// #endregion

// #region Ownership
test("listingSwapOwns: the same listing's Edit pages in the same catalogue", () => {
	assertEquals(listingSwapOwns(at(`/catalogue/${SLUG}/questions`), personal), true);
	assertEquals(listingSwapOwns(at(`/catalogue/${SLUG}/plan`), personal), true);
	assertEquals(listingSwapOwns(at(`/catalogue/${SLUG}`), personal), true);
	assertEquals(listingSwapOwns(at(`/catalogue/${SLUG}?section=questions`), personal), true);
	assertEquals(
		listingSwapOwns(at(`/teams/studio-nova/catalogue/${SLUG}/plan`), team),
		true,
	);
	assertEquals(
		listingSwapOwns(at(`/teams/studio-nova/catalogue/${SLUG}?section=offer`), team),
		true,
	);
});

test("listingSwapOwns: another listing, another catalogue or the simulation is a full load", () => {
	assertEquals(listingSwapOwns(at(`/catalogue/${OTHER}/questions`), personal), false);
	assertEquals(listingSwapOwns(at(`/teams/studio-nova/catalogue/${SLUG}`), personal), false);
	assertEquals(listingSwapOwns(at(`/catalogue/${SLUG}`), team), false);
	assertEquals(listingSwapOwns(at(`/teams/other-team/catalogue/${SLUG}`), team), false);
	assertEquals(listingSwapOwns(at(`/catalogue/${SLUG}/simulate`), personal), false);
	assertEquals(listingSwapOwns(at("/catalogue"), personal), false);
	assertEquals(listingSwapOwns(at(`/view/${SLUG}`), personal), false);
});

test("listingSwapOwns: a tab or a buyer that resolves another panel is a full load", () => {
	assertEquals(listingSwapOwns(at(`/catalogue/${SLUG}?tab=preview`), personal), false);
	assertEquals(listingSwapOwns(at(`/catalogue/${SLUG}?tab=analytics`), personal), false);
	assertEquals(listingSwapOwns(at(`/catalogue/${SLUG}?tab=clients&client=@ada`), personal), false);
	assertEquals(listingSwapOwns(at(`/catalogue/${SLUG}/questions?client=@ada`), personal), false);
});

test("listingSwapOwns: a frame without the live card owns nothing", () => {
	const preview: ListingFrame = { slug: SLUG, panel: null };
	assertEquals(listingSwapOwns(at(`/catalogue/${SLUG}/questions`), preview), false);
	assertEquals(listingSwapOwns(at(`/catalogue/${SLUG}`), preview), false);
	const buyer: ListingFrame = { slug: SLUG, panel: "client" };
	assertEquals(listingSwapOwns(at(`/catalogue/${SLUG}/plan`), buyer), false);
});
// #endregion

// #region Channel
test("listingPageLabel names each page", () => {
	assertEquals(listingPageLabel("workspace"), "Listing");
	assertEquals(listingPageLabel("plan"), "Session plan");
	assertEquals(listingPageLabel("questions"), "Buyer questions");
});

test("listingNav: the editor's two window events", () => {
	assertEquals(listingNav.arrivalEvent, "pj:catalogue-listing-nav");
	assertEquals(listingNav.startEvent, "pj:catalogue-listing-nav-start");
});
// #endregion
