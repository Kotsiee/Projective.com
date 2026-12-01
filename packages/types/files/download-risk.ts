import { z } from "zod";
import type { AssetMetadata } from "./metadata.ts";

/**
 * files.download-risk — what a stored file can do to the computer it is downloaded onto, and which
 * kinds may not be uploaded at all (Decision #662; SECURITY_MODERATION_AND_AI_GAPS.md §4.4).
 *
 * ClamAV finds known malware. It cannot read inside a password-protected archive, and it says nothing
 * about a script or a shortcut that is dangerous by design rather than by signature. Two rules cover
 * what it leaves:
 *
 * - **Refused at upload** ({@link REFUSED_UPLOAD_EXTENSIONS}): types that run on a double-click and are
 *   almost never a real deliverable, such as shortcuts, Windows Script Host files and disk images (which
 *   Windows mounts on a double-click, dropping the downloaded-file warning from what is inside). Real
 *   programs are already refused by their bytes (`sniff.ts`, family `executable`).
 * - **Asked about before a download** ({@link downloadRisk}): a password-protected file, a document
 *   with macros, and the scripts, installers and pages a person may well deliver on purpose but that run
 *   code when opened ({@link RUNS_CODE_EXTENSIONS}).
 *
 * Both read the extension a computer opens the file by ({@link openingExtension}), because that, not
 * the bytes, decides what a double-click does.
 */

// #region The opening extension

/**
 * The extension an operating system opens `name` by: the last one, lower-cased, after the trailing
 * dots and spaces Windows drops (`brief.vbs. ` opens as `brief.vbs`). `""` when there is none.
 */
export function openingExtension(name: string): string {
	const trimmed = name.replace(/[.\s]+$/u, "");
	const dot = trimmed.lastIndexOf(".");
	if (dot <= 0 || dot === trimmed.length - 1) return "";
	const ext = trimmed.slice(dot + 1).toLowerCase();
	return /^[a-z0-9-]{1,24}$/.test(ext) ? ext : "";
}
// #endregion

// #region Refused at upload

/**
 * Types refused at upload, whatever their bytes (owner ruling "Split", Decision #662). Each runs, mounts
 * or redirects on a double-click, and none is a normal deliverable on this platform.
 */
export const REFUSED_UPLOAD_EXTENSIONS: ReadonlySet<string> = new Set([
	// Shortcuts: each can point at a program, a script or a remote share and runs on a double-click.
	"lnk",
	"pif",
	"url",
	"scf",
	"appref-ms",
	"application",
	"settingcontent-ms",
	"library-ms",
	"search-ms",
	"searchconnector-ms",
	// Windows Script Host, HTML applications and compiled help, all of which run script as the user.
	"vbs",
	"vbe",
	"jse",
	"wsf",
	"wsh",
	"ws",
	"hta",
	"chm",
	// Installers, control-panel items, snap-ins and screensavers (most are also refused by their bytes).
	"msi",
	"msp",
	"mst",
	"cpl",
	"msc",
	"scr",
	// Disk images: Windows mounts them on a double-click, and what is inside loses its download warning.
	"iso",
	"img",
	"vhd",
	"vhdx",
]);

/** The uploader's sentence for a refused type. */
export const REFUSED_TYPE_MESSAGE =
	"Shortcuts, Windows scripts and disk images can't be uploaded, because they can run as soon as someone opens them.";

/** {@link REFUSED_TYPE_MESSAGE} when `name` opens as a refused type, else `null`. */
export function refusedUploadReason(name: string): string | null {
	return REFUSED_UPLOAD_EXTENSIONS.has(openingExtension(name)) ? REFUSED_TYPE_MESSAGE : null;
}
// #endregion

// #region Asked about before a download

/**
 * Types admitted, because people deliver them on purpose, but that run code when opened: shell and
 * PowerShell scripts, JavaScript (Windows Script Host runs a `.js` on a double-click), Java archives,
 * registry files, installers and app packages, OneNote notebooks (which can embed files), and web pages
 * (which run in the browser from the person's own disk).
 */
export const RUNS_CODE_EXTENSIONS: ReadonlySet<string> = new Set([
	"ps1",
	"psm1",
	"bat",
	"cmd",
	"sh",
	"bash",
	"command",
	"js",
	"jar",
	"reg",
	"one",
	"apk",
	"dmg",
	"pkg",
	"deb",
	"rpm",
	"html",
	"htm",
	"xhtml",
	"mht",
	"mhtml",
]);

/** Why a download asks first. */
export const DownloadRiskSchema = z.enum(["encrypted", "macros", "runs_code"]);
export type DownloadRisk = z.infer<typeof DownloadRiskSchema>;

/** What {@link downloadRisk} reads: the name it downloads under, its type, and the server's envelope. */
export interface DownloadRiskInput {
	/** The name the file downloads under (its display name). */
	name: string;
	/** The stored type's extension, read when the name has none. */
	ext?: string | null;
	/** `files.items.metadata`: the scan's record and the admission's `encrypted` and `macros` marks. */
	metadata?: AssetMetadata | null;
}

/**
 * Why downloading this file should ask first, or `null` when it need not. A locked file outranks a
 * macro, which outranks a type that runs code: each is a stronger reason not to open it blind.
 */
export function downloadRisk(file: DownloadRiskInput): DownloadRisk | null {
	const metadata = file.metadata;
	const flags = metadata?.av?.flags ?? [];
	if (metadata?.encrypted === true || flags.includes("encrypted")) return "encrypted";
	if (metadata?.macros === true || flags.includes("macros")) return "macros";
	const ext = openingExtension(file.name) || (file.ext ?? "").toLowerCase();
	return RUNS_CODE_EXTENSIONS.has(ext) ? "runs_code" : null;
}

/** The dialog's words for each reason: a header, and what to do about it. */
export const DOWNLOAD_RISK_COPY: Readonly<Record<DownloadRisk, { header: string; body: string }>> =
	{
		encrypted: {
			header: "This file is password-protected",
			body:
				"Because it's locked, we couldn't check what's inside it for malware. Only open it if you know who sent it and were expecting it.",
		},
		macros: {
			header: "This document contains macros",
			body:
				"Macros can run code on your computer. If the document asks you to enable editing or content, only do so if you trust whoever sent it.",
		},
		runs_code: {
			header: "This file can run code",
			body:
				"Opening this kind of file can run code on your computer. Only open it if you trust whoever sent it and know what it does.",
		},
	};

/** The dialog's accept label. */
export const DOWNLOAD_RISK_ACCEPT = "Download anyway";

/**
 * The attribute a download anchor carries when it should ask first. The shell's download gate
 * (`DownloadRiskBridge`) intercepts a click on any anchor that has it, so a server-rendered link asks
 * as an island's does.
 */
export const DOWNLOAD_RISK_ATTRIBUTE = "data-download-risk";

/** `{ "data-download-risk": risk }` to spread on a download anchor, or `{}` when it need not ask. */
export function downloadRiskAttributes(
	risk: DownloadRisk | null,
): Record<string, string> {
	return risk ? { [DOWNLOAD_RISK_ATTRIBUTE]: risk } : {};
}
// #endregion
