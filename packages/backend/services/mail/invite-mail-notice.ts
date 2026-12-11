import { serverEnv } from "../../core/env.ts";

/**
 * invite-mail-notice — what every INVITATION EMAIL carries (PJ-17, Decision #753): mail a person on
 * Projective causes to be sent to an address no account holds, such as a project or stage invitation
 * (PROJECTS NO1) or a buyer's seat link (MK-61). The owner ruled it may go out only if it says why it
 * came, lets the reader stop such mail, and lets the wrong recipient say so. This module is the one
 * place those three things are worded and signed, so every kind of invitation mail says them alike.
 *
 * **The link token** names the queue row the mail left from, never the address:
 * `<base64url(kind byte ‖ 16 row-id bytes)>.<base64url(HMAC-SHA256)>`. The key is derived from
 * `COMMS_DISPATCH_SECRET` under a label of its own (the pattern of `comms/unsubscribe-token.ts`), so no
 * second secret needs provisioning and a forged or altered token is refused before any database read.
 * With no usable secret no token can be signed, and a sender must then not send: the ruling allows
 * the mail only with both links.
 *
 * **The links** (all on the app's origin, the token in `?token=`):
 * - `/mail/stop` — "Stop these emails": a page with one button.
 * - `/mail/wrong-recipient` — "Not meant for you": a page with one button.
 * - `/api/comms/invite-mail` — the RFC 8058 one-click URL the `List-Unsubscribe` header names; a POST
 *   stops at once, a GET is sent to the stop page.
 * A GET of any of them changes nothing, because mail scanners follow links.
 */

// #region Kinds
/**
 * Which queue an invitation mail left from: `comms.invite_mail_opt_outs.mail_kind`, one byte in the
 * token. A kind is added here, to that column's CHECK, and to `InviteMailLinkService`'s door registry
 * together.
 */
export const INVITE_MAIL_KINDS = {
	project_invitation: 1,
	seat_share: 2,
} as const;

export type InviteMailKind = keyof typeof INVITE_MAIL_KINDS;

/** What a press of a link asks for: `comms.invite_mail_opt_outs.reason`. */
export type InviteMailAction = "stop" | "wrong_recipient";

const KIND_BY_BYTE: ReadonlyMap<number, InviteMailKind> = new Map(
	(Object.entries(INVITE_MAIL_KINDS) as [InviteMailKind, number][]).map((
		[kind, byte],
	) => [byte, kind]),
);
// #endregion

// #region Token
const KEY_LABEL = "invite-mail-link-key:v1";
const MESSAGE_LABEL = "invite-mail-link:v1:";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Bytes Web Crypto accepts (an `ArrayBuffer`-backed view). */
type Bytes = Uint8Array<ArrayBuffer>;

function toBase64Url(bytes: Bytes): string {
	let binary = "";
	for (const b of bytes) binary += String.fromCharCode(b);
	return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Bytes | null {
	if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
	try {
		const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
		return Uint8Array.from(binary, (c) => c.charCodeAt(0));
	} catch {
		return null;
	}
}

async function hmac(key: Bytes, message: Bytes): Promise<Bytes> {
	const cryptoKey = await crypto.subtle.importKey(
		"raw",
		key,
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, message));
}

/** The link-signing key, or null while the dispatcher secret is not well formed. */
async function signingKey(secret: string | undefined): Promise<Bytes | null> {
	const trimmed = secret?.trim() ?? "";
	if (trimmed.length < 32) return null;
	const encoder = new TextEncoder();
	return await hmac(encoder.encode(trimmed), encoder.encode(KEY_LABEL));
}

function labelled(payload: Bytes): Bytes {
	const label = new TextEncoder().encode(MESSAGE_LABEL);
	const message = new Uint8Array(label.length + payload.length);
	message.set(label);
	message.set(payload, label.length);
	return message;
}

/** Whether links can be signed here at all: a sender asks this before it claims anything. */
export async function inviteMailLinksAvailable(
	secret: string | undefined = serverEnv().commsDispatchSecret,
): Promise<boolean> {
	return (await signingKey(secret)) !== null;
}

