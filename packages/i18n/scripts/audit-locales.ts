/**
 * audit-locales — `deno task i18n:audit`, or `npm run i18n:audit` on Node.js: how much of
 * `en-GB.json` every other dictionary covers, and whether each one is sound.
 *
 * Per locale it reports the messages the file itself supplies, the share its LANGUAGE covers before
 * the chain falls back to another language (`fr-CA` counts `fr-CA` + `fr-FR`; every `en-*` is 100%,
 * since en-GB is English), and which keys fall back. Coverage is information: during development
 * only en-GB must be complete. Structure is a gate. A fault fails the run:
 *
 * - a file that is not JSON, or not an object;
 * - a file whose name is not in `SUPPORTED_LOCALES`, or a supported locale with no file;
 * - a key en-GB does not have (a typo, or a key en-GB renamed);
 * - a message of the wrong kind (a string where en-GB has plural forms, or the reverse), or a
 *   namespace where en-GB has a message (or the reverse);
 * - plural forms without `other`, with a category CLDR does not define, or with a non-string form;
 * - an empty message;
 * - a `{placeholder}` that en-GB's message does not use (it could never be filled).
 *
 * Flags: `--min <percent>` also fails a locale whose language coverage is under it; `--verbose` lists
 * the keys each locale borrows; `--json` prints the whole report as JSON. Read-only. Exit 0 sound ·
 * 1 a fault, or a locale under `--min` · 2 cannot run (no readable en-GB).
 *
 * Node.js enforces no `--allow-*` flag; the deno task's grant is its whole reach: it reads
 * `packages/i18n/locales` and nothing else, and writes, connects and reads the environment never.
 */
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { isPluralForms, messageKeys, PLURAL_CATEGORIES } from "../core/catalog.ts";
import {
	BASE_LOCALE,
	fallbackChain,
	isLocaleCode,
	languageOf,
	type LocaleCode,
	SUPPORTED_LOCALES,
} from "../core/locales.ts";
import { placeholdersOf } from "../core/translator.ts";

// #region Report
/** One dictionary's audit. */
export interface LocaleAudit {
	/** The file's locale (its name without `.json`). */
	readonly locale: string;
	/** Sound messages the file itself supplies. */
	readonly ownKeys: number;
	/** en-GB keys answered without leaving the locale's language. */
	readonly languageKeys: number;
	/** `languageKeys` as a percentage of en-GB's keys, to one decimal place. */
	readonly languageCoverage: number;
	/** The en-GB keys this locale reads from another language. */
	readonly fallbackKeys: readonly string[];
	/** What is structurally wrong with the file; empty when sound. */
	readonly faults: readonly string[];
}

/** The whole audit. */
export interface AuditReport {
	/** The number of messages in en-GB: the denominator of every coverage figure. */
	readonly baseKeys: number;
	readonly locales: readonly LocaleAudit[];
	/** Every fault, across every file. */
	readonly faultCount: number;
}

/** A dictionary file as read: its parsed JSON, or the reason it could not be parsed. */
export type DictionaryFile = { readonly json: unknown } | { readonly error: string };
// #endregion

// #region Audit
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describe(value: unknown): string {
	if (typeof value === "string") return "a string";
	if (isPluralForms(value)) return "plural forms";
	if (isRecord(value)) return "a namespace";
	return Array.isArray(value) ? "an array" : `a ${typeof value}`;
}

function pluralFault(value: Readonly<Record<string, unknown>>): string | undefined {
	if (typeof value.other !== "string") return "plural forms without an `other` form";
	const unknown = Object.keys(value).filter((key) =>
		!(PLURAL_CATEGORIES as readonly string[]).includes(key)
	);
	if (unknown.length) return `plural forms with unknown categories: ${unknown.join(", ")}`;
	const nonString = Object.entries(value).filter(([, form]) => typeof form !== "string");
	if (nonString.length) return `plural forms that are not strings: ${nonString.map(([k]) => k)}`;
	return undefined;
}

function formsOf(message: unknown): string[] {
	if (typeof message === "string") return [message];
	return isRecord(message) ? Object.values(message).filter((f) => typeof f === "string") : [];
}

