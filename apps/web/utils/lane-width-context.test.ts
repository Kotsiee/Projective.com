import { assertEquals } from "@std/assert";
import { CookieKeys, LocalKeys } from "./storage-keys.ts";
import {
	LANE_WIDTH_COOKIE,
	LANE_WIDTH_PREPAINT_SCRIPT,
	laneWidthCookie,
	laneWidthRootStyle,
	parseLaneWidth,
	resolveLaneWidth,
	STORED_LANE_WIDTH_RANGE,
} from "./lane-width-context.ts";
import { snapLaneWidth } from "@ui/navigation/core/lane-width.ts";
import { test } from "@projective/testing";

function request(cookie: string | null): Request {
	return new Request("https://app.example.test/", { headers: cookie ? { cookie } : {} });
}

interface RestorerRun {
	painted: Map<string, string>;
	keysRead: string[];
	written: string | null;
}

/** Run the inlined restorer against a fake document, exactly as `_app.tsx` ships it. */
function runRestorer(
	cookie: string,
	stored: string | null,
	protocol = "http:",
	storageThrows = false,
): RestorerRun {
	const run: RestorerRun = { painted: new Map(), keysRead: [], written: null };
	const document = {
		get cookie(): string {
			return cookie;
		},
		set cookie(value: string) {
			run.written = value;
		},
		documentElement: {
			style: { setProperty: (name: string, value: string) => run.painted.set(name, value) },
		},
	};
	const localStorage = {
		getItem: (key: string): string | null => {
			if (storageThrows) throw new Error("SecurityError");
			run.keysRead.push(key);
			return stored;
		},
	};
	const restorer = new Function("document", "localStorage", "location", LANE_WIDTH_PREPAINT_SCRIPT);
	restorer(document, localStorage, { protocol });
	return run;
}

test("lane width cookie — the registered name and the widths a device may have stored", () => {
	assertEquals(LANE_WIDTH_COOKIE, CookieKeys.LANE_WIDTH);
	assertEquals(LANE_WIDTH_COOKIE, "pj.lane_w");
	assertEquals(STORED_LANE_WIDTH_RANGE, { min: 56, max: 560 });
});

test("lane width cookie — whole pixels inside the range only, read as a width state", () => {
	assertEquals(parseLaneWidth("320"), 320);
	assertEquals(parseLaneWidth("56"), 56);
	// Widths stored before the lane had states: over the cap, and in the gaps between two states.
	assertEquals(parseLaneWidth("560"), 420);
	assertEquals(parseLaneWidth("120"), 180);
	assertEquals(parseLaneWidth("100"), 56);
	assertEquals(parseLaneWidth("245"), 239);
	for (
		const junk of [null, undefined, "", "55", "561", "320.5", "-1", "3e2", " 320", "abc", "99999"]
	) {
		assertEquals(parseLaneWidth(junk), null, String(junk));
	}
	assertEquals(resolveLaneWidth(request("pj.a11y=x; pj.lane_w=344; pj.currency=EUR")), 344);
	assertEquals(resolveLaneWidth(request(null)), null);
	assertEquals(resolveLaneWidth(request("xpj.lane_w=344")), null);
	assertEquals(resolveLaneWidth(request("pj.lane_w_other=344")), null);
	assertEquals(resolveLaneWidth(request("pj.lane_w=9000")), null);
});

test("lane width cookie — the builder rounds and sets Secure only on HTTPS", () => {
	assertEquals(
		laneWidthCookie(320.4, false),
		"pj.lane_w=320; path=/; max-age=31536000; samesite=lax",
	);
	assertEquals(
		laneWidthCookie(320, true),
		"pj.lane_w=320; path=/; max-age=31536000; samesite=lax; secure",
	);
});

test("lane width root style — present only for a known width", () => {
	assertEquals(laneWidthRootStyle(312), "--shell-lane-w:312px");
	assertEquals(laneWidthRootStyle(null), undefined);
	assertEquals(laneWidthRootStyle(undefined), undefined);
});

test("lane width restorer — reads the registered key and paints :root before first paint", () => {
	const run = runRestorer("", "344");
	assertEquals(run.keysRead, [LocalKeys.MIDDLE_LANE_WIDTH]);
	assertEquals(run.painted.get("--shell-lane-w"), "344px");
	// No cookie yet: re-written so the next response is server-painted, byte-for-byte the builder's.
	assertEquals(run.written, laneWidthCookie(344, false));
});

test("lane width restorer — rounds exactly as the hook restores, and leaves a matching cookie", () => {
	const run = runRestorer("pj.lane_w=343", "342.6");
	assertEquals(run.painted.get("--shell-lane-w"), "343px");
	assertEquals(run.written, null);
});

test("lane width restorer — paints the width the hook will revive at, for every width it accepts", () => {
	for (let stored = STORED_LANE_WIDTH_RANGE.min; stored <= STORED_LANE_WIDTH_RANGE.max; stored++) {
		const run = runRestorer("", String(stored));
		const width = snapLaneWidth(stored);
		assertEquals(run.painted.get("--shell-lane-w"), `${width}px`, String(stored));
		assertEquals(run.written, laneWidthCookie(width, false), String(stored));
	}
});

test("lane width restorer — a stale cookie is corrected, Secure on HTTPS", () => {
	const run = runRestorer("pj.a11y=x; pj.lane_w=280", "400", "https:");
	assertEquals(run.painted.get("--shell-lane-w"), "400px");
	assertEquals(run.written, laneWidthCookie(400, true));
});

test("lane width restorer — nothing stored, junk or out of range paints nothing", () => {
	for (const stored of [null, "", "abc", "12", "9000", "NaN"]) {
		const run = runRestorer("pj.lane_w=320", stored);
		assertEquals(run.painted.size, 0, String(stored));
		assertEquals(run.written, null, String(stored));
	}
});

test("lane width restorer — storage that throws is swallowed", () => {
	const run = runRestorer("", null, "http:", true);
	assertEquals(run.painted.size, 0);
	assertEquals(run.written, null);
});
