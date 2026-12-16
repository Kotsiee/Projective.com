/// <reference lib="dom" />
import { assert, assertEquals, assertFalse } from "@std/assert";
import {
	CHECKOUT_PAYMENT_SIM_COOKIE,
	FX_CHECKOUT_OVERRIDE_COOKIE,
	parseCheckoutPaymentSim,
	parseFxCheckoutOverride,
	parseWalletProcessorSim,
	parseWalletVerificationSim,
	WALLET_PROCESSOR_SIM_COOKIE,
	WALLET_VERIFICATION_SIM_COOKIE,
	walletDevSimFrom,
} from "@projective/types/finance";
import type * as DevContextModule from "./dev-context.ts";
import type * as DevSeamModule from "@web/utils/dev-seam.ts";
import { sourceModule, test } from "@projective/testing";
import { readFile } from "node:fs/promises";

// #region Seam-free import
// `dev-context.ts` reaches `@web/utils/dev.ts` twice (through `dev-seam.ts` and `logger.ts`), whose
// `import.meta.env.DEV` is undefined in a unit test. Same technique as
// `projects/core/board-access.test.ts`: load the sources as source modules (`sourceModule`) with
// `dev.ts` swapped for a literal and the logger for a silent stub, so the REAL write side and the
// REAL read side meet over the same `<html data-dev-*>` contract they share in the browser.
const DEV_SEAM = "@web/utils/dev-seam.ts";
const LOGGER = "@web/utils/logger.ts";
const LOGGER_STUB = "export const logger = { debug() {}, info() {}, warn() {}, error() {} };\n";

