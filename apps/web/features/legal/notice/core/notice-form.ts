import type { CopyrightNotice, CopyrightRole } from "@projective/types/ops";
import { apiFetch } from "@web/utils/api-client.ts";

/**
 * notice-form — the pure half of the public copyright notice form (`/legal/notice`, MARKETPLACE SC8,
 * Decision #496): the draft the island edits, the body it sends, and the dumb client. The fields are
 * an engineering draft until counsel words the notice regime (#496 (C) ⚖️); the server re-checks every
 * one (`CopyrightNoticeInputSchema`, then `ops.file_copyright_notice`).
 */

// #region Draft
/** What the form holds while it is being filled in. */
export interface NoticeDraft {
	listing: string;
	name: string;
	email: string;
	role: CopyrightRole;
	organisation: string;
	address: string;
	work: string;
	workUrl: string;
	infringement: string;
	goodFaith: boolean;
	accurate: boolean;
	authorised: boolean;
	signature: string;
}

/** An empty draft: the sender owns the work unless they say otherwise. */
export function emptyNoticeDraft(listing = ""): NoticeDraft {
	return {
		listing,
		name: "",
		email: "",
		role: "owner",
		organisation: "",
		address: "",
		work: "",
		workUrl: "",
		infringement: "",
		goodFaith: false,
		accurate: false,
		authorised: false,
		signature: "",
	};
}

/** The draft as the API takes it. The statements are sent as ticked; the server refuses anything else. */
export function noticeBody(draft: NoticeDraft, captchaToken?: string): {
	listing: string;
	notice: CopyrightNotice;
	captchaToken?: string;
} {
	return {
		listing: draft.listing.trim(),
		notice: {
			complainant: {
				name: draft.name.trim(),
				email: draft.email.trim(),
				role: draft.role,
				organisation: draft.organisation.trim() || null,
				address: draft.address.trim(),
			},
			work: { description: draft.work.trim(), url: draft.workUrl.trim() || null },
			infringement: { description: draft.infringement.trim() },
			statements: {
				goodFaith: draft.goodFaith as true,
				accurate: draft.accurate as true,
				authorised: draft.authorised as true,
			},
			signature: draft.signature.trim(),
		},
		...(captchaToken ? { captchaToken } : {}),
	};
}

/**
 * The server's field keys (`notice.complainant.email`, a door's `email`) folded onto the form's own
 * names, so each error lands under its field.
 */
export function draftField(key: string): keyof NoticeDraft | "form" {
	const map: Record<string, keyof NoticeDraft> = {
		listing: "listing",
		"notice.complainant.name": "name",
		name: "name",
		"notice.complainant.email": "email",
		email: "email",
		"notice.complainant.organisation": "organisation",
		"notice.complainant.address": "address",
		address: "address",
		"notice.work.description": "work",
		work: "work",
		"notice.work.url": "workUrl",
		"notice.infringement.description": "infringement",
		infringement: "infringement",
		"notice.statements.goodFaith": "goodFaith",
		"notice.statements.accurate": "accurate",
		"notice.statements.authorised": "authorised",
		statements: "goodFaith",
		"notice.signature": "signature",
		signature: "signature",
	};
	return map[key] ?? "form";
}
// #endregion

// #region Client
/** How a send ended. */
export type NoticeOutcome =
	| { kind: "filed"; message: string }
	| {
		kind: "refused";
		message: string;
		errors: Partial<Record<keyof NoticeDraft | "form", string>>;
	};

/** One POST to `/api/legal/notice`. Never throws. */
export async function sendNotice(
	draft: NoticeDraft,
	captchaToken?: string,
): Promise<NoticeOutcome> {
	try {
		const res = await apiFetch("/api/legal/notice", {
			method: "POST",
			headers: { accept: "application/json", "content-type": "application/json" },
			body: JSON.stringify(noticeBody(draft, captchaToken)),
		});
		const body = await res.json().catch(() => null) as
			| { ok?: boolean; message?: string; errors?: Record<string, string> }
			| null;
		if (res.ok && body?.ok) {
			return { kind: "filed", message: body.message ?? "Your notice was received." };
		}
		const errors: Partial<Record<keyof NoticeDraft | "form", string>> = {};
		for (const [key, message] of Object.entries(body?.errors ?? {})) {
			errors[draftField(key)] ??= message;
		}
		return {
			kind: "refused",
			message: body?.message ?? "Your notice couldn't be sent. Try again in a moment.",
			errors,
		};
	} catch {
		return { kind: "refused", message: "Network error — please try again.", errors: {} };
	}
}
// #endregion
