import { createHash } from "node:crypto";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import type { ReadActor } from "../read-actor.ts";
import { serverEnv } from "../../core/env.ts";
import { isBearerAuthorised } from "../../core/bearer.ts";
import {
	getAnonClient,
	getServiceClient,
	getUserClient,
	isProjectsBackendLive,
} from "../../core/supabase.ts";
import { fetchStoredObject } from "../../core/storage-stream.ts";
import {
	type SignedTransferRecord,
	type TransferCheckAnswer,
	TransferCheckAnswerSchema,
	type TransferCheckQuery,
	type TransferKey,
	TransferKeySchema,
	type TransferRecordPayload,
	TransferRecordPayloadSchema,
	type TransferRecordView,
} from "@projective/types/legal";
import {
	canonicalJson,
	parseSigningKey,
	sha256Hex,
	type SigningKey,
	signText,
} from "./transfer-record-signing.ts";
import {
	buildTransferPayload,
	type ClaimedFile,
	type IssuedRecordRow,
	type TransferFacts,
	transferRecordView,
} from "./transfer-record-payload.ts";
import { type TransferPdfLinks, transferRecordPdf } from "./transfer-record-pdf.ts";

/**
 * IpTransferDeedBackendService — the signed transfer record issued once a ticket escrow's money has
 * finally cleared to its payee (LEGAL_COMPLIANCE LG4, Decisions #530, #643). The database decides when
 * a record is due (`projects.fn_record_ip_transfer_request`, called by the two money doors in
 * `00001240`) and what it states (`projects.fn_ip_deed_facts`); this service does what the database
 * cannot: it reads every delivered file's stored bytes and hashes them on the server, signs the
 * payload's RFC 8785 canonical JSON with the platform's Ed25519 key (`LEGAL_DEED_SIGNING_KEY`), and
 * hands the result to `projects.issue_ip_transfer_deed`, which checks it against the database and
 * writes it once. It also serves a party's records (under RLS, through their own session), a record's
 * PDF and signed JSON, the public check, which names no party, and the published keys.
 *
 * "Deed" in code; every reader-facing word is "Transfer record" until counsel rules (#530 (d)).
 */

// #region Shapes
/** What one run of the `legal-issue-deeds` job did. */
export interface DeedSweep {
	claimed: number;
	issued: number;
	failed: number;
	/** Set when nothing could run: `signing_key_missing` while `LEGAL_DEED_SIGNING_KEY` is unset. */
	skipped?: "signing_key_missing";
}

/** A record's PDF, ready to answer as a download. */
export interface TransferRecordPdf {
	bytes: Uint8Array<ArrayBuffer>;
	filename: string;
	etag: string;
}

/** The columns a party's list reads. */
const LIST_COLUMNS =
	"slug, issued_at, ip_mode, portfolio_rights, document_version, payload_canonical, payload_sha256, key_id, assignor_user_id, assignor_team_id, assignee_user_id, assignee_business_id";
// #endregion

// #region Hashing stored bytes
/**
 * The SHA-256 of one stored file's bytes, read from storage as the service role and streamed through
 * the hash, never buffered whole. Throws when storage does not answer 200 or the byte count is not
 * the size the database holds, so a record never names a hash of anything but the whole object.
 */
async function hashStoredFile(file: ClaimedFile): Promise<string> {
	if (!file.bucket || !file.path) throw new Error(`file ${file.id} has no storage address`);
	const res = await fetchStoredObject(file.bucket, file.path, { method: "GET" });
	if (res.status !== 200 || !res.body) {
		await res.body?.cancel();
		throw new Error(`storage answered ${res.status} for file ${file.id}`);
	}
	const hash = createHash("sha256");
	let bytes = 0;
	const reader = res.body.getReader();
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		bytes += value.byteLength;
		hash.update(value);
	}
	if (bytes !== file.sizeBytes) {
		throw new Error(`file ${file.id} read ${bytes} bytes; the database holds ${file.sizeBytes}`);
	}
	return hash.digest("hex");
}
// #endregion

// #region The service
export class IpTransferDeedBackendService {
	/** Whether a request carries the scheduler's bearer for the legal jobs (`LEGAL_CRON_SECRET`). */
	static isCronAuthorised(authorization: string | null): boolean {
		return isBearerAuthorised(authorization, serverEnv().legalCronSecret);
	}