/** Rewrite every import specifier of `source` (read from `file`) through `swap`, else resolve it. */
async function rewrite(file: URL, swap: (spec: string) => string | null): Promise<string> {
	let source = await readFile(file, "utf8");
	const specs = new Set([...source.matchAll(/\bfrom\s+"([^"]+)"/g)].map((m) => m[1]));
	for (const spec of specs) {
		const target = swap(spec) ??
			(spec.startsWith(".") ? new URL(spec, file).href : import.meta.resolve(spec));
		source = source.replaceAll(`"${spec}"`, `"${target}"`);
	}
	return await sourceModule(source, "ts");
}

/** `dev-seam.ts` with `IS_DEV` fixed to `isDev` — `false` is what a production build compiles to. */
async function seamUrl(isDev: boolean): Promise<string> {
	const flag = await sourceModule(`export const IS_DEV = ${isDev};\n`, "js");
	return rewrite(
		new URL(import.meta.resolve(DEV_SEAM)),
		(spec) => spec === "./dev.ts" ? flag : null,
	);
}

const devSeamUrl = await seamUrl(true);
const loggerStubUrl = await sourceModule(LOGGER_STUB, "js");
const seam: typeof DevSeamModule = await import(devSeamUrl);
const prodSeam: typeof DevSeamModule = await import(await seamUrl(false));
const ctx: typeof DevContextModule = await import(
	await rewrite(new URL("./dev-context.ts", import.meta.url), (spec) => {
		if (spec === DEV_SEAM) return devSeamUrl;
		if (spec === LOGGER) return loggerStubUrl;
		return null;
	})
);
// #endregion

// #region Fake document
const ATTR = "data-dev-wallet-aurora";

/** `dataset` key → attribute name, the HTML spec's camelCase-to-kebab mapping. */
function dataAttr(key: string): string {
	return `data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

/** The slice of `<html>` the seam touches, keyed by real attribute names so the contract is checked. */
function fakeRoot() {
	const attributes = new Map<string, string>();
	const dataset = new Proxy({} as Record<string, string | undefined>, {
		get: (_, key) => typeof key === "string" ? attributes.get(dataAttr(key)) : undefined,
		set: (_, key, value) => {
			attributes.set(dataAttr(String(key)), String(value));
			return true;
		},
		deleteProperty: (_, key) => {
			attributes.delete(dataAttr(String(key)));
			return true;
		},
	});
	return {
		attributes,
		dataset,
		dir: "",
		removeAttribute: (name: string) => attributes.delete(name),
	};
}

/** Run `fn` against a fresh fake `document`, then reset the store and remove the fake. */
async function withDocument(fn: (root: ReturnType<typeof fakeRoot>) => void | Promise<void>) {
	const root = fakeRoot();
	Object.defineProperty(globalThis, "document", {
		value: { documentElement: root, cookie: "" },
		configurable: true,
		writable: true,
	});
	try {
		await fn(root);
	} finally {
		ctx.resetDevContext();
		delete (globalThis as { document?: unknown }).document;
	}
}
// #endregion

// #region Defaults and options
test("walletAurora — the inert default is auto", () => {
	assertEquals(ctx.DEV_DEFAULTS.walletAurora, "auto");
	assertEquals(ctx.devOverrides.value.walletAurora, "auto");
});
// #endregion

// #region reflect()
test("reflect — writes data-dev-wallet-aurora only while it overrides, and deletes it", async () => {
	await withDocument((root) => {
		ctx.patchDevContext({ enabled: true, walletAurora: "animated" });
		assertEquals(root.attributes.get(ATTR), "animated");
		assertEquals(seam.readDevSeam()?.walletAurora, "animated");

		ctx.patchDevContext({ walletAurora: "static" });
		assertEquals(root.attributes.get(ATTR), "static");
		assertEquals(seam.readDevSeam()?.walletAurora, "static");

		// `auto` is the ABSENT attribute, never the stamped word.
		ctx.patchDevContext({ walletAurora: "auto" });
		assertFalse(root.attributes.has(ATTR));
		assertEquals(seam.readDevSeam()?.walletAurora, "auto");
	});
});

test("reflect — switching simulation off deletes the attribute; switching it on restores it", async () => {
	await withDocument((root) => {
		ctx.patchDevContext({ enabled: true, walletAurora: "animated" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(ATTR));
		assertEquals(seam.readDevSeam(), null);

		ctx.setDevEnabled(true);
		assertEquals(root.attributes.get(ATTR), "animated");
	});
});

test("reflect — a reset deletes the attribute and returns the store to auto", async () => {
	await withDocument((root) => {
		ctx.patchDevContext({ enabled: true, walletAurora: "static" });
		ctx.resetDevContext();
		assertFalse(root.attributes.has(ATTR));
		assertEquals(ctx.devOverrides.value.walletAurora, "auto");
	});
});

test("reflect — subscribers receive the decoded value on every change", async () => {
	await withDocument(() => {
		const seen: Array<string | undefined> = [];
		const stop = seam.subscribeDevSeam((state) => seen.push(state?.walletAurora));
		try {
			ctx.patchDevContext({ enabled: true, walletAurora: "animated" });
			ctx.patchDevContext({ walletAurora: "auto" });
			ctx.setDevEnabled(false);
		} finally {
			stop();
		}
		assertEquals(seen, ["animated", "auto", undefined]);
	});
});

test("hydrate — a blob saved before the axis existed reads as auto", async () => {
	await withDocument((root) => {
		globalThis.sessionStorage.setItem(
			"pj.session.dev.contextOverrides",
			JSON.stringify({ enabled: true, accountType: "freelancer" }),
		);
		ctx.hydrateDevContext();
		assertEquals(ctx.devOverrides.value.walletAurora, "auto");
		assertFalse(root.attributes.has(ATTR));
		assertEquals(root.attributes.get("data-dev-persona"), "freelancer");
	});
});
// #endregion

// #region Read side
test("readDevSeam — an unknown attribute value reads as auto", async () => {
	await withDocument((root) => {
		root.dataset.devPersona = "client";
		root.dataset.devWalletAurora = "webgl";
		assertEquals(seam.readDevSeam()?.walletAurora, "auto");
	});
});

test("readDevSeam — a production build never reads the axis or subscribes", async () => {
	await withDocument((root) => {
		root.dataset.devPersona = "client";
		root.dataset.devWalletAurora = "animated";
		assert(root.attributes.has(ATTR));
		assertEquals(prodSeam.readDevSeam(), null);

		let calls = 0;
		const stop = prodSeam.subscribeDevSeam(() => calls++);
		globalThis.dispatchEvent(new CustomEvent(prodSeam.DEV_SEAM_EVENT));
		stop();
		assertEquals(calls, 0);
	});
});
// #endregion

// #region checkoutPayment (Pay's answer, server-side through a cookie, audits/finance.md CO29)
const PAYMENT_ATTR = "data-dev-checkout-payment";

/** Run `fn` against a fake `document` whose cookie writes are recorded in order. */
async function withCookieJar(
	fn: (root: ReturnType<typeof fakeRoot>, writes: string[]) => void | Promise<void>,
) {
	const root = fakeRoot();
	const writes: string[] = [];
	Object.defineProperty(globalThis, "document", {
		value: {
			documentElement: root,
			get cookie() {
				return "";
			},
			set cookie(value: string) {
				writes.push(value);
			},
		},
		configurable: true,
		writable: true,
	});
	try {
		await fn(root, writes);
	} finally {
		ctx.resetDevContext();
		delete (globalThis as { document?: unknown }).document;
	}
}

/** The last write of the checkout-payment cookie. */
function lastPaymentCookie(writes: readonly string[]): string | undefined {
	return writes.filter((w) => w.startsWith(`${CHECKOUT_PAYMENT_SIM_COOKIE}=`)).at(-1);
}

test("checkoutPayment — the inert default is ok; every other option is a simulation the route reads", () => {
	assertEquals(ctx.DEV_DEFAULTS.checkoutPayment, "ok");
	assertEquals(ctx.DEV_CHECKOUT_PAYMENTS.map((o) => o.value), [
		"ok",
		"declined",
		"authenticate",
		"timeout",
		"unapplied",
		"price_changed",
		"promo_exhausted",
		"promo_already_used",
	]);
	for (const { value } of ctx.DEV_CHECKOUT_PAYMENTS) {
		assertEquals(parseCheckoutPaymentSim(value), value === "ok" ? null : value);
	}
});

test("checkoutPayment — reflect writes the attribute and the cookie while it simulates, and deletes both", async () => {
	await withCookieJar((root, writes) => {
		ctx.patchDevContext({ enabled: true, checkoutPayment: "declined" });
		assertEquals(root.attributes.get(PAYMENT_ATTR), "declined");
		assertEquals(seam.readDevSeam()?.checkoutPayment, "declined");
		assertEquals(
			lastPaymentCookie(writes),
			`${CHECKOUT_PAYMENT_SIM_COOKIE}=declined; path=/; samesite=lax`,
		);

		ctx.patchDevContext({ checkoutPayment: "promo_exhausted" });
		assertEquals(
			lastPaymentCookie(writes),
			`${CHECKOUT_PAYMENT_SIM_COOKIE}=promo_exhausted; path=/; samesite=lax`,
		);

		// `ok` is the ABSENT attribute and no cookie, never the stamped word.
		ctx.patchDevContext({ checkoutPayment: "ok" });
		assertFalse(root.attributes.has(PAYMENT_ATTR));
		assertEquals(seam.readDevSeam()?.checkoutPayment, "ok");
		assertEquals(
			lastPaymentCookie(writes),
			`${CHECKOUT_PAYMENT_SIM_COOKIE}=; path=/; max-age=0; samesite=lax`,
		);
	});
});

test("checkoutPayment — switching simulation off deletes the attribute and removes the cookie", async () => {
	await withCookieJar((root, writes) => {
		ctx.patchDevContext({ enabled: true, checkoutPayment: "timeout" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(PAYMENT_ATTR));
		assertEquals(
			lastPaymentCookie(writes),
			`${CHECKOUT_PAYMENT_SIM_COOKIE}=; path=/; max-age=0; samesite=lax`,
		);
	});
});

test("checkoutPayment — an unknown attribute or cookie value reads as no simulation", async () => {
	await withDocument((root) => {
		root.dataset.devPersona = "client";
		root.dataset.devCheckoutPayment = "refund";
		assertEquals(seam.readDevSeam()?.checkoutPayment, "ok");
	});
	assertEquals(parseCheckoutPaymentSim("refund"), null);
	assertEquals(parseCheckoutPaymentSim(undefined), null);
	assertEquals(parseCheckoutPaymentSim(" timeout "), "timeout");
});
// #endregion

// #region fxCheckout (paying in one's own currency, server-side through a cookie, Decision #436)
const FX_ATTR = "data-dev-fx-checkout";

/** The last write of the FX checkout cookie. */
function lastFxCookie(writes: readonly string[]): string | undefined {
	return writes.filter((w) => w.startsWith(`${FX_CHECKOUT_OVERRIDE_COOKIE}=`)).at(-1);
}

test("fxCheckout — the inert default is auto; on and off are overrides the server reads", () => {
	assertEquals(ctx.DEV_DEFAULTS.fxCheckout, "auto");
	assertEquals(ctx.DEV_FX_CHECKOUTS.map((o) => o.value), ["auto", "on", "off"]);
	for (const { value } of ctx.DEV_FX_CHECKOUTS) {
		assertEquals(parseFxCheckoutOverride(value), value === "auto" ? null : value);
	}
});

test("fxCheckout — reflect writes the attribute and the cookie while it overrides, and deletes both", async () => {
	await withCookieJar((root, writes) => {
		ctx.patchDevContext({ enabled: true, fxCheckout: "on" });
		assertEquals(root.attributes.get(FX_ATTR), "on");
		assertEquals(seam.readDevSeam()?.fxCheckout, "on");
		assertEquals(lastFxCookie(writes), `${FX_CHECKOUT_OVERRIDE_COOKIE}=on; path=/; samesite=lax`);

		ctx.patchDevContext({ fxCheckout: "off" });
		assertEquals(lastFxCookie(writes), `${FX_CHECKOUT_OVERRIDE_COOKIE}=off; path=/; samesite=lax`);

		ctx.patchDevContext({ fxCheckout: "auto" });
		assertFalse(root.attributes.has(FX_ATTR));
		assertEquals(seam.readDevSeam()?.fxCheckout, "auto");
		assertEquals(
			lastFxCookie(writes),
			`${FX_CHECKOUT_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`,
		);
	});
});

test("fxCheckout — switching simulation off deletes the attribute and removes the cookie", async () => {
	await withCookieJar((root, writes) => {
		ctx.patchDevContext({ enabled: true, fxCheckout: "on" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(FX_ATTR));
		assertEquals(
			lastFxCookie(writes),
			`${FX_CHECKOUT_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`,
		);
	});
});

test("fxCheckout — an unknown attribute or cookie value reads as no override", async () => {
	await withDocument((root) => {
		root.dataset.devPersona = "client";
		root.dataset.devFxCheckout = "maybe";
		assertEquals(seam.readDevSeam()?.fxCheckout, "auto");
	});
	assertEquals(parseFxCheckoutOverride("maybe"), null);
	assertEquals(parseFxCheckoutOverride(undefined), null);
	assertEquals(parseFxCheckoutOverride(" off "), "off");
});
// #endregion

// #region fileAccess (the inspector's Access tab, Decision #402)
const FILE_ACCESS_ATTR = "data-dev-file-access";

test("fileAccess — reflect writes the standing while it simulates, and deletes it on auto and off", async () => {
	await withDocument((root) => {
		assertEquals(ctx.DEV_DEFAULTS.fileAccess, "auto");
		ctx.patchDevContext({ enabled: true, fileAccess: "editor" });
		assertEquals(root.attributes.get(FILE_ACCESS_ATTR), "editor");
		assertEquals(seam.readDevSeam()?.fileAccess, "editor");

		ctx.patchDevContext({ fileAccess: "auto" });
		assertFalse(root.attributes.has(FILE_ACCESS_ATTR));
		assertEquals(seam.readDevSeam()?.fileAccess, "auto");

		ctx.patchDevContext({ fileAccess: "signed-out" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(FILE_ACCESS_ATTR));
	});
});

test("fileAccess — an unknown attribute value reads as auto", async () => {
	await withDocument((root) => {
		root.dataset.devPersona = "client";
		root.dataset.devFileAccess = "admin";
		assertEquals(seam.readDevSeam()?.fileAccess, "auto");
	});
});
// #endregion

// #region fairExitFloor + fairExitWindow (PM-WP4a, Decision #594)
const FAIR_EXIT_FLOOR_ATTR = "data-dev-fair-exit-floor";
const FAIR_EXIT_WINDOW_ATTR = "data-dev-fair-exit-window";

test("fairExitFloor / fairExitWindow — reflect writes each while it simulates, and deletes it on auto and off", async () => {
	await withDocument((root) => {
		assertEquals(ctx.DEV_DEFAULTS.fairExitFloor, "auto");
		assertEquals(ctx.DEV_DEFAULTS.fairExitWindow, "auto");
		assertEquals(ctx.DEV_FAIR_EXIT_FLOORS.map((o) => o.value), ["auto", "0", "50", "100"]);
		assertEquals(ctx.DEV_FAIR_EXIT_WINDOWS.map((o) => o.value), [
			"auto",
			"none",
			"open",
			"contested",
			"settled",
		]);

		ctx.patchDevContext({ enabled: true, fairExitFloor: "50", fairExitWindow: "contested" });
		assertEquals(root.attributes.get(FAIR_EXIT_FLOOR_ATTR), "50");
		assertEquals(root.attributes.get(FAIR_EXIT_WINDOW_ATTR), "contested");
		assertEquals(seam.readDevSeam()?.fairExitFloor, "50");
		assertEquals(seam.readDevSeam()?.fairExitWindow, "contested");

		ctx.patchDevContext({ fairExitFloor: "auto", fairExitWindow: "auto" });
		assertFalse(root.attributes.has(FAIR_EXIT_FLOOR_ATTR));
		assertFalse(root.attributes.has(FAIR_EXIT_WINDOW_ATTR));
		assertEquals(seam.readDevSeam()?.fairExitFloor, "auto");

		ctx.patchDevContext({ fairExitFloor: "100", fairExitWindow: "none" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(FAIR_EXIT_FLOOR_ATTR));
		assertFalse(root.attributes.has(FAIR_EXIT_WINDOW_ATTR));
	});
});

test("fairExitFloor / fairExitWindow — an unknown attribute value reads as auto", async () => {
	await withDocument((root) => {
		root.dataset.devPersona = "client";
		root.dataset.devFairExitFloor = "75";
		root.dataset.devFairExitWindow = "closed";
		assertEquals(seam.readDevSeam()?.fairExitFloor, "auto");
		assertEquals(seam.readDevSeam()?.fairExitWindow, "auto");
	});
});
// #endregion

// #region dueDateProposal (PM-WP6)
const DUE_DATE_PROPOSAL_ATTR = "data-dev-due-date-proposal";

test("dueDateProposal — reflect writes it while it simulates, and deletes it on auto and off", async () => {
	await withDocument((root) => {
		assertEquals(ctx.DEV_DEFAULTS.dueDateProposal, "auto");
		assertEquals(ctx.DEV_DUE_DATE_PROPOSALS.map((o) => o.value), [
			"auto",
			"none",
			"proposed_by_viewer",
			"proposed_to_viewer",
		]);

		ctx.patchDevContext({ enabled: true, dueDateProposal: "proposed_to_viewer" });
		assertEquals(root.attributes.get(DUE_DATE_PROPOSAL_ATTR), "proposed_to_viewer");
		assertEquals(seam.readDevSeam()?.dueDateProposal, "proposed_to_viewer");

		ctx.patchDevContext({ dueDateProposal: "auto" });
		assertFalse(root.attributes.has(DUE_DATE_PROPOSAL_ATTR));
		assertEquals(seam.readDevSeam()?.dueDateProposal, "auto");

		ctx.patchDevContext({ dueDateProposal: "none" });
		assertEquals(seam.readDevSeam()?.dueDateProposal, "none");
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(DUE_DATE_PROPOSAL_ATTR));
	});
});

test("dueDateProposal — an unknown attribute value reads as auto", async () => {
	await withDocument((root) => {
		root.dataset.devPersona = "client";
		root.dataset.devDueDateProposal = "maybe";
		assertEquals(seam.readDevSeam()?.dueDateProposal, "auto");
	});
});
// #endregion

// #region stageStart (PM-D7b, Decision #608)
const STAGE_START_ATTR = "data-dev-stage-start";

test("stageStart — reflect writes it while it simulates, and deletes it on auto and off", async () => {
	await withDocument((root) => {
		assertEquals(ctx.DEV_DEFAULTS.stageStart, "auto");
		assertEquals(ctx.DEV_STAGE_STARTS.map((o) => o.value), [
			"auto",
			"open",
			"waiting",
			"opening_scheduled",
		]);

		ctx.patchDevContext({ enabled: true, stageStart: "waiting" });
		assertEquals(root.attributes.get(STAGE_START_ATTR), "waiting");
		assertEquals(seam.readDevSeam()?.stageStart, "waiting");

		ctx.patchDevContext({ stageStart: "auto" });
		assertFalse(root.attributes.has(STAGE_START_ATTR));
		assertEquals(seam.readDevSeam()?.stageStart, "auto");

		ctx.patchDevContext({ stageStart: "opening_scheduled" });
		assertEquals(seam.readDevSeam()?.stageStart, "opening_scheduled");
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(STAGE_START_ATTR));
	});
});

test("stageStart — an unknown attribute value reads as auto", async () => {
	await withDocument((root) => {
		root.dataset.devPersona = "client";
		root.dataset.devStageStart = "closed";
		assertEquals(seam.readDevSeam()?.stageStart, "auto");
	});
});
// #endregion

// #region claimPause (overdue work pauses claiming on its stage, Decision #769)
const CLAIM_PAUSE_ATTR = "data-dev-claim-pause";

test("claimPause — reflect writes it while it simulates, and deletes it on auto and off", async () => {
	await withDocument((root) => {
		assertEquals(ctx.DEV_DEFAULTS.claimPause, "auto");
		assertEquals(ctx.DEV_CLAIM_PAUSES.map((o) => o.value), ["auto", "off", "on"]);

		ctx.patchDevContext({ enabled: true, claimPause: "on" });
		assertEquals(root.attributes.get(CLAIM_PAUSE_ATTR), "on");
		assertEquals(seam.readDevSeam()?.claimPause, "on");

		ctx.patchDevContext({ claimPause: "auto" });
		assertFalse(root.attributes.has(CLAIM_PAUSE_ATTR));
		assertEquals(seam.readDevSeam()?.claimPause, "auto");

		ctx.patchDevContext({ claimPause: "off" });
		assertEquals(seam.readDevSeam()?.claimPause, "off");
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(CLAIM_PAUSE_ATTR));
	});
});

test("claimPause — an unknown attribute value reads as auto", async () => {
	await withDocument((root) => {
		root.dataset.devPersona = "freelancer";
		root.dataset.devClaimPause = "paused";
		assertEquals(seam.readDevSeam()?.claimPause, "auto");
	});
});
// #endregion

// #region termsAcceptance (the re-accept gate, server-side through a cookie, Decision #446)
const TERMS_ATTR = "data-dev-terms";

test("termsAcceptance — auto is inert; due and current reach the server through pj.dev.terms", async () => {
	assertEquals(ctx.DEV_DEFAULTS.termsAcceptance, "auto");
	assertEquals(ctx.DEV_TERMS_ACCEPTANCES.map((o) => o.value), ["auto", "due", "current"]);
	const last = (writes: readonly string[]) => writes.filter((w) => w.startsWith("pj.dev.terms=")).at(-1);
	await withCookieJar((root, writes) => {
		ctx.patchDevContext({ enabled: true, termsAcceptance: "due" });
		assertEquals(root.attributes.get(TERMS_ATTR), "due");
		assertEquals(seam.readDevSeam()?.termsAcceptance, "due");
		assertEquals(last(writes), "pj.dev.terms=due; path=/; samesite=lax");

		ctx.patchDevContext({ termsAcceptance: "auto" });
		assertFalse(root.attributes.has(TERMS_ATTR));
		assertEquals(last(writes), "pj.dev.terms=; path=/; max-age=0; samesite=lax");

		ctx.patchDevContext({ termsAcceptance: "current" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(TERMS_ATTR));
		assertEquals(last(writes), "pj.dev.terms=; path=/; max-age=0; samesite=lax");
	});
});
// #endregion

// #region captcha (the auth forms' bot check, server-side through a cookie, Decision #447)
const CAPTCHA_ATTR = "data-dev-captcha";

test("captcha — auto is inert; pass, fail and interactive reach the server through pj.dev.captcha", async () => {
	assertEquals(ctx.DEV_DEFAULTS.captcha, "auto");
	assertEquals(ctx.DEV_CAPTCHAS.map((o) => o.value), ["auto", "pass", "fail", "interactive"]);
	const last = (writes: readonly string[]) => writes.filter((w) => w.startsWith("pj.dev.captcha=")).at(-1);
	await withCookieJar((root, writes) => {
		ctx.patchDevContext({ enabled: true, captcha: "fail" });
		assertEquals(root.attributes.get(CAPTCHA_ATTR), "fail");
		assertEquals(seam.readDevSeam()?.captcha, "fail");
		assertEquals(last(writes), "pj.dev.captcha=fail; path=/; samesite=lax");

		ctx.patchDevContext({ captcha: "auto" });
		assertFalse(root.attributes.has(CAPTCHA_ATTR));
		assertEquals(last(writes), "pj.dev.captcha=; path=/; max-age=0; samesite=lax");

		ctx.patchDevContext({ captcha: "interactive" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(CAPTCHA_ATTR));
		assertEquals(last(writes), "pj.dev.captcha=; path=/; max-age=0; samesite=lax");
	});
});
// #endregion

// #region malware (the upload scan's verdict, server-side through a cookie, T&S SN1)
const MALWARE_ATTR = "data-dev-malware";

test("malware — auto is inert; clean, infected, macros, encrypted and unavailable reach the server through pj.dev.malware", async () => {
	assertEquals(ctx.DEV_DEFAULTS.malware, "auto");
	assertEquals(ctx.DEV_MALWARE.map((o) => o.value), [
		"auto",
		"clean",
		"infected",
		"macros",
		"encrypted",
		"unavailable",
	]);
	const last = (writes: readonly string[]) =>
		writes.filter((w) => w.startsWith("pj.dev.malware=")).at(-1);
	await withCookieJar((root, writes) => {
		ctx.patchDevContext({ enabled: true, malware: "infected" });
		assertEquals(root.attributes.get(MALWARE_ATTR), "infected");
		assertEquals(seam.readDevSeam()?.malware, "infected");
		assertEquals(last(writes), "pj.dev.malware=infected; path=/; samesite=lax");

		// #662: a locked file is clean with its flag; the server reads the same cookie value.
		ctx.patchDevContext({ malware: "encrypted" });
		assertEquals(root.attributes.get(MALWARE_ATTR), "encrypted");
		assertEquals(seam.readDevSeam()?.malware, "encrypted");
		assertEquals(last(writes), "pj.dev.malware=encrypted; path=/; samesite=lax");

		ctx.patchDevContext({ malware: "auto" });
		assertFalse(root.attributes.has(MALWARE_ATTR));
		assertEquals(last(writes), "pj.dev.malware=; path=/; max-age=0; samesite=lax");

		ctx.patchDevContext({ malware: "unavailable" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(MALWARE_ATTR));
		assertEquals(last(writes), "pj.dev.malware=; path=/; max-age=0; samesite=lax");
	});
});
// #endregion

// #region moderation (the publication gate's verdict, server-side through a cookie, T&S SN3)
const MODERATION_ATTR = "data-dev-moderation";

test("moderation — auto is inert; clean, flagged, suggestive and unavailable reach the server through pj.dev.moderation", async () => {
	assertEquals(ctx.DEV_DEFAULTS.moderation, "auto");
	assertEquals(ctx.DEV_MODERATION.map((o) => o.value), [
		"auto",
		"clean",
		"flagged",
		"suggestive",
		"unavailable",
	]);
	const last = (writes: readonly string[]) =>
		writes.filter((w) => w.startsWith("pj.dev.moderation=")).at(-1);
	await withCookieJar((root, writes) => {
		ctx.patchDevContext({ enabled: true, moderation: "flagged" });
		assertEquals(root.attributes.get(MODERATION_ATTR), "flagged");
		assertEquals(seam.readDevSeam()?.moderation, "flagged");
		assertEquals(last(writes), "pj.dev.moderation=flagged; path=/; samesite=lax");

		ctx.patchDevContext({ moderation: "suggestive" });
		assertEquals(root.attributes.get(MODERATION_ATTR), "suggestive");
		assertEquals(seam.readDevSeam()?.moderation, "suggestive");
		assertEquals(last(writes), "pj.dev.moderation=suggestive; path=/; samesite=lax");

		ctx.patchDevContext({ moderation: "auto" });
		assertFalse(root.attributes.has(MODERATION_ATTR));
		assertEquals(last(writes), "pj.dev.moderation=; path=/; max-age=0; samesite=lax");

		ctx.patchDevContext({ moderation: "unavailable" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(MODERATION_ATTR));
		assertEquals(last(writes), "pj.dev.moderation=; path=/; max-age=0; samesite=lax");
	});
});
// #endregion

// #region reportsDesk (the reviewer desk's preview, server-side through a cookie, T&S R3)
const REPORTS_DESK_ATTR = "data-dev-reports-desk";

test("reportsDesk — auto is inert; samples and empty reach the server through pj.dev.reports", async () => {
	assertEquals(ctx.DEV_DEFAULTS.reportsDesk, "auto");
	assertEquals(ctx.DEV_REPORTS_DESKS.map((o) => o.value), ["auto", "samples", "empty"]);
	const last = (writes: readonly string[]) =>
		writes.filter((w) => w.startsWith("pj.dev.reports=")).at(-1);
	await withCookieJar((root, writes) => {
		ctx.patchDevContext({ enabled: true, reportsDesk: "samples" });
		assertEquals(root.attributes.get(REPORTS_DESK_ATTR), "samples");
		assertEquals(seam.readDevSeam()?.reportsDesk, "samples");
		assertEquals(last(writes), "pj.dev.reports=samples; path=/; samesite=lax");

		ctx.patchDevContext({ reportsDesk: "auto" });
		assertFalse(root.attributes.has(REPORTS_DESK_ATTR));
		assertEquals(last(writes), "pj.dev.reports=; path=/; max-age=0; samesite=lax");

		ctx.patchDevContext({ reportsDesk: "empty" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(REPORTS_DESK_ATTR));
		assertEquals(last(writes), "pj.dev.reports=; path=/; max-age=0; samesite=lax");
	});
});
// #endregion

// #region noticeForm (the copyright notice form's preview, server-side through a cookie, SC8)
const NOTICE_FORM_ATTR = "data-dev-notice-form";

test("noticeForm — auto is inert; open reaches the server through pj.dev.notice", async () => {
	assertEquals(ctx.DEV_DEFAULTS.noticeForm, "auto");
	assertEquals(ctx.DEV_NOTICE_FORMS.map((o) => o.value), ["auto", "open"]);
	const last = (writes: readonly string[]) =>
		writes.filter((w) => w.startsWith("pj.dev.notice=")).at(-1);
	await withCookieJar((root, writes) => {
		ctx.patchDevContext({ enabled: true, noticeForm: "open" });
		assertEquals(root.attributes.get(NOTICE_FORM_ATTR), "open");
		assertEquals(seam.readDevSeam()?.noticeForm, "open");
		assertEquals(last(writes), "pj.dev.notice=open; path=/; samesite=lax");

		ctx.patchDevContext({ noticeForm: "auto" });
		assertFalse(root.attributes.has(NOTICE_FORM_ATTR));
		assertEquals(last(writes), "pj.dev.notice=; path=/; max-age=0; samesite=lax");

		ctx.patchDevContext({ noticeForm: "open" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(NOTICE_FORM_ATTR));
		assertEquals(last(writes), "pj.dev.notice=; path=/; max-age=0; samesite=lax");
	});
});
// #endregion

// #region sso (the Enterprise SSO entry, server-side through a cookie, Decision #336 S7 (b))
const SSO_ATTR = "data-dev-sso";

test("sso — auto is inert; on and off reach the server through pj.dev.sso", async () => {
	assertEquals(ctx.DEV_DEFAULTS.sso, "auto");
	assertEquals(ctx.DEV_SSO.map((o) => o.value), ["auto", "on", "off"]);
	const last = (writes: readonly string[]) =>
		writes.filter((w) => w.startsWith("pj.dev.sso=")).at(-1);
	await withCookieJar((root, writes) => {
		ctx.patchDevContext({ enabled: true, sso: "on" });
		assertEquals(root.attributes.get(SSO_ATTR), "on");
		assertEquals(seam.readDevSeam()?.sso, "on");
		assertEquals(last(writes), "pj.dev.sso=on; path=/; samesite=lax");

		ctx.patchDevContext({ sso: "auto" });
		assertFalse(root.attributes.has(SSO_ATTR));
		assertEquals(last(writes), "pj.dev.sso=; path=/; max-age=0; samesite=lax");

		ctx.patchDevContext({ sso: "off" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(SSO_ATTR));
		assertEquals(last(writes), "pj.dev.sso=; path=/; max-age=0; samesite=lax");
	});
});
// #endregion

// #region pricingViewer (/pricing's held plan and opening plane, server-side through a cookie, SBP S6)
const PRICING_VIEWER_ATTR = "data-dev-pricing-viewer";

test("pricingViewer — auto is inert; every other position reaches /pricing through pj.dev.pricing", async () => {
	assertEquals(ctx.DEV_DEFAULTS.pricingViewer, "auto");
	assertEquals(ctx.DEV_PRICING_VIEWERS.map((o) => o.value), [
		"auto",
		"guest",
		"individual_free",
		"individual_pro",
		"team_free",
		"team_pro",
		"agency",
	]);
	const last = (writes: readonly string[]) =>
		writes.filter((w) => w.startsWith("pj.dev.pricing=")).at(-1);
	await withCookieJar((root, writes) => {
		ctx.patchDevContext({ enabled: true, pricingViewer: "agency" });
		assertEquals(root.attributes.get(PRICING_VIEWER_ATTR), "agency");
		assertEquals(seam.readDevSeam()?.pricingViewer, "agency");
		assertEquals(last(writes), "pj.dev.pricing=agency; path=/; samesite=lax");

		ctx.patchDevContext({ pricingViewer: "auto" });
		assertFalse(root.attributes.has(PRICING_VIEWER_ATTR));
		assertEquals(last(writes), "pj.dev.pricing=; path=/; max-age=0; samesite=lax");

		ctx.patchDevContext({ pricingViewer: "guest" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(PRICING_VIEWER_ATTR));
		assertEquals(last(writes), "pj.dev.pricing=; path=/; max-age=0; samesite=lax");
	});
});
// #endregion

// #region planCheckout (/pricing's return notice, server-side through its own cookie, SBP S4)
const PLAN_CHECKOUT_ATTR = "data-dev-plan-checkout";

test("planCheckout — auto is inert; a forced notice reaches /pricing through pj.dev.plan-checkout", async () => {
	assertEquals(ctx.DEV_DEFAULTS.planCheckout, "auto");
	assertEquals(ctx.DEV_PLAN_CHECKOUTS.map((o) => o.value), [
		"auto",
		"success",
		"cancelled",
		"payment_failed",
	]);
	const last = (writes: readonly string[]) =>
		writes.filter((w) => w.startsWith("pj.dev.plan-checkout=")).at(-1);
	await withCookieJar((root, writes) => {
		ctx.patchDevContext({ enabled: true, planCheckout: "payment_failed" });
		assertEquals(root.attributes.get(PLAN_CHECKOUT_ATTR), "payment_failed");
		assertEquals(seam.readDevSeam()?.planCheckout, "payment_failed");
		assertEquals(last(writes), "pj.dev.plan-checkout=payment_failed; path=/; samesite=lax");

		ctx.patchDevContext({ planCheckout: "auto" });
		assertFalse(root.attributes.has(PLAN_CHECKOUT_ATTR));
		assertEquals(last(writes), "pj.dev.plan-checkout=; path=/; max-age=0; samesite=lax");

		ctx.patchDevContext({ planCheckout: "success" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(PLAN_CHECKOUT_ATTR));
		assertEquals(last(writes), "pj.dev.plan-checkout=; path=/; max-age=0; samesite=lax");
	});
});
// #endregion

// #region aal (a stub session's two-step assurance, server-side through a cookie, Decision #612)
const AAL_ATTR = "data-dev-aal";

test("aal — auto is inert; aal1 and aal2 reach the server through pj.dev.aal", async () => {
	assertEquals(ctx.DEV_DEFAULTS.aal, "auto");
	assertEquals(ctx.DEV_AAL.map((o) => o.value), ["auto", "aal1", "aal2"]);
	const last = (writes: readonly string[]) =>
		writes.filter((w) => w.startsWith("pj.dev.aal=")).at(-1);
	await withCookieJar((root, writes) => {
		ctx.patchDevContext({ enabled: true, aal: "aal2" });
		assertEquals(root.attributes.get(AAL_ATTR), "aal2");
		assertEquals(seam.readDevSeam()?.aal, "aal2");
		assertEquals(last(writes), "pj.dev.aal=aal2; path=/; samesite=lax");

		ctx.patchDevContext({ aal: "auto" });
		assertFalse(root.attributes.has(AAL_ATTR));
		assertEquals(last(writes), "pj.dev.aal=; path=/; max-age=0; samesite=lax");

		ctx.patchDevContext({ aal: "aal1" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(AAL_ATTR));
		assertEquals(last(writes), "pj.dev.aal=; path=/; max-age=0; samesite=lax");
	});
});
// #endregion

// #region notificationDelivery (Settings → Notifications' channel liveness, server-side through a cookie)
const DELIVERY_ATTR = "data-dev-notification-delivery";
const DELIVERY_COOKIE = "pj.dev.notification-delivery";

test("notificationDelivery — auto is inert; live and off reach the server through pj.dev.notification-delivery", async () => {
	assertEquals(ctx.DEV_DEFAULTS.notificationDelivery, "auto");
	assertEquals(ctx.DEV_NOTIFICATION_DELIVERIES.map((o) => o.value), ["auto", "live", "off"]);
	const last = (writes: readonly string[]) =>
		writes.filter((w) => w.startsWith(`${DELIVERY_COOKIE}=`)).at(-1);
	await withCookieJar((root, writes) => {
		ctx.patchDevContext({ enabled: true, notificationDelivery: "live" });
		assertEquals(root.attributes.get(DELIVERY_ATTR), "live");
		assertEquals(seam.readDevSeam()?.notificationDelivery, "live");
		assertEquals(last(writes), `${DELIVERY_COOKIE}=live; path=/; samesite=lax`);

		ctx.patchDevContext({ notificationDelivery: "auto" });
		assertFalse(root.attributes.has(DELIVERY_ATTR));
		assertEquals(seam.readDevSeam()?.notificationDelivery, "auto");
		assertEquals(last(writes), `${DELIVERY_COOKIE}=; path=/; max-age=0; samesite=lax`);

		ctx.patchDevContext({ notificationDelivery: "off" });
		assertEquals(last(writes), `${DELIVERY_COOKIE}=off; path=/; samesite=lax`);
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(DELIVERY_ATTR));
		assertEquals(last(writes), `${DELIVERY_COOKIE}=; path=/; max-age=0; samesite=lax`);
	});
});
// #endregion

// #region reliabilityHistory (PM-WP5b, Decision #609)
const RELIABILITY_HISTORY_ATTR = "data-dev-reliability-history";

test("reliabilityHistory — reflect writes the position while it simulates, and deletes it on auto and off", async () => {
	await withDocument((root) => {
		assertEquals(ctx.DEV_DEFAULTS.reliabilityHistory, "auto");
		assertEquals(ctx.DEV_RELIABILITY_HISTORIES.map((o) => o.value), [
			"auto",
			"baseline",
			"measured",
		]);
		ctx.patchDevContext({ enabled: true, reliabilityHistory: "baseline" });
		assertEquals(root.attributes.get(RELIABILITY_HISTORY_ATTR), "baseline");
		assertEquals(seam.readDevSeam()?.reliabilityHistory, "baseline");

		ctx.patchDevContext({ reliabilityHistory: "auto" });
		assertFalse(root.attributes.has(RELIABILITY_HISTORY_ATTR));
		assertEquals(seam.readDevSeam()?.reliabilityHistory, "auto");

		ctx.patchDevContext({ reliabilityHistory: "measured" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(RELIABILITY_HISTORY_ATTR));
	});
});

test("reliabilityHistory — an unknown attribute value reads as auto", async () => {
	await withDocument((root) => {
		root.dataset.devPersona = "client";
		root.dataset.devReliabilityHistory = "elite";
		assertEquals(seam.readDevSeam()?.reliabilityHistory, "auto");
	});
});
// #endregion

// #region bankPayout (FBP SV8, Decision #337 ruling M9: the wallet's failed-bank-payout notice)
const BANK_PAYOUT_ATTR = "data-dev-bank-payout";

test("bankPayout — reflect writes the outcome while it simulates, and deletes it on auto, reset and off", async () => {
	await withDocument((root) => {
		assertEquals(ctx.DEV_DEFAULTS.bankPayout, "auto");
		assertEquals(ctx.DEV_BANK_PAYOUTS.map((o) => o.value), ["auto", "failed", "repaid"]);
		ctx.patchDevContext({ enabled: true, bankPayout: "failed" });
		assertEquals(root.attributes.get(BANK_PAYOUT_ATTR), "failed");
		assertEquals(seam.readDevSeam()?.bankPayout, "failed");

		ctx.patchDevContext({ bankPayout: "repaid" });
		assertEquals(root.attributes.get(BANK_PAYOUT_ATTR), "repaid");

		ctx.patchDevContext({ bankPayout: "auto" });
		assertFalse(root.attributes.has(BANK_PAYOUT_ATTR));
		assertEquals(seam.readDevSeam()?.bankPayout, "auto");

		ctx.patchDevContext({ bankPayout: "failed" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(BANK_PAYOUT_ATTR));

		ctx.setDevEnabled(true);
		assertEquals(root.attributes.get(BANK_PAYOUT_ATTR), "failed");
		ctx.resetDevContext();
		assertFalse(root.attributes.has(BANK_PAYOUT_ATTR));
	});
});

test("bankPayout — an unknown attribute value reads as auto", async () => {
	await withDocument((root) => {
		root.dataset.devPersona = "client";
		root.dataset.devBankPayout = "bounced";
		assertEquals(seam.readDevSeam()?.bankPayout, "auto");
	});
});
// #endregion

// #region walletVerification + walletProcessor (FBP UI3, FCA R13: the wallet's locks, server-side)
const VERIFICATION_ATTR = "data-dev-wallet-verification";
const PROCESSOR_ATTR = "data-dev-wallet-processor";

/** The last write of a cookie. */
function lastCookie(writes: readonly string[], name: string): string | undefined {
	return writes.filter((w) => w.startsWith(`${name}=`)).at(-1);
}

test("walletVerification + walletProcessor — every option is one the wallet read parses, auto the default", () => {
	assertEquals(ctx.DEV_DEFAULTS.walletVerification, "auto");
	assertEquals(ctx.DEV_DEFAULTS.walletProcessor, "auto");
	assertEquals(ctx.DEV_WALLET_VERIFICATIONS.map((o) => o.value), [
		"auto",
		"unverified",
		"pending",
		"verified_not_ready",
		"ready",
	]);
	assertEquals(ctx.DEV_WALLET_PROCESSORS.map((o) => o.value), ["auto", "up", "down"]);
	for (const { value } of ctx.DEV_WALLET_VERIFICATIONS) {
		assertEquals(parseWalletVerificationSim(value), value);
	}
	for (const { value } of ctx.DEV_WALLET_PROCESSORS) {
		assertEquals(parseWalletProcessorSim(value), value);
	}
	assertEquals(walletDevSimFrom(undefined, undefined), undefined, "both auto: no simulation");
	assertEquals(walletDevSimFrom("bogus", "down"), { verification: "auto", processor: "down" });
});

test("walletVerification + walletProcessor — reflect writes the attributes and cookies while they simulate, and deletes both", async () => {
	await withCookieJar((root, writes) => {
		ctx.patchDevContext({ enabled: true, walletVerification: "pending", walletProcessor: "down" });
		assertEquals(root.attributes.get(VERIFICATION_ATTR), "pending");
		assertEquals(root.attributes.get(PROCESSOR_ATTR), "down");
		assertEquals(seam.readDevSeam()?.walletVerification, "pending");
		assertEquals(seam.readDevSeam()?.walletProcessor, "down");
		assertEquals(
			lastCookie(writes, WALLET_VERIFICATION_SIM_COOKIE),
			`${WALLET_VERIFICATION_SIM_COOKIE}=pending; path=/; samesite=lax`,
		);
		assertEquals(
			lastCookie(writes, WALLET_PROCESSOR_SIM_COOKIE),
			`${WALLET_PROCESSOR_SIM_COOKIE}=down; path=/; samesite=lax`,
		);

		ctx.patchDevContext({ walletVerification: "auto", walletProcessor: "auto" });
		assertFalse(root.attributes.has(VERIFICATION_ATTR));
		assertFalse(root.attributes.has(PROCESSOR_ATTR));
		assertEquals(seam.readDevSeam()?.walletVerification, "auto");
		assertEquals(
			lastCookie(writes, WALLET_VERIFICATION_SIM_COOKIE),
			`${WALLET_VERIFICATION_SIM_COOKIE}=; path=/; max-age=0; samesite=lax`,
		);
		assertEquals(
			lastCookie(writes, WALLET_PROCESSOR_SIM_COOKIE),
			`${WALLET_PROCESSOR_SIM_COOKIE}=; path=/; max-age=0; samesite=lax`,
		);

		ctx.patchDevContext({ walletVerification: "ready", walletProcessor: "up" });
		ctx.setDevEnabled(false);
		assertFalse(root.attributes.has(VERIFICATION_ATTR), "switching simulation off deletes it");
		assertFalse(root.attributes.has(PROCESSOR_ATTR));
		assertEquals(
			lastCookie(writes, WALLET_VERIFICATION_SIM_COOKIE),
			`${WALLET_VERIFICATION_SIM_COOKIE}=; path=/; max-age=0; samesite=lax`,
		);

		ctx.setDevEnabled(true);
		assertEquals(root.attributes.get(VERIFICATION_ATTR), "ready");
		ctx.resetDevContext();
		assertFalse(root.attributes.has(VERIFICATION_ATTR), "reset deletes it");
		assertFalse(root.attributes.has(PROCESSOR_ATTR));
	});
});

test("walletVerification + walletProcessor — an unknown attribute value reads as auto", async () => {
	await withDocument((root) => {
		root.dataset.devPersona = "client";
		root.dataset.devWalletVerification = "kyc";
		root.dataset.devWalletProcessor = "sideways";
		assertEquals(seam.readDevSeam()?.walletVerification, "auto");
		assertEquals(seam.readDevSeam()?.walletProcessor, "auto");
	});
});
// #endregion
