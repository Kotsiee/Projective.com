import { assert, assertEquals, assertFalse } from "@std/assert";
import { renderToString } from "preact-render-to-string";
import { ToastBody } from "./ToastBody.tsx";
import {
	SCREEN_SHARE_EMAIL_STAND_IN,
	SCREEN_SHARE_MASK,
	setScreenShareActive,
} from "../../utils/core/screen-share.ts";
import { test } from "@projective/testing";

/**
 * Every toast's text is drawn by `ToastBody`, so masking there covers every caller of `useToast`
 * (Decision #297 flag (f)): a pre-formatted amount or a contact detail in `summary` or `detail` is
 * masked while screen sharing mode is on and shown as written when it is off.
 */

const SUMMARY = "US$1,200.00 released";
const DETAIL = "A receipt went to pat@example.com.";

function render(active: boolean, summary = SUMMARY, detail = DETAIL): string {
	setScreenShareActive(active);
	try {
		return renderToString(<ToastBody summary={summary} detail={detail} />);
	} finally {
		setScreenShareActive(false);
	}
}

test("ToastBody — off, the summary and detail read as written", () => {
	assertEquals(
		render(false),
		'<span class="ui-toast__body">' +
			'<span class="ui-toast__summary">US$1,200.00 released</span>' +
			'<span class="ui-toast__detail">A receipt went to pat@example.com.</span>' +
			"</span>",
	);
});

test("ToastBody — on, the amount and the email address are masked", () => {
	const html = render(true);
	assertFalse(html.includes("1,200.00"));
	assertFalse(html.includes("pat@example.com"));
	assertEquals(
		html,
		'<span class="ui-toast__body">' +
			`<span class="ui-toast__summary">US$${SCREEN_SHARE_MASK} released</span>` +
			`<span class="ui-toast__detail">A receipt went to ${SCREEN_SHARE_EMAIL_STAND_IN}.</span>` +
			"</span>",
	);
});

test("ToastBody — on, a phone number in either line is replaced", () => {
	const html = render(true, "Call +44 20 7946 0958", "Or +1 (555) 010-0199");
	assertFalse(html.includes("7946"));
	assertFalse(html.includes("010-0199"));
});

test("ToastBody — on, text with no figure or contact reads the same", () => {
	const summary = "Some details stay hidden";
	const detail =
		"They were hidden before this page loaded, so they show again the next time you open it.";
	assertEquals(render(true, summary, detail), render(false, summary, detail));
});

test("ToastBody — a missing line renders no element", () => {
	setScreenShareActive(true);
	try {
		const html = renderToString(<ToastBody summary="Saved" />);
		assert(html.includes("ui-toast__summary"));
		assertFalse(html.includes("ui-toast__detail"));
	} finally {
		setScreenShareActive(false);
	}
});

test("ToastBody — an action is a link under the text, masked like the rest", () => {
	const action = { label: "Open US$1,200.00 invoice", href: "/wallet/invoices" };
	const drawn = (active: boolean): string => {
		setScreenShareActive(active);
		try {
			return renderToString(<ToastBody summary="Saved" action={action} />);
		} finally {
			setScreenShareActive(false);
		}
	};
	assert(
		drawn(false).endsWith(
			'<a class="ui-toast__action ui-hit" href="/wallet/invoices">Open US$1,200.00 invoice</a></span>',
		),
	);
	assertFalse(drawn(true).includes("1,200.00"));
	assert(drawn(true).includes('href="/wallet/invoices"'));
});
