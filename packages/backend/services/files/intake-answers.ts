import {
	INTAKE_FILE_MAX_BYTES,
	type IntakeAnswers,
	type IntakeField,
	intakeFileAnswers,
	intakeFileMimeAllowed,
	type IntakeRefusal,
} from "@projective/types/services";
import { fileInspectHref } from "@projective/types/files";
import { getUserClient } from "../../core/supabase.ts";

/**
 * intake-answers — the server's check that every file a buyer's answers carry is theirs to send
 * (MARKETPLACE SC13, Decisions #639 (1), #648).
 *
 * A `file` question's answer names files by id, and an id is only a claim: a client could name a file
 * somebody else shared with them, a file still in quarantine, or one too large or of a kind the
 * question never takes. Every fat service that writes answers (a basket line, a seat hold, a quote
 * request, a hire invitation, an instantiation) runs this after `intakeRefusal`, on the buyer's own
 * session, so RLS shows only what the buyer may read and the owner column says whose it is. The
 * database repeats the ownership half when the answer reaches the seller
 * (`files.fn_share_answer_files` shares only the author's own files), so a door called directly
 * shares nothing it should not.
 *
 * The check also rewrites each answer's `name` to the file's own: the seller reads that name in the
 * brief, so it is the library's, never a client's label.
 */

// #region Types
/** The check's outcome: the answers with their files' own names, or the first refusal. */
export type IntakeFilesCheck =
	| { ok: true; answers: IntakeAnswers }
	| { ok: false; refusal: IntakeRefusal };

interface FileRow {
	id: string;
	owner_type: string;
	owner_user_id: string;
	status: string;
	deleted_at: string | null;
	size_bytes: number | string;
	mime_type: string;
	visibility: string;
	display_name: string;
}
// #endregion

// #region The check
/**
 * Check the files `answers` carry against `fields` for the signed-in buyer. Answers with no file
 * question pass without a read.
 */
export async function checkIntakeFiles(
	accessToken: string | null | undefined,
	userId: string | null | undefined,
	fields: readonly IntakeField[],
	answers: IntakeAnswers,
): Promise<IntakeFilesCheck> {
	const given = intakeFileAnswers(fields, answers);
	if (given.length === 0) return { ok: true, answers };
	const labelOf = (fieldId: string) =>
		fields.find((f) => f.id === fieldId)?.label ?? "This question";
	if (!accessToken || !userId) {
		const first = given[0];
		return {
			ok: false,
			refusal: {
				fieldId: first.fieldId,
				code: "file_unavailable",
				message: `Sign in to send a file for ${labelOf(first.fieldId)}.`,
			},
		};
	}

	const ids = [...new Set(given.map((g) => g.fileId))];
	const { data, error } = await getUserClient(accessToken).schema("files").from("items")
		.select(
			"id, owner_type, owner_user_id, status, deleted_at, size_bytes, mime_type, visibility, display_name",
		)
		.in("id", ids);
	if (error) throw new Error(`files.items read failed: ${error.message}`);
	const rows = new Map(((data ?? []) as FileRow[]).map((r) => [r.id, r]));

	for (const g of given) {
		const reason = fileProblem(rows.get(g.fileId), userId, g.name);
		if (reason) {
			return {
				ok: false,
				refusal: {
					fieldId: g.fieldId,
					code: "file_unavailable",
					message: `${labelOf(g.fieldId)}: ${reason}`,
				},
			};
		}
	}

	const named: IntakeAnswers = { ...answers };
	for (const field of fields) {
		if (field.kind !== "file") continue;
		const answer = named[field.id];
		if (!Array.isArray(answer)) continue;
		named[field.id] = answer.map((entry) => {
			if (typeof entry === "string") return entry;
			const row = rows.get(entry.fileId);
			return row ? { fileId: entry.fileId, name: row.display_name.slice(0, 200) } : entry;
		}) as IntakeAnswers[string];
	}
	return { ok: true, answers: named };
}

/**
 * The inspector address of each file the reader can open, by id. RLS decides: the seller opens a file
 * an answer granted them, the buyer their own; a file nobody granted, a deleted one or one set to Only
 * you is simply absent, and the surface shows its name without a link.
 */
export async function intakeFileHrefs(
	accessToken: string | null | undefined,
	fileIds: readonly string[],
): Promise<Map<string, string>> {
	const ids = [...new Set(fileIds)].slice(0, 200);
	const hrefs = new Map<string, string>();
	if (!accessToken || ids.length === 0) return hrefs;
	const { data, error } = await getUserClient(accessToken).schema("files").from("items")
		.select("id, slug").in("id", ids).is("deleted_at", null);
	if (error) {
		console.error("[intake-answers] file links read failed", error.code, error.message);
		return hrefs;
	}
	for (const row of (data ?? []) as Array<{ id: string; slug: string | null }>) {
		if (row.slug) hrefs.set(row.id, fileInspectHref(row.slug));
	}
	return hrefs;
}

/** Every file id an answers object carries, whatever its questions (the database's own reading). */
export function answerFileIds(answers: unknown): string[] {
	if (!answers || typeof answers !== "object" || Array.isArray(answers)) return [];
	const ids: string[] = [];
	for (const value of Object.values(answers as Record<string, unknown>)) {
		if (!Array.isArray(value)) continue;
		for (const entry of value) {
			const id = (entry as { fileId?: unknown } | null)?.fileId;
			if (typeof id === "string") ids.push(id);
		}
	}
	return ids;
}

/** Why one named file cannot be sent, or `null` when it can. */
function fileProblem(row: FileRow | undefined, userId: string, name: string): string | null {
	const label = `"${name}"`;
	if (!row || row.deleted_at || row.owner_type !== "user" || row.owner_user_id !== userId) {
		return `${label} isn't one of your files any more. Upload it again.`;
	}
	if (row.status === "pending_upload" || row.status === "scanning") {
		return `${label} is still being checked. Try again in a moment.`;
	}
	if (row.status !== "uploaded") return `${label} couldn't be uploaded. Upload it again.`;
	if (Number(row.size_bytes) > INTAKE_FILE_MAX_BYTES || !intakeFileMimeAllowed(row.mime_type)) {
		return `${label} can't be sent as an answer: send a picture, a PDF, a text or Office document, or a ZIP of 10 MB or less.`;
	}
	// #402: a grant opens nothing while the file is Only you, so the seller could not open it.
	if (row.visibility === "private") {
		return `${label} is set to Only you, so the seller couldn't open it. Upload it again.`;
	}
	return null;
}
// #endregion
