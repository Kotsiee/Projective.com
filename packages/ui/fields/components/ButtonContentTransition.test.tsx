import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToString } from "preact-render-to-string";
import { test } from "@projective/testing";
import { Button } from "./Button.tsx";
import { ButtonContentTransition } from "./ButtonContentTransition.tsx";

test("the first render is at rest: no swap flag, no phase, no leaving copy", () => {
	const html = renderToString(<ButtonContentTransition>Save</ButtonContentTransition>);
	assertEquals(html, '<span class="ui-swap"><span class="ui-swap__layer">Save</span></span>');
});

test("reserved labels hold width without adding text to the button", () => {
	const html = renderToString(<Button label="Copy" reserveLabels={["Copy", "Copied"]} />);
	assertStringIncludes(html, 'data-text="Copied" aria-hidden="true"');
	assertEquals(html.replace(/<[^>]*>/g, ""), "Copy");
});

test("a Button that arrives loading keeps its label readable beside the spinner", () => {
	const html = renderToString(<Button label="Saving…" loading />);
	assertStringIncludes(html, "ui-button__spinner");
	assert(!html.includes("ui-button__label--veiled"));
	assertStringIncludes(html, 'aria-busy="true"');
});