	/**
	 * Issue up to `limit` requested records (the `legal-issue-deeds` job). Without a signing key it
	 * claims nothing and reports `signing_key_missing`. Each claimed request is hashed, built, signed
	 * and issued whole; a file that cannot be read or a refusal from the issue door leaves the request
	 * `requested` with its error and a backoff (`projects.fail_ip_transfer_deed`), so it retries and
	 * never issues part of a manifest. Idempotent: the door issues a request once.
	 */
	static async sweep(
		limit = 10,
		now: () => Date = () => new Date(),
	): Promise<ServiceResult<DeedSweep>> {
		if (!isProjectsBackendLive()) {
			return fail(503, { message: "Transfer records need the live database." });
		}
		const key = await parseSigningKey(serverEnv().legalDeedSigningKey);
		if (!key) return ok({ claimed: 0, issued: 0, failed: 0, skipped: "signing_key_missing" });
		try {
			const db = getServiceClient().schema("projects");
			const { data, error } = await db.rpc("claim_ip_transfer_requests", { p_limit: limit });
			if (error) {
				console.error("[legal:deeds] claim failed:", error.message);
				return fail(502, { message: "The transfer requests couldn't be claimed." });
			}
			const claimed = (data ?? []) as TransferFacts[];
			let issued = 0;
			let failed = 0;
			for (const facts of claimed) {
				const outcome = await IpTransferDeedBackendService.issueOne(facts, key, now());
				if (outcome === "issued") {
					issued++;
					continue;
				}
				failed++;
				const { error: failError } = await db.rpc("fail_ip_transfer_deed", {
					p_deed: facts.deedId,
					p_error: outcome,
				});
				if (failError) {
					console.error("[legal:deeds] could not record a failure:", failError.message);
				}
			}
			return ok({ claimed: claimed.length, issued, failed });
		} catch (error) {
			console.error("[legal:deeds]", error instanceof Error ? error.message : error);
			return fail(503, { message: "We couldn't reach the database just now." });
		}
	}

	/** Hash, build, sign and issue one claimed request: `issued`, or why it was not. */
	private static async issueOne(facts: TransferFacts, key: SigningKey, at: Date): Promise<string> {
		const hashes = new Map<string, string>();
		try {
			for (const file of facts.files) {
				if (file.stored) hashes.set(file.id, await hashStoredFile(file));
			}
		} catch (error) {
			return `hash_failed: ${error instanceof Error ? error.message : String(error)}`;
		}
		let payloadText: string;
		try {
			const payload = buildTransferPayload(facts, {
				keyId: key.keyId,
				issuedAt: at.toISOString(),
				fileHashes: hashes,
			});
			payloadText = canonicalJson(payload);
		} catch (error) {
			return `payload_failed: ${error instanceof Error ? error.message : String(error)}`;
		}
		const sha256 = await sha256Hex(payloadText);
		const signature = await signText(payloadText, key);
		const { data, error } = await getServiceClient().schema("projects").rpc(
			"issue_ip_transfer_deed",
			{
				p_deed: facts.deedId,
				p_payload: payloadText,
				p_sha256: sha256,
				p_signature: signature,
				p_key_id: key.keyId,
				p_public_key: key.publicKey,
			},
		);
		if (error) return `issue_failed: ${error.message}`;
		const answer = data as { issued?: boolean; reason?: string } | null;
		return answer?.issued ? "issued" : `refused: ${answer?.reason ?? "unknown"}`;
	}

	/**
	 * The issued records `actor` is party to, newest first, read through their own session so RLS
	 * decides (`projects.fn_ip_deed_reader`: the paid or paying person, or a workspace manager; never a
	 * 13–17 account). 401 with no session; 503 without the live database.
	 */
	static async listForViewer(
		actor: ReadActor,
		opts: { limit?: number } = {},
	): Promise<ServiceResult<TransferRecordView[]>> {
		if (!isProjectsBackendLive()) {
			return fail(503, { message: "Transfer records need the live database." });
		}
		if (!actor.accessToken) return fail(401, { message: "Sign in to continue." });
		try {
			const { data, error } = await getUserClient(actor.accessToken).schema("projects")
				.from("ip_transfer_deeds")
				.select(LIST_COLUMNS)
				.eq("state", "issued")
				.order("issued_at", { ascending: false })
				.limit(Math.min(Math.max(opts.limit ?? 100, 1), 200));
			if (error) {
				console.error("[legal:deeds] list failed:", error.message);
				return fail(502, { message: "Your transfer records couldn't be read just now." });
			}
			const views = ((data ?? []) as IssuedRecordRow[])
				.map((row) => transferRecordView(row, actor.userId))
				.filter((v): v is TransferRecordView => v !== null);
			return ok(views);
		} catch (error) {
			console.error("[legal:deeds]", error instanceof Error ? error.message : error);
			return fail(503, { message: "We couldn't reach the database just now." });
		}
	}