/** The token for one queue row, or null where none can be signed (no secret, a bad id). */
export async function signInviteMailToken(
	kind: InviteMailKind,
	mailId: string,
	secret: string | undefined = serverEnv().commsDispatchSecret,
): Promise<string | null> {
	const key = await signingKey(secret);
	if (!key || !UUID.test(mailId)) return null;
	const hex = mailId.replaceAll("-", "");
	const payload = new Uint8Array(17);
	payload[0] = INVITE_MAIL_KINDS[kind];
	for (let i = 0; i < 16; i++) payload[i + 1] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	return `${toBase64Url(payload)}.${toBase64Url(await hmac(key, labelled(payload)))}`;
}

/** The queue row a token names, or null for anything that is not a token this key signed. */
export async function verifyInviteMailToken(
	token: string | null | undefined,
	secret: string | undefined = serverEnv().commsDispatchSecret,
): Promise<{ kind: InviteMailKind; mailId: string } | null> {
	const [payloadPart, sigPart, ...rest] = (token ?? "").trim().split(".");
	if (!payloadPart || !sigPart || rest.length || payloadPart.length > 32 || sigPart.length > 64) {
		return null;
	}
	const payload = fromBase64Url(payloadPart);
	const sig = fromBase64Url(sigPart);
	const key = await signingKey(secret);
	if (!payload || payload.length !== 17 || !sig || !key) return null;
	const expected = await hmac(key, labelled(payload));
	if (sig.length !== expected.length) return null;
	let diff = 0;
	for (let i = 0; i < sig.length; i++) diff |= sig[i] ^ expected[i];
	if (diff !== 0) return null;
	const kind = KIND_BY_BYTE.get(payload[0]);
	if (!kind) return null;
	const hex = Array.from(payload.subarray(1), (b) => b.toString(16).padStart(2, "0")).join("");
	const mailId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${
		hex.slice(16, 20)
	}-${hex.slice(20)}`;
	return { kind, mailId };
}
// #endregion

// #region Links, headers and wording
/** The paths the two links and the one-click URL open. */
export const INVITE_MAIL_PATHS = {
	stop: "/mail/stop",
	wrongRecipient: "/mail/wrong-recipient",
	oneClick: "/api/comms/invite-mail",
} as const;

/** The three addresses one signed token opens. */
export interface InviteMailLinks {
	stop: string;
	wrongRecipient: string;
	oneClick: string;
}

function linkTo(appUrl: string, path: string, token: string): string {
	const url = new URL(path, new URL(appUrl).origin);
	url.searchParams.set("token", token);
	return url.href;
}

/** The links one token opens on the app's origin. */
export function inviteMailLinks(appUrl: string, token: string): InviteMailLinks {
	return {
		stop: linkTo(appUrl, INVITE_MAIL_PATHS.stop, token),
		wrongRecipient: linkTo(appUrl, INVITE_MAIL_PATHS.wrongRecipient, token),
		oneClick: linkTo(appUrl, INVITE_MAIL_PATHS.oneClick, token),
	};
}

/** The RFC 8058 pair, so a mail client offers its own one-click Unsubscribe for the stop. */
export function inviteMailHeaders(links: InviteMailLinks): Readonly<Record<string, string>> {
	return {
		"List-Unsubscribe": `<${links.oneClick}>`,
		"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
	};
}

/** What one invitation mail says about itself. */
export interface InviteMailWhy {
	/** Who caused the mail: the inviter's name, already made safe for mail (`fn_guest_safe_text`). */
	inviter: string;
	/** What they invited the reader to, as a phrase: `Brand refresh · Logo` or `a seat in …`. */
	what: string;
	links: InviteMailLinks;
}

/**
 * The closing block every invitation mail ends with: why it came, that no account exists, and the
 * two links. Fixed wording; the only text from a person is the inviter's name and what they named.
 */
export function inviteMailWhyLines({ inviter, what, links }: InviteMailWhy): string[] {
	return [
		"Why you're getting this",
		`${inviter} entered this address on Projective to invite you to ${what}. Projective has not made an account for you, and won't unless you sign up yourself.`,
		"",
		"Don't want invitation emails from Projective? Stop them for this address:",
		links.stop,
		"",
		`Not meant for you? Tell us. We'll withdraw the invitation, stop these emails and let ${inviter} know it reached the wrong person:`,
		links.wrongRecipient,
	];
}
// #endregion
