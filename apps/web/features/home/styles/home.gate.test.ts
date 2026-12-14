/**
 * home.gate.test — the `/home` interface's merge gates (Decision #633), held as a test over its
 * stylesheet and its markup source.
 *
 * The stylesheet takes the common gates every policed surface shares (`css-gate.testing.ts`: tokens
 * only, no glass, no px, both reduced-motion channels, …) plus Home's own: no four-sided border on
 * anything (Home's only contours are the primitives' controls), and a single hairline as the only
 * line. The markup source is held to the component laws a render test cannot see from one fixture:
 * no pill around metadata (§B.11), no raw SVG or symbol glyph (§B.7), money only through `MoneyView`
 * (§B.14), no fill placed by hand (§B.8.2 — the band's `LaneCreateButton` and the setup drawer's
 * `setupCtaTone` are the only fills), the omit-tier secrets wrapped, the band's tabs a `TabStrip`, and
 * no island reaching the server.
 */
import { assert } from "@std/assert";
import {
	assertNone,
	offencesIn,
	readSheets,
	registerCommonGates,
	stripComments,
} from "@web/utils/css-gate.testing.ts";
import { test } from "@projective/testing";
import { readdirSync, readFileSync } from "node:fs";

// #region Sources
const STYLES_DIR = new URL("./", import.meta.url);
const FEATURE_DIR = new URL("../", import.meta.url);

const SHEETS = readSheets(STYLES_DIR);
const offences = offencesIn(SHEETS);

interface Source {
	name: string;
	src: string;
}

/** Every `.tsx` of the feature (tests and test helpers left out), comments stripped. */
function markup(): Source[] {
	const out: Source[] = [];
	for (const dir of ["components", "islands", "routes"]) {
		const url = new URL(`${dir}/`, FEATURE_DIR);
		for (const entry of readdirSync(url, { withFileTypes: true })) {
			if (!entry.isFile() || !entry.name.endsWith(".tsx") || entry.name.includes(".test.")) {
				continue;
			}
			out.push({
				name: `${dir}/${entry.name}`,
				src: stripComments(readFileSync(new URL(entry.name, url), "utf8")),
			});
		}
	}
	return out;
}

const FILES = markup();

function hits(pattern: RegExp, only?: (file: Source) => boolean): string[] {
	return FILES.filter((file) => (only ? only(file) : true) && pattern.test(file.src)).map((f) =>
		f.name
	);
}
// #endregion

// #region Stylesheet
test("home styles: the sheet was found", () => {
	assert(SHEETS.length >= 1, `expected home.css, read ${SHEETS.length}`);
});

registerCommonGates({ label: "home styles", sheets: SHEETS });

test("home styles: no four-sided border — contours belong to the primitives' controls", () => {
	assertNone(
		offences(/(?<![-\w])border\s*:|border-(top|right|bottom|left|inline|block)\s*:/),
		"a full or two-sided border on a home surface (§B.4):",
	);
});

test("home styles: a line is one hairline, never a bespoke stroke", () => {
	assertNone(
		offences(/border-(block|inline)-(start|end)\s*:(?!\s*var\(--hairline\)\s*;)/),
		"a divider that is not var(--hairline) (§B.4 tier 4):",
	);
});
// #endregion

// #region Markup
test("home markup: the sources were found", () => {
	assert(
		FILES.length >= 8,
		`expected the home components, islands and routes, read ${FILES.length}`,
	);
});

test("home markup: no pill, chip, tag or badge around metadata (§B.11)", () => {
	assertNone(
		hits(/<(Tag|Chip|Badge|Pill)\b|\bui-(tag|chip|badge|pill)\b/),
		"a contained fact — render it as MetaLine text:",
	);
});

test("home markup: no hand-joined facts — MetaLine sets the separators (§B.11.2)", () => {
	assertNone(
		hits(/`[^`]*\s·\s[^`]*`|"[^"\n]*\s·\s[^"\n]*"/, (f) => !f.name.startsWith("routes/")),
		"a hand-rolled middot join:",
	);
});

test("home markup: icons only through Icon — no raw svg, no symbol glyph (§B.7)", () => {
	assertNone(hits(/<svg\b/), "a raw <svg>:");
	assertNone(hits(/[→←↑↓✓✔✗✕★☆▸▾›‹•]/), "a Unicode symbol standing in for an icon:");
});

test("home markup: no inline style", () => {
	assertNone(hits(/\bstyle=\{/), "an inline style — drive it from a class:");
});

test("home markup: money only through MoneyView — no server display string printed (§B.14)", () => {
	assertNone(
		hits(
			/\.(display|availableDisplay|priceDisplay)\b|display\.(inEscrow|clearing7d|available|activeEscrow|availablePool|awaitingApproval)\b/,
		),
		"a formatted money string printed by hand:",
	);
	for (
		const name of [
			"components/HomeOverviewView.tsx",
			"components/HomeAnalyticsView.tsx",
			"components/HomeActivityView.tsx",
		]
	) {
		const file = FILES.find((f) => f.name === name);
		assert(file && /<MoneyView\b/.test(file.src), `${name} renders its figures through MoneyView`);
	}
});

test("home markup: the Overview's figures read in the viewer's display currency, never pinned (Decision #677)", () => {
	const overview = FILES.find((f) => f.name === "components/HomeOverviewView.tsx")!;
	assert(
		!/displayCurrency=/.test(overview.src),
		"an Overview MoneyView pins its own currency: one page would mix € and USD",
	);
});

test("home markup: no fill placed by hand — the band's Create and the setup step are the only fills (§B.8.2)", () => {
	assertNone(
		hits(/severity="accent"|variant="filled"|\bstructural\b(?!\s*tier)/),
		"a hand-placed fill:",
	);
	const setup = FILES.find((f) => f.name === "components/HomeSetupChecklist.tsx");
	assert(
		setup && /setupCtaTone\(cta\)/.test(setup.src),
		"the setup step takes its tier from setupCtaTone",
	);
	assertNone(
		hits(/<LaneCreateButton\b/, (f) => f.name !== "islands/HomeHeaderActions.island.tsx"),
		"a second + Create:",
	);
});

test("home markup: a meeting's room and a client's name are omit-tier under screen sharing (§B.14)", () => {
	const overview = FILES.find((f) => f.name === "components/HomeOverviewView.tsx")!;
	assert(
		/<Obscure tier="omit"[^>]*>\s*\{room\}\s*<\/Obscure>/.test(overview.src),
		"the room's address is wrapped",
	);
	assert(
		/<Obscure tier="omit">\s*\{project\.counterparty\}\s*<\/Obscure>/.test(overview.src),
		"a client's name is wrapped",
	);
	assertNone(
		hits(/(?<!=)\{item\.joinUrl\}|(?<!=)\{room\}(?!\s*<\/Obscure>)/),
		"a room address printed outside Obscure:",
	);
});

test("home markup: the band's tabs and the filters are a TabStrip, never a pill TabMenu", () => {
	assertNone(hits(/\bTabMenu\b|\bTabView\b/), "a TabMenu / TabView on Home:");
	const strip = FILES.find((f) => f.name === "islands/HomeTabStrip.island.tsx");
	assert(strip && /<TabStrip\b/.test(strip.src));
});

test("home markup: no island reaches the server (client bundle leak)", () => {
	assertNone(
		hits(
			/from\s+"(?:@server\/|[^"]*home-ssr\.ts|[^"]*home-model\.ts)/,
			(f) => f.name.startsWith("islands/"),
		),
		"an island importing server code:",
	);
});
// #endregion
