import { z } from "zod";
import { ATTACHMENT_NAMES_MAX, AttachmentNameRowSchema } from "@projective/types/comms";
import { getUserClient } from "../../core/supabase.ts";
import type { ReadActor } from "../read-actor.ts";

/**
 * attachment-names — the name a reader is shown for a file shared into an engagement (T&S P2c step 4;
 * SEC L7; Decision #340, ruling T2).
 *
 * A file attached to a message, a ticket or a submission stays in its owner's library under the name
 * they gave it. While the engagement is protected, anyone but the owner's side is shown that name
 * masked, its extension kept ("Invoice [email hidden].pdf"): `comms.attachment_names` answers each
 * file's names as the caller may see them, and {@link applyReaderNames} lays them over the rows a
 * reader's files read returned. The library row is never changed, so its owner still finds the file as
 * they named it.
 *
 * Fail direction: closed. When the door does not answer, every name is replaced by a neutral one with
 * its extension, rather than show a name the database would have masked.
 */

// #region Names
/** A `files.items` row as the readers select it: its id and its two names. */
export interface NamedFileRow {
	id: string;
	display_name: string | null;
	original_name: string | null;
}

/** The door's row; its id is matched against the ids asked for, so it is not re-checked as a uuid. */
const NameRow = AttachmentNameRowSchema.extend({ file_id: z.string() });

/** The name shown when the door does not answer. */
const NEUTRAL_NAME = "Attachment";

/** `Attachment.pdf` for `notes.pdf`: the neutral name with the file's own extension, when it has one. */
export function neutralName(row: Pick<NamedFileRow, "display_name" | "original_name">): string {
	const name = [row.original_name, row.display_name].map((n) => n?.trim()).find(Boolean) ?? "";
	const ext = /\.[A-Za-z0-9]{1,8}$/.exec(name)?.[0] ?? "";
	return `${NEUTRAL_NAME}${ext}`;
}

/**
 * Lay the names the caller may be shown over `rows` (mutated in place): the door's answer for every
 * file it names, a neutral name for any it does not, and for every row when it fails.
 */
export async function applyReaderNames(
	actor: ReadActor & { accessToken: string },
	rows: Iterable<NamedFileRow>,
): Promise<void> {
	const list = [...rows];
	if (list.length === 0) return;
	const named = new Map<string, { display_name: string | null; original_name: string | null }>();
	const ids = [...new Set(list.map((row) => row.id))];
	for (let at = 0; at < ids.length; at += ATTACHMENT_NAMES_MAX) {
		const { data, error } = await getUserClient(actor.accessToken).schema("comms").rpc(
			"attachment_names",
			{ p_file_ids: ids.slice(at, at + ATTACHMENT_NAMES_MAX) },
		);
		if (error) {
			console.warn(`[attachment-names] names withheld: ${error.code ?? "read"}`);
			named.clear();
			break;
		}
		for (const raw of (data ?? []) as unknown[]) {
			const row = NameRow.safeParse(raw);
			if (row.success) named.set(row.data.file_id, row.data);
		}
	}
	for (const row of list) {
		const names = named.get(row.id);
		if (names) {
			row.display_name = names.display_name;
			row.original_name = names.original_name;
		} else {
			const neutral = neutralName(row);
			row.display_name = neutral;
			row.original_name = neutral;
		}
	}
}
// #endregion
