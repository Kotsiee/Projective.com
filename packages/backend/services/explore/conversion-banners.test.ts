import { assert, assertEquals } from "@std/assert";
import { type CtaAction, type CtaPromo, PromoSlotSchema } from "@projective/types/explore";
import { CTA_BUSINESS, CTA_FORK, CTA_FREELANCER } from "./conversion-banners.ts";
import { test } from "@projective/testing";

/** Explore Home's three conversion banners (Decision #669). */

const BANNERS: CtaPromo[] = [CTA_BUSINESS, CTA_FREELANCER, CTA_FORK];

/** Every action a banner carries, in reading order. */
function actionsOf(banner: CtaPromo): CtaAction[] {
	switch (banner.format) {
		case "proof":
			return banner.secondary ? [banner.action, banner.secondary] : [banner.action];
		case "photo":
			return [banner.action];
		case "split":
			return banner.tracks.map((t) => t.action);
	}
}

/** Every sentence a banner prints. */
function copyOf(banner: CtaPromo): string[] {
	const actions = actionsOf(banner).map((a) => a.label);
	switch (banner.format) {
		case "proof":
			return [
				banner.eyebrow,
				banner.title,
				...banner.points,
				...actions,
				banner.proof.caption,
				...banner.proof.stages.flatMap((s) => [s.label, s.name, s.note ?? ""]),
			];
		case "photo":
			return [banner.eyebrow, banner.title, banner.body, ...banner.points, ...actions];
		case "split":
			return [
				banner.title,
				...banner.tracks.flatMap((t) => [t.eyebrow, t.title, t.body]),
				...actions,
			];
	}
}

test("each banner parses as a Home promo slot, through the nested format union", () => {
	for (const banner of BANNERS) {
		const parsed = PromoSlotSchema.safeParse(banner);
		assert(parsed.success, `${banner.id}: ${parsed.success ? "" : parsed.error.message}`);
	}
});

test("a split banner without exactly two tracks is refused", () => {
	if (CTA_FORK.format !== "split") throw new Error("CTA_FORK is the split banner");
	const one = { ...CTA_FORK, tracks: CTA_FORK.tracks.slice(0, 1) };
	assertEquals(PromoSlotSchema.safeParse(one).success, false);
});

test("the three banners follow services, freelancers and articles, one format each", () => {
	assertEquals(BANNERS.map((b) => [b.id, b.format, b.after]), [
		["cta-business", "proof", "services"],
		["cta-freelancer", "photo", "freelancers"],
		["cta-fork", "split", "articles"],
	]);
	assertEquals(new Set(BANNERS.map((b) => b.id)).size, BANNERS.length);
});

test("only the freelancer banner is withheld from sellers; every banner is dismissible", () => {
	assertEquals(BANNERS.map((b) => b.audience), ["everyone", "non_freelancers", "everyone"]);
	assert(BANNERS.every((b) => b.dismissible));
});

test("every link is a same-site path, and /join carries an intent the page honours", () => {
	for (const banner of BANNERS) {
		for (const action of actionsOf(banner)) {
			for (const href of [action.href, action.memberHref].filter((h): h is string => !!h)) {
				assert(href.startsWith("/") && !href.startsWith("//"), `${banner.id}: ${href}`);
				const url = new URL(href, "https://projective.test");
				assert(
					url.pathname !== "/join" ||
						["client", "freelancer"].includes(url.searchParams.get("intent") ?? ""),
					`${banner.id}: ${href}`,
				);
				const back = url.searchParams.get("redirectTo");
				assert(
					back === null || (back.startsWith("/") && !back.startsWith("//")),
					`${banner.id}: ${href}`,
				);
			}
			// A signed-in reader never lands on the sign-up page.
			assert(
				!(action.memberHref ?? action.href).startsWith("/join"),
				`${banner.id}: ${action.label}`,
			);
		}
	}
});

test("no banner quotes the product commission (services pay the flat 5%, finance-model §1.1)", () => {
	for (const banner of BANNERS) {
		for (const line of copyOf(banner)) {
			assert(!/\b(6\.5|7\.5|7|8|20)\s?%/.test(line), `${banner.id}: "${line}"`);
			assert(!/commission|taper/i.test(line), `${banner.id}: "${line}"`);
		}
	}
});