/** Check an overlay against en-GB; returns the sound message keys it supplies. */
function walkOverlay(
	overlay: Readonly<Record<string, unknown>>,
	base: Readonly<Record<string, unknown>>,
	faults: string[],
	prefix = "",
): string[] {
	const supplied: string[] = [];
	for (const [key, value] of Object.entries(overlay)) {
		const path = prefix ? `${prefix}.${key}` : key;
		if (!Object.hasOwn(base, key)) {
			faults.push(`${path}: en-GB has no such key`);
			continue;
		}
		const expected = base[key];
		if (typeof expected === "string" || isPluralForms(expected)) {
			const wantPlural = typeof expected !== "string";
			if (wantPlural && isRecord(value) && !isPluralForms(value)) {
				faults.push(`${path}: ${pluralFault(value) ?? "invalid plural forms"}`);
				continue;
			}
			if (describe(value) !== describe(expected)) {
				faults.push(`${path}: ${describe(value)} where en-GB has ${describe(expected)}`);
				continue;
			}
			const forms = formsOf(value);
			if (forms.some((form) => form.trim() === "")) {
				faults.push(`${path}: an empty message`);
				continue;
			}
			const known = new Set(formsOf(expected).flatMap(placeholdersOf));
			const strange = [...new Set(forms.flatMap(placeholdersOf))].filter((name) =>
				!known.has(name)
			);
			if (strange.length) {
				faults.push(
					`${path}: {${strange.join("}, {")}} is not a placeholder of en-GB's message`,
				);
				continue;
			}
			supplied.push(path);
		} else if (!isRecord(value) || isPluralForms(value)) {
			faults.push(`${path}: ${describe(value)} where en-GB has a namespace`);
		} else {
			supplied.push(...walkOverlay(value, expected as Record<string, unknown>, faults, path));
		}
	}
	return supplied;
}

/** Check en-GB itself: every message non-empty, every object a namespace or sound plural forms. */
function walkBase(base: Readonly<Record<string, unknown>>, faults: string[], prefix = ""): void {
	for (const [key, value] of Object.entries(base)) {
		const path = prefix ? `${prefix}.${key}` : key;
		if (typeof value === "string") {
			if (value.trim() === "") faults.push(`${path}: an empty message`);
		} else if (isPluralForms(value)) {
			if (formsOf(value).some((form) => form.trim() === "")) {
				faults.push(`${path}: an empty plural form`);
			}
		} else if (isRecord(value)) {
			if (Object.hasOwn(value, "other")) {
				faults.push(`${path}: ${pluralFault(value) ?? "invalid plural forms"}`);
			} else if (Object.keys(value).length === 0) {
				faults.push(`${path}: an empty namespace`);
			} else {
				walkBase(value, faults, path);
			}
		} else {
			faults.push(`${path}: ${describe(value)} is neither a message nor a namespace`);
		}
	}
}

function round(percent: number): number {
	return Math.round(percent * 10) / 10;
}

/**
 * Audit a set of dictionary files, keyed by locale (file name without `.json`). Pure. Throws only
 * when `en-GB` is absent or unusable, since nothing can be measured without it.
 */
export function auditDictionaries(files: ReadonlyMap<string, DictionaryFile>): AuditReport {
	const baseFile = files.get(BASE_LOCALE);
	if (!baseFile || "error" in baseFile || !isRecord(baseFile.json)) {
		throw new Error(`${BASE_LOCALE}.json is missing or is not a JSON object`);
	}
	const base = baseFile.json;
	const baseKeys = messageKeys(base);

	const supplied = new Map<string, ReadonlySet<string>>();
	const faultsOf = new Map<string, string[]>();
	for (const [locale, file] of files) {
		const faults: string[] = [];
		faultsOf.set(locale, faults);
		if (!isLocaleCode(locale)) faults.push(`${locale}.json is not in SUPPORTED_LOCALES`);
		if ("error" in file) {
			faults.push(`not valid JSON: ${file.error}`);
			supplied.set(locale, new Set());
		} else if (!isRecord(file.json)) {
			faults.push(`${describe(file.json)} where a dictionary object belongs`);
			supplied.set(locale, new Set());
		} else if (locale === BASE_LOCALE) {
			walkBase(base, faults);
			supplied.set(locale, new Set(baseKeys));
		} else {
			supplied.set(locale, new Set(walkOverlay(file.json, base, faults)));
		}
	}
	for (const locale of SUPPORTED_LOCALES) {
		if (!files.has(locale)) {
			faultsOf.set(locale, [`no ${locale}.json`]);
			supplied.set(locale, new Set());
		}
	}

	const order = [
		...SUPPORTED_LOCALES,
		...[...files.keys()].filter((locale) => !isLocaleCode(locale)).sort(),
	];
	const locales = order.map((locale): LocaleAudit => {
		const chain: readonly string[] = isLocaleCode(locale) ? fallbackChain(locale) : [locale];
		const language = locale.split("-")[0];
		const sameLanguage = chain.filter((link) =>
			(isLocaleCode(link) ? languageOf(link as LocaleCode) : link.split("-")[0]) === language
		);
		const fallbackKeys = baseKeys.filter((key) =>
			!sameLanguage.some((link) => supplied.get(link)?.has(key))
		);
		const languageKeys = baseKeys.length - fallbackKeys.length;
		return {
			locale,
			ownKeys: supplied.get(locale)?.size ?? 0,
			languageKeys,
			languageCoverage: baseKeys.length ? round((languageKeys / baseKeys.length) * 100) : 100,
			fallbackKeys,
			faults: faultsOf.get(locale) ?? [],
		};
	});
	return {
		baseKeys: baseKeys.length,
		locales,
		faultCount: locales.reduce((sum, audit) => sum + audit.faults.length, 0),
	};
}
// #endregion

