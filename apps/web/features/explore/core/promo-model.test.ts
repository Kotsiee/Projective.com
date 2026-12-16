import { assertEquals } from "@std/assert";
import {
	parseDismissed,
	promosAfter,
	promotedInRail,
	promoVisible,
	type PromoVisibilityInput,
	withDismissed,
} from "./promo-model.ts";
import type { CtaPromo, EditorialPromo, PromoSlot, SponsoredPromo } from "../types/explore-types.ts";
import { test } from "@projective/testing";

function sponsored(itemId: string, rail: SponsoredPromo["rail"]): SponsoredPromo {
	return {
		variant: "sponsored",
		id: `sp-${itemId}`,
		rail,
		itemId,
		title: itemId,
		body: "",
		media: "",
		owner: { handle: "@a", name: "A", avatar: "", kind: "freelancer" },
		href: `/view/${itemId}`,
		cta: "View",
		tier: "match",
		reason: "Matches your search",
		token: "v1.x.y",
	};
}

function cta(id: string, after: CtaPromo["after"]): CtaPromo {
	return {
		variant: "cta",
		format: "photo",
		id,
		after,
		eyebrow: "",
		title: id,
		body: "",
		points: [],
		action: { label: "Go", href: "/join" },
		audience: "everyone",
		dismissible: true,
	};
}

const editorial: EditorialPromo = {
	variant: "editorial",
	id: "ed-help",
	after: "products",
	lead: "New here?",
	tail: "Start with these",
	href: "/help",
	hrefLabel: "All help articles",
	articles: [],
};

function gate(over: Partial<PromoVisibilityInput> = {}): PromoVisibilityInput {
	return {
		id: "cta-freelancer",
		audience: "everyone",
		dismissible: true,
		dismissed: [],
		viewerFreelancer: false,
		viewerRestricted: false,
		mode: "auto",
		...over,
	};
}

test("a promoted slot heads only its own rail", () => {
	const promos: PromoSlot[] = [
		sponsored("s2", "services"),
		sponsored("p1", "products"),
		cta("c", "services"),
	];
	assertEquals(promotedInRail(promos, "services").map((p) => p.itemId), ["s2"]);
	assertEquals(promotedInRail(promos, "products").map((p) => p.itemId), ["p1"]);
	assertEquals(promotedInRail([cta("c", "services")], "services"), []);
});

test("promosAfter returns only the non-sponsored slots anchored to a section, in order", () => {
	const promos: PromoSlot[] = [
		sponsored("s1", "services"),
		cta("cta-a", "articles"),
		editorial,
		cta("cta-b", "articles"),
	];
	assertEquals(promosAfter(promos, "articles").map((p) => p.id), ["cta-a", "cta-b"]);
	assertEquals(promosAfter(promos, "products").map((p) => p.id), ["ed-help"]);
	assertEquals(promosAfter(promos, "services"), []);
});

test("a freelancer never sees a non-freelancer slot, whatever the dismissal mode", () => {
	const input = gate({ audience: "non_freelancers", viewerFreelancer: true });
	assertEquals(promoVisible(input), false);
	assertEquals(promoVisible({ ...input, mode: "visible" }), false);
	assertEquals(promoVisible({ ...input, viewerFreelancer: false }), true);
});

test("a restricted (13–17) viewer never sees a non-freelancer slot — they cannot become one", () => {
	const input = gate({ audience: "non_freelancers", viewerRestricted: true });
	assertEquals(promoVisible(input), false);
	assertEquals(promoVisible({ ...input, mode: "visible" }), false);
	assertEquals(promoVisible({ ...input, audience: "everyone" }), true);
});

test("a stored dismissal hides a dismissible slot only in auto mode", () => {
	const input = gate({ dismissed: ["cta-freelancer"] });
	assertEquals(promoVisible(input), false);
	assertEquals(promoVisible({ ...input, mode: "visible" }), true);
	assertEquals(promoVisible({ ...input, dismissed: ["cta-team"] }), true);
});

test("dismissed mode hides every dismissible slot and nothing else", () => {
	assertEquals(promoVisible(gate({ mode: "dismissed" })), false);
	assertEquals(promoVisible(gate({ mode: "dismissed", dismissible: false })), true);
});

test("the stored list decodes defensively and adds an id once", () => {
	assertEquals(parseDismissed(null), []);
	assertEquals(parseDismissed("not json"), []);
	assertEquals(parseDismissed('{"a":1}'), []);
	assertEquals(parseDismissed('["cta-team", 3]'), ["cta-team"]);
	assertEquals(withDismissed(["cta-team"], "cta-team"), ["cta-team"]);
	assertEquals(withDismissed(["cta-team"], "cta-freelancer"), ["cta-team", "cta-freelancer"]);
});
