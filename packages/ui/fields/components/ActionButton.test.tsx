import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToString } from "preact-render-to-string";
import { test } from "@projective/testing";
import { ActionButton, FilePickButton } from "./ActionButton.tsx";

const classOf = (html: string) => /<button[^>]*class="([^"]*)"/.exec(html)?.[1];

test("every action button wears the same classes, whatever it does", () => {
	const add = classOf(renderToString(<ActionButton label="Add role" icon="plus" />));
	const upload = classOf(renderToString(<FilePickButton label="Upload" onFiles={() => {}} />));
	assertEquals(add, upload);
	assertStringIncludes(add ?? "", "ui-button--neutral ui-button--outlined");
	assertStringIncludes(add ?? "", "ui-button--rounded");
	assertStringIncludes(add ?? "", "ui-button--action");
});

test("FilePickButton is a real button in front of a hidden input", () => {
	const html = renderToString(
		<FilePickButton label="Upload" accept=".pdf" multiple disabled onFiles={() => {}} />,
	);
	assert(/<button[^>]*disabled/.test(html));
	assert(/<input[^>]*type="file"[^>]*hidden[^>]*accept=".pdf"[^>]*multiple/.test(html));
});
