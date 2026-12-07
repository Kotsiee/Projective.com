import { assertEquals } from "@std/assert";
import { CookieKeys, LocalKeys } from "./storage-keys.ts";
import {
	LANE_WIDTH_COOKIE,
	LANE_WIDTH_PREPAINT_SCRIPT,
	LANE_WIDTH_RANGE,
	laneWidthCookie,
	laneWidthRootStyle,
	parseLaneWidth,
	resolveLaneWidth,
} from "./lane-width-context.ts";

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

Deno.test("lane width cookie — the registered name and the splitter's range", () => {
	assertEquals(LANE_WIDTH_COOKIE, CookieKeys.LANE_WIDTH);
	assertEquals(LANE_WIDTH_COOKIE, "pj.lane_w");
	assertEquals(LANE_WIDTH_RANGE, { min: 56, max: 560 });
});

Deno.test("lane width cookie — whole pixels inside the range only", () => {
	assertEquals(parseLaneWidth("320"), 320);
	assertEquals(parseLaneWidth("56"), 56);
	assertEquals(parseLaneWidth("560"), 560);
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

Deno.test("lane width cookie — the builder rounds and sets Secure only on HTTPS", () => {
	assertEquals(
		laneWidthCookie(320.4, false),
		"pj.lane_w=320; path=/; max-age=31536000; samesite=lax",
	);
	assertEquals(
		laneWidthCookie(320, true),
		"pj.lane_w=320; path=/; max-age=31536000; samesite=lax; secure",
	);
});

Deno.test("lane width root style — present only for a known width", () => {
	assertEquals(laneWidthRootStyle(312), "--shell-lane-w:312px");
	assertEquals(laneWidthRootStyle(null), undefined);
	assertEquals(laneWidthRootStyle(undefined), undefined);
});

Deno.test("lane width restorer — reads the registered key and paints :root before first paint", () => {
	const run = runRestorer("", "344");
	assertEquals(run.keysRead, [LocalKeys.MIDDLE_LANE_WIDTH]);
	assertEquals(run.painted.get("--shell-lane-w"), "344px");
	// No cookie yet: re-written so the next response is server-painted, byte-for-byte the builder's.
	assertEquals(run.written, laneWidthCookie(344, false));
});

Deno.test("lane width restorer — rounds exactly as the hook restores, and leaves a matching cookie", () => {
	const run = runRestorer("pj.lane_w=313", "312.6");
	assertEquals(run.painted.get("--shell-lane-w"), "313px");
	assertEquals(run.written, null);
});

Deno.test("lane width restorer — a stale cookie is corrected, Secure on HTTPS", () => {
	const run = runRestorer("pj.a11y=x; pj.lane_w=280", "400", "https:");
	assertEquals(run.painted.get("--shell-lane-w"), "400px");
	assertEquals(run.written, laneWidthCookie(400, true));
});

Deno.test("lane width restorer — nothing stored, junk or out of range paints nothing", () => {
	for (const stored of [null, "", "abc", "12", "9000", "NaN"]) {
		const run = runRestorer("pj.lane_w=320", stored);
		assertEquals(run.painted.size, 0, String(stored));
		assertEquals(run.written, null, String(stored));
	}
});

Deno.test("lane width restorer — storage that throws is swallowed", () => {
	const run = runRestorer("", null, "http:", true);
	assertEquals(run.painted.size, 0);
	assertEquals(run.written, null);
});
