import { assertEquals } from "@std/assert";
import {
	DOWNLOAD_RISK_ATTRIBUTE,
	DOWNLOAD_RISK_COPY,
	downloadRisk,
	downloadRiskAttributes,
	DownloadRiskSchema,
	openingExtension,
	REFUSED_TYPE_MESSAGE,
	REFUSED_UPLOAD_EXTENSIONS,
	refusedUploadReason,
	RUNS_CODE_EXTENSIONS,
} from "./download-risk.ts";
import type { AssetMetadata } from "./metadata.ts";
import { test } from "@projective/testing";

const AT = "2026-12-01T12:00:00.000Z";
const envelope = (over: Partial<AssetMetadata> = {}): AssetMetadata => ({
	version: 1,
	source: "server",
	extractedAt: AT,
	media: { kind: "generic" },
	notes: [],
	...over,
});

test("openingExtension: the last extension, after the dots and spaces Windows drops", () => {
	const cases: Array<[string, string]> = [
		["brief.pdf", "pdf"],
		["Invoice.PDF.vbs", "vbs"],
		["notes.hta. ", "hta"],
		["notes.hta...", "hta"],
		["archive.tar.gz", "gz"],
		["shortcut.appref-ms", "appref-ms"],
		["README", ""],
		[".bashrc", ""],
		["trailing.", ""],
		["odd.na me", ""],
	];
	for (const [name, ext] of cases) assertEquals(openingExtension(name), ext, name);
});

test("refusedUploadReason: shortcuts, Windows scripts and disk images; developer scripts pass", () => {
	for (
		const name of ["a.lnk", "a.URL", "a.vbs", "a.wsf", "a.hta", "a.iso", "a.img", "a.vhdx", "a.msi"]
	) {
		assertEquals(refusedUploadReason(name), REFUSED_TYPE_MESSAGE, name);
	}
	for (const name of ["a.ps1", "a.bat", "a.sh", "a.js", "a.one", "a.pdf", "a.zip", "a.iso.txt"]) {
		assertEquals(refusedUploadReason(name), null, name);
	}
});

test("the two lists never overlap", () => {
	for (const ext of RUNS_CODE_EXTENSIONS) {
		assertEquals(REFUSED_UPLOAD_EXTENSIONS.has(ext), false, ext);
	}
});

test("downloadRisk: locked outranks macros, which outranks a type that runs code", () => {
	assertEquals(downloadRisk({ name: "brief.pdf" }), null);
	assertEquals(downloadRisk({ name: "brief.pdf", metadata: envelope() }), null);
	assertEquals(downloadRisk({ name: "deploy.ps1" }), "runs_code");
	assertEquals(downloadRisk({ name: "site.HTML" }), "runs_code");
	assertEquals(
		downloadRisk({ name: "budget.xlsm", metadata: envelope({ macros: true }) }),
		"macros",
	);
	assertEquals(
		downloadRisk({ name: "brief.zip", metadata: envelope({ encrypted: true }) }),
		"encrypted",
	);
	assertEquals(
		downloadRisk({ name: "run.js", metadata: envelope({ macros: true, encrypted: true }) }),
		"encrypted",
	);
});

test("downloadRisk: the scan's flags count as the admission's marks do", () => {
	const av = (flags: Array<"macros" | "encrypted">) =>
		envelope({
			av: { engine: "clamav 1.5.4", db_version: "28198", verdict: "clean", flags, at: AT },
		});
	assertEquals(downloadRisk({ name: "big.zip", metadata: av(["encrypted"]) }), "encrypted");
	assertEquals(downloadRisk({ name: "letter.docx", metadata: av(["macros"]) }), "macros");
});

test("downloadRisk: a name without an extension falls back to the stored type's", () => {
	assertEquals(downloadRisk({ name: "deploy", ext: "PS1" }), "runs_code");
	assertEquals(downloadRisk({ name: "notes.txt", ext: "ps1" }), null);
});

test("every reason has words, and the anchor attribute names it", () => {
	for (const risk of DownloadRiskSchema.options) {
		assertEquals(DOWNLOAD_RISK_COPY[risk].header.length > 0, true);
		assertEquals(downloadRiskAttributes(risk), { [DOWNLOAD_RISK_ATTRIBUTE]: risk });
	}
	assertEquals(downloadRiskAttributes(null), {});
});
