import type { SessionFile, SessionFiles, SessionRevealSitting } from "@projective/types/projects";
import { formatBytes } from "./composer-model.ts";

/**
 * session-files-view — the pure rules under the session sidebar's Files section (MARKETPLACE SC12,
 * Decision #638): what an attendee is shown of their plan files, the meta line under each, and the dev
 * preview. Every rule about whether a file opens is the server's (`projects.session_files`); this only
 * words it.
 */

/**
 * The Dev Context Switcher's `sessionFiles` preview, declared here (as seat-cancel-view's is) so this
 * module stays free of the browser seam. `DevSessionFiles` matches it.
 */
export type SessionFilesPreview = "auto" | "open" | "shut" | "none";

/** The attendee's files worth listing: a file whose sitting was refunded in full is no longer theirs. */
export function listedFiles(files: readonly SessionFile[]): SessionFile[] {
	return files.filter((f) => !f.refunded);
}

/** "Session 2 · PDF · 2 KB": where a file belongs and what it is, as one meta line. */
export function fileMetaLine(file: SessionFile): string {
	const parts = [`Session ${file.position + 1}`];
	if (file.extension) parts.push(file.extension.toUpperCase());
	parts.push(formatBytes(file.bytes));
	return parts.join(" · ");
}

/** Formats an instant as the sidebar labels it (`sittingLabel`, UTC), passed in so this module stays pure. */
export type WhenLabel = (iso: string) => string;

/** When a shut file opens, in the sidebar's labels; `null` for an open one. */
export function fileOpensLine(file: SessionFile, when: WhenLabel): string | null {
	if (file.open) return null;
	switch (file.revealPolicy) {
		case "at_session_start":
			return file.opensAt
				? `Opens as the session starts · ${when(file.opensAt)}`
				: "Opens as the session starts";
		case "on_session_complete":
			return file.opensAt
				? `Opens after the session · ${when(file.opensAt)}`
				: "Opens after the session";
		case "manual":
			return "Opens when your host reveals it";
		default:
			return "Not open yet";
	}
}

/** "Session 4 · Thu 3 Dec · 18:00 UTC · 2 files" for the host's Reveal row. */
export function revealMetaLine(sitting: SessionRevealSitting, when: WhenLabel): string {
	const files = `${sitting.manualFiles} ${sitting.manualFiles === 1 ? "file" : "files"}`;
	return [`Session ${sitting.position + 1}`, when(sitting.startsAt), files].filter(Boolean).join(
		" · ",
	);
}

/**
 * The server's list as the Dev Context Switcher asks to see it (`sessionFiles`): every file open or
 * shut (every sitting revealed or not), or none. `auto` and an absent override leave it as it is.
 */
export function previewSessionFiles(
	files: SessionFiles | null,
	mode: SessionFilesPreview | undefined,
	now: number,
): SessionFiles | null {
	if (!mode || mode === "auto" || !files) return files;
	if (mode === "none") return null;
	const open = mode === "open";
	if (files.role === "host") {
		return {
			role: "host",
			sittings: files.sittings.map((s) => ({
				...s,
				revealedAt: open ? (s.revealedAt ?? new Date(now).toISOString()) : null,
			})),
		};
	}
	return {
		role: "attendee",
		files: files.files.map((f) => ({
			...f,
			refunded: false,
			open,
			opensAt: open ? null : f.opensAt,
		})),
	};
}