	/**
	 * One record `actor` is party to, as signed: the exact payload text, its hash, the signature, the
	 * key id and the public key, for a party to check it themselves. 404 when it is not theirs, as for
	 * a record that does not exist.
	 */
	static async signedRecord(
		actor: ReadActor,
		slug: string,
	): Promise<ServiceResult<SignedTransferRecord>> {
		if (!isProjectsBackendLive()) {
			return fail(503, { message: "Transfer records need the live database." });
		}
		if (!actor.accessToken) return fail(401, { message: "Sign in to continue." });
		try {
			const { data, error } = await getUserClient(actor.accessToken).schema("projects")
				.from("ip_transfer_deeds")
				.select("slug, payload_canonical, payload_sha256, signature, key_id, public_key")
				.eq("slug", slug)
				.eq("state", "issued")
				.maybeSingle();
			if (error) {
				console.error("[legal:deeds] read failed:", error.message);
				return fail(502, { message: "That record couldn't be read just now." });
			}
			if (!data) return fail(404, { message: "No transfer record of yours has that address." });
			const row = data as Record<string, string>;
			return ok({
				slug: row.slug,
				payload: row.payload_canonical,
				sha256: row.payload_sha256,
				signature: row.signature,
				keyId: row.key_id,
				publicKey: row.public_key,
				algorithm: "Ed25519",
				canonicalization: "RFC 8785",
			});
		} catch (error) {
			console.error("[legal:deeds]", error instanceof Error ? error.message : error);
			return fail(503, { message: "We couldn't reach the database just now." });
		}
	}

	/** One record `actor` is party to, as a PDF (`transfer-record-pdf.ts`), with an ETag of its hash. */
	static async recordPdf(
		actor: ReadActor,
		slug: string,
		links: (signed: SignedTransferRecord, payload: TransferRecordPayload) => TransferPdfLinks,
	): Promise<ServiceResult<TransferRecordPdf>> {
		const signed = await IpTransferDeedBackendService.signedRecord(actor, slug);
		if (!signed.ok || !signed.data) return signed as ServiceResult<never>;
		const parsed = TransferRecordPayloadSchema.safeParse(JSON.parse(signed.data.payload));
		if (!parsed.success) return fail(500, { message: "That record couldn't be read." });
		const pdf = transferRecordPdf(parsed.data, signed.data, links(signed.data, parsed.data));
		return ok({ ...pdf, etag: `"${signed.data.sha256.slice(0, 32)}"` });
	}

	/**
	 * The public check (Decision #530 (e)): whether `record` is an issued record whose payload hashes to
	 * `sha256`, and when it was issued. It names no party, project or file. Open to anyone.
	 */
	static async check(query: TransferCheckQuery): Promise<ServiceResult<TransferCheckAnswer>> {
		if (!isProjectsBackendLive()) {
			return fail(503, { message: "The check needs the live database." });
		}
		try {
			const { data, error } = await getAnonClient().schema("projects").rpc(
				"verify_ip_transfer_deed",
				{
					p_slug: query.record,
					p_sha256: query.sha256,
				},
			);
			if (error) {
				console.error("[legal:deeds] check failed:", error.message);
				return fail(502, { message: "The check couldn't run just now." });
			}
			const parsed = TransferCheckAnswerSchema.safeParse(data);
			return parsed.success ? ok(parsed.data) : ok({ valid: false });
		} catch (error) {
			console.error("[legal:deeds]", error instanceof Error ? error.message : error);
			return fail(503, { message: "We couldn't reach the database just now." });
		}
	}

	/**
	 * Every key a record has been signed with, and the key the platform signs with now (`current`), so
	 * a record keeps verifying after the key is rotated. Public halves only. Open to anyone.
	 */
	static async publicKeys(): Promise<ServiceResult<TransferKey[]>> {
		const current = await parseSigningKey(serverEnv().legalDeedSigningKey);
		const keys = new Map<string, TransferKey>();
		if (isProjectsBackendLive()) {
			try {
				const { data, error } = await getAnonClient().schema("projects").rpc("list_ip_deed_keys");
				if (error) console.error("[legal:deeds] key list failed:", error.message);
				for (const k of (data ?? []) as Array<Record<string, string | null>>) {
					const parsed = TransferKeySchema.safeParse({
						keyId: k.keyId,
						publicKey: k.publicKey,
						algorithm: "Ed25519",
						current: false,
						firstUsed: k.firstUsed,
						lastUsed: k.lastUsed,
					});
					if (parsed.success) {
						keys.set(`${parsed.data.keyId}:${parsed.data.publicKey}`, parsed.data);
					}
				}
			} catch (error) {
				console.error("[legal:deeds]", error instanceof Error ? error.message : error);
			}
		}
		if (current) {
			const at = `${current.keyId}:${current.publicKey}`;
			const known = keys.get(at);
			keys.set(at, {
				keyId: current.keyId,
				publicKey: current.publicKey,
				algorithm: "Ed25519",
				current: true,
				firstUsed: known?.firstUsed ?? null,
				lastUsed: known?.lastUsed ?? null,
			});
		}
		return ok([...keys.values()]);
	}
}
// #endregion
