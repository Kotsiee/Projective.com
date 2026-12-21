import { assert, assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { HELP_ARTICLES } from "@server/services/editorial/content/help.ts";
import { ServiceType } from "@projective/types/catalogue";
import { ProjectTypeChoice } from "@projective/types/projects";
import {
	type DeliveryModelChoice,
	LISTING_DELIVERY_MODELS,
	LISTING_MODEL_HELP,
	PROJECT_DELIVERY_MODELS,
	PROJECT_MODEL_HELP,
} from "./delivery-models.ts";

/** A card's line has to stay one short line, so it is held to a length here. */
const COMMITMENT_MAX = 40;

test("the cards offer every model the schemas have, once each", () => {
	assertEquals(PROJECT_DELIVERY_MODELS.map((m) => m.value), [...ProjectTypeChoice.options]);
	assertEquals(
		LISTING_DELIVERY_MODELS.map((m) => m.value).sort(),
		[...ServiceType.options].sort(),
	);
});

test("every model says what it commits the reader to, in one short line", () => {
	for (const model of [...PROJECT_DELIVERY_MODELS, ...LISTING_DELIVERY_MODELS]) {
		assert(model.commitment.length > 0, `${model.label} has no line`);
		assert(
			model.commitment.length <= COMMITMENT_MAX,
			`${model.label}: "${model.commitment}" is longer than ${COMMITMENT_MAX} characters`,
		);
	}
});

test("the models of one project or one listing never share a glyph", () => {
	for (const models of [PROJECT_DELIVERY_MODELS, LISTING_DELIVERY_MODELS]) {
		assertEquals(new Set(models.map((m) => m.icon)).size, models.length);
	}
});

/** The section a "?" link opens, found among the authored articles. */
function linkedSection(href: string) {
	const [path, id] = href.split("#");
	const [, help, category, slug] = path.split("/");
	assertEquals(help, "help");
	const article = HELP_ARTICLES.find((a) => a.category === category && a.slug === slug);
	assert(article, `${path} is not a help article`);
	const section = article.sections.find((s) => s.id === id);
	assert(section, `${path} has no #${id}`);
	return section;
}

test("each help link opens a section whose table compares every model its field offers", () => {
	const links: [string, readonly DeliveryModelChoice[]][] = [
		[PROJECT_MODEL_HELP.href, PROJECT_DELIVERY_MODELS],
		[LISTING_MODEL_HELP.href, LISTING_DELIVERY_MODELS],
	];
	for (const [href, models] of links) {
		const table = linkedSection(href).body.find((node) => node.type === "table");
		assert(table?.type === "table", `${href} has no table`);
		assertEquals(table.rows.map((row) => row[0]), models.map((m) => m.label), href);
	}
});
