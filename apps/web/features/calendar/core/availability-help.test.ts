import { assert } from "@std/assert";
import { HELP_ARTICLES } from "@server/services/editorial/content/help.ts";
import { AVAILABILITY_HELP_HREF, RRULE_HELP_HREF } from "./availability-help.ts";
import { test } from "@projective/testing";

test("the availability help links name an article and a section that exist", () => {
	const [path, section] = RRULE_HELP_HREF.split("#");
	assert(path === AVAILABILITY_HELP_HREF);
	const [, help, category, slug] = path.split("/");
	assert(help === "help");
	const article = HELP_ARTICLES.find((a) => a.category === category && a.slug === slug);
	assert(article, `${path} is not a help article`);
	assert(article.sections.some((s) => s.id === section), `${path} has no #${section}`);
});