// #region CLI
interface Flags {
	readonly min: number | null;
	readonly json: boolean;
	readonly verbose: boolean;
}

function parseFlags(args: readonly string[]): Flags | string {
	let min: number | null = null;
	let json = false;
	let verbose = false;
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === "--json") json = true;
		else if (arg === "--verbose") verbose = true;
		else if (arg === "--min" || arg.startsWith("--min=")) {
			const raw = arg === "--min" ? args[++i] : arg.slice("--min=".length);
			const value = Number(raw);
			if (!raw || !Number.isFinite(value) || value < 0 || value > 100) {
				return `--min takes a percentage from 0 to 100, not "${raw ?? ""}"`;
			}
			min = value;
		} else return `unknown flag ${arg}`;
	}
	return { min, json, verbose };
}

async function readDictionaries(dir: URL): Promise<Map<string, DictionaryFile>> {
	const files = new Map<string, DictionaryFile>();
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
		const text = await readFile(new URL(entry.name, dir), "utf8");
		try {
			files.set(entry.name.slice(0, -".json".length), { json: JSON.parse(text) });
		} catch (error) {
			files.set(entry.name.slice(0, -".json".length), {
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}
	return files;
}

function table(report: AuditReport, flags: Flags): string {
	const rows = report.locales.map((audit) => [
		audit.locale,
		String(audit.ownKeys),
		`${audit.languageKeys}/${report.baseKeys}`,
		`${audit.languageCoverage.toFixed(1)}%`,
		String(audit.fallbackKeys.length),
		String(audit.faults.length),
	]);
	const head = ["locale", "own", "language", "coverage", "falls back", "faults"];
	const widths = head.map((title, column) =>
		Math.max(title.length, ...rows.map((row) => row[column].length))
	);
	const line = (cells: readonly string[]) =>
		cells.map((cell, column) =>
			column === 0 ? cell.padEnd(widths[column]) : cell.padStart(widths[column])
		)
			.join("  ");
	const out = [line(head), ...rows.map(line)];
	for (const audit of report.locales) {
		for (const fault of audit.faults) out.push(`FAULT ${audit.locale}: ${fault}`);
		if (flags.min !== null && audit.languageCoverage < flags.min) {
			out.push(`UNDER ${audit.locale}: ${audit.languageCoverage}% < --min ${flags.min}%`);
		}
		if (flags.verbose && audit.fallbackKeys.length) {
			out.push(`${audit.locale} falls back for: ${audit.fallbackKeys.join(", ")}`);
		}
	}
	return out.join("\n");
}

async function main(args: readonly string[]): Promise<number> {
	const flags = parseFlags(args);
	if (typeof flags === "string") {
		console.error(`i18n:audit: ${flags}`);
		return 2;
	}
	let report: AuditReport;
	try {
		report = auditDictionaries(await readDictionaries(new URL("../locales/", import.meta.url)));
	} catch (error) {
		console.error(`i18n:audit: ${error instanceof Error ? error.message : error}`);
		return 2;
	}
	const under = flags.min === null
		? []
		: report.locales.filter((audit) => audit.languageCoverage < (flags.min ?? 0));
	console.log(flags.json ? JSON.stringify(report, null, "\t") : table(report, flags));
	return report.faultCount > 0 || under.length > 0 ? 1 : 0;
}

/**
 * True when this file is the program rather than an import. `import.meta.main` answers on Deno and
 * on Node.js from 24.2; where it is undefined, the path the process started decides.
 */
function startedAsProgram(): boolean {
	if (typeof import.meta.main === "boolean") return import.meta.main;
	const entry = process.argv[1];
	if (entry === undefined) return false;
	const started = pathToFileURL(resolve(entry)).href;
	return process.platform === "win32"
		? started.toLowerCase() === import.meta.url.toLowerCase()
		: started === import.meta.url;
}

if (startedAsProgram()) process.exit(await main(process.argv.slice(2)));
// #endregion
