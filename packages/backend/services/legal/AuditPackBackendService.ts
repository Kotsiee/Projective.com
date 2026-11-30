import { auditPackLocation, BUCKETS } from "@projective/types/files";
import {
	type AuditPackAgreement,
	AuditPackAgreementSchema,
	type AuditPackClaim,
	AuditPackClaimSchema,
	AuditPackDownloadRowSchema,
	AuditPackEscrowSchema,
	type AuditPackExpiry,
	AuditPackExpirySchema,
	AuditPackInvoiceSchema,
	AuditPackPayoutSchema,
	AuditPackProjectPartSchema,
	AuditPackReceiptSchema,
	AuditPackRecordSchema,
	type AuditPackState,
	AuditPackStateRowSchema,
	type AuditPackSweep,
	type ProduceAuditPackInput,
	type RequestAuditPackInput,
} from "@projective/types/legal";
import type { z } from "zod";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { serverEnv } from "../../core/env.ts";
import { getServiceClient, getUserClient, isProjectsBackendLive } from "../../core/supabase.ts";
import { downloadObject, uploadObject } from "../../core/storage-signed.ts";
import { fetchStoredObject } from "../../core/storage-stream.ts";
import { deliveryHeaders } from "../catalogue/delivery.ts";
import type { StreamedAsset } from "../media/stream.ts";
import { parseSigningKey, type SigningKey } from "./transfer-record-signing.ts";
import { IpTransferDeedBackendService } from "./IpTransferDeedBackendService.ts";
import { buildAuditPack } from "./audit-pack-archive.ts";
import { auditPackFiles, type AuditPackParts, type RecordLinks } from "./audit-pack-contents.ts";
import { auditPackFailure, type RpcError } from "./audit-pack-refusals.ts";

/**
 * AuditPackBackendService — the FAT service behind a project's audit pack (LEGAL LG5, Decisions #530
 * (B), #646), on the data export's pattern (Decision #450).
 *
 * The person's doors ({@link state}, {@link request}, {@link download}) and the operator's
 * ({@link produce}) run definers bound to the caller's OWN access token, which resolve the person from
 * `auth.uid()` and enforce every rule: a party of that side, never a 13–17 account, a sign-in in the
 * last 10 minutes, one open pack per project, one a day; an operator only for a dispute, audited.
 * {@link sweep} is the scheduler's door: as the service role it reads each claimed pack's parts (the
 * database decides what each side may hold, part by part), writes the files, lists every one with its
 * SHA-256 in a manifest signed with the transfer records' key, zips it into the private `audit_packs`
 * bucket and settles the row, then removes archives past their 7 days. A download streams the archive
 * through the app; no storage link is minted or stored.
 *
 * Gated on `PROJECTS_BACKEND_LIVE`: with no database there is nothing truthful to answer, so every
 * method refuses with a 503. A guest is a 401.
 */

const BUCKET = "audit_packs" as const;
const PARTS = [
	"project",
	"records",
	"agreements",
	"invoices",
	"escrows",
	"receipts",
	"payouts",
] as const;

// #region Guards
function sessionToken(actor: ReadActor): string | ServiceResult<never> {
	if (!actor.userId) return fail(401, { message: "Sign in to request an audit pack." });
	if (!isProjectsBackendLive()) {
		return fail(503, { message: "Audit packs need the live database." });
	}
	if (!canReadLive(actor)) {
		return fail(401, { message: "Your session has expired. Please sign in again." });
	}
	return actor.accessToken;
}

function unreachable(error: unknown): ServiceResult<never> {
	return fail(503, {
		message: "We couldn't reach the server. Try again in a moment.",
		details: { reason: error instanceof Error ? error.message : String(error) },
	});
}

function malformed(): ServiceResult<never> {
	return fail(502, { message: "The server answered with an unreadable audit pack status." });
}

/** Call one of the person's doors under their session and read the state it answers. */
async function stateDoor(
	token: string,
	fn: string,
	args?: Record<string, unknown>,
): Promise<ServiceResult<AuditPackState>> {
	try {
		const res = await getUserClient(token).schema("projects").rpc(fn, args);
		if (res.error) return auditPackFailure(res.error as RpcError);
		const parsed = AuditPackStateRowSchema.safeParse(res.data);
		return parsed.success ? ok(parsed.data) : malformed();
	} catch (error) {
		return unreachable(error);
	}
}
// #endregion

// #region The job's steps
function service() {
	return getServiceClient().schema("projects");
}

async function rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
	const res = await service().rpc(fn, args);
	if (res.error) throw new Error(`projects.${fn}: ${res.error.message}`, { cause: res.error });
	return res.data;
}

/** Read one part of a building pack and hold it to its schema. */
async function part<T extends z.ZodTypeAny>(
	pack: string,
	name: (typeof PARTS)[number],
	schema: T,
): Promise<z.infer<T>> {
	return schema.parse(await rpc("collect_audit_pack", { p_pack: pack, p_part: name }));
}

/** Every part of a claimed pack, and the NDA document's stored bytes when the project names one. */
async function collect(claim: AuditPackClaim): Promise<AuditPackParts> {
	const project = await part(claim.id, "project", AuditPackProjectPartSchema);
	const parts: AuditPackParts = {
		project,
		records: await part(claim.id, "records", AuditPackRecordSchema.array()),
		agreements: (await part(
			claim.id,
			"agreements",
			AuditPackAgreementSchema.array(),
		)) as AuditPackAgreement[],
		invoices: await part(claim.id, "invoices", AuditPackInvoiceSchema.array()),
		escrows: await part(claim.id, "escrows", AuditPackEscrowSchema.array()),
		receipts: await part(claim.id, "receipts", AuditPackReceiptSchema.array()),
		payouts: await part(claim.id, "payouts", AuditPackPayoutSchema.array()),
		ndaBytes: null,
	};
	const doc = project.nda.document;
	if (doc?.stored && doc.bucket && doc.path) {
		const bytes = await downloadObject(doc.bucket, doc.path);
		if (!bytes) throw new Error(`The NDA document ${doc.id} could not be read from storage.`);
		if (bytes.byteLength !== doc.sizeBytes) {
			throw new Error(
				`The NDA document ${doc.id} read ${bytes.byteLength} bytes; the database holds ${doc.sizeBytes}.`,
			);
		}
		parts.ndaBytes = bytes;
	}
	return parts;
}

/** Build one claimed pack: its parts, its files, the signed ZIP, the upload, the settlement. */
async function build(
	claim: AuditPackClaim,
	key: SigningKey,
	recordLinks: RecordLinks,
	at: Date,
): Promise<"built" | "too_large" | "account_erased"> {
	const parts = await collect(claim);
	const files = auditPackFiles(parts, { generatedAt: at, recordLinks });
	const pack = await buildAuditPack({
		slug: claim.slug,
		side: claim.side,
		project: { slug: parts.project.slug, title: parts.project.title },
		requestedAt: claim.requested_at,
		generatedAt: at,
		files,
	}, key);
	if (pack.bytes.byteLength > BUCKETS[BUCKET].maxBytes) return "too_large";

	const { path } = auditPackLocation(claim.project_id, claim.id);
	const uploaded = await uploadObject(BUCKET, path, pack.bytes, "application/zip", {
		upsert: true,
	});
	if (!uploaded) throw new Error(`Storage refused the archive for pack ${claim.id}.`);

	const settled = await rpc("complete_audit_pack", {
		p_pack: claim.id,
		p_path: path,
		p_bytes: pack.bytes.byteLength,
		p_file_count: pack.fileCount,
		p_manifest_sha256: pack.manifestSha256,
		p_key_id: key.keyId,
		p_public_key: key.publicKey,
	});
	if (settled !== true) {
		await removeArchive(path);
		return "account_erased";
	}
	return "built";
}

/** Remove one archive. Throws when storage refuses, so the row is not marked expired over live bytes. */
async function removeArchive(path: string): Promise<void> {
	const { error } = await getServiceClient().storage.from(BUCKET).remove([path]);
	if (error) {
		throw new Error(`Storage refused to remove ${path}: ${error.message}`, { cause: error });
	}
}
// #endregion

export class AuditPackBackendService {
	// #region The person's doors
	/** The projects the caller may request a pack for, their packs, and whether their sign-in is fresh. */
	static async state(actor: ReadActor): Promise<ServiceResult<AuditPackState>> {
		const token = sessionToken(actor);
		if (typeof token !== "string") return token;
		return await stateDoor(token, "get_audit_packs");
	}

	/** File a request for a pack of one project, as one side. Answers the state afterwards. */
	static async request(
		actor: ReadActor,
		input: RequestAuditPackInput,
	): Promise<ServiceResult<AuditPackState>> {
		const token = sessionToken(actor);
		if (typeof token !== "string") return token;
		const result = await stateDoor(token, "request_audit_pack", {
			p_project: input.project,
			p_side: input.side,
		});
		return result.ok && result.data
			? ok(result.data, {
				message: "We're preparing your pack. We'll let you know here when it's ready.",
			})
			: result;
	}

	/**
	 * An operator's pack for a dispute (Decision #530 (B)): the door refuses anyone `security.is_admin()`
	 * does not name and records the dispute, the side, the payee and the reason in the audit log.
	 */
	static async produce(
		actor: ReadActor,
		input: ProduceAuditPackInput,
	): Promise<ServiceResult<AuditPackState>> {
		const token = sessionToken(actor);
		if (typeof token !== "string") return token;
		const result = await stateDoor(token, "produce_audit_pack", {
			p_dispute: input.dispute,
			p_side: input.side,
			p_payee: input.payee ?? null,
			p_reason: input.reason,
		});
		return result.ok && result.data
			? ok(result.data, { message: "The pack is being prepared. It will be in your audit packs." })
			: result;
	}

	/**
	 * One ready pack the caller requested, streamed through the app as an attachment, so no signed URL
	 * reaches the browser (`ASSET_DELIVERY_ARCHITECTURE.md` invariant 2). The pack is found under the
	 * caller's own JWT (`projects.get_audit_pack_download`, which also checks they are still its party),
	 * at the path the completion door enforced, so no client-supplied path is ever read. Anything else
	 * is one 404.
	 */
	static async download(
		actor: ReadActor,
		slug: string,
		signal?: AbortSignal,
	): Promise<ServiceResult<StreamedAsset>> {
		const token = sessionToken(actor);
		if (typeof token !== "string") return token;
		try {
			const res = await getUserClient(token).schema("projects").rpc("get_audit_pack_download", {
				p_pack: slug,
			});
			if (res.error) return auditPackFailure(res.error as RpcError);
			if (res.data === null) {
				return fail(404, {
					message: "There's no pack of yours ready at that address. Request a new one.",
				});
			}
			const row = AuditPackDownloadRowSchema.safeParse(res.data);
			if (!row.success) return malformed();
			const upstream = await fetchStoredObject(BUCKET, row.data.storage_path, {
				method: "GET",
				signal,
			});
			if (upstream.status !== 200 || !upstream.body) {
				await upstream.body?.cancel();
				return upstream.status >= 500
					? unreachable(new Error(`storage answered ${upstream.status}`))
					: fail(404, { message: "Your pack couldn't be found. Request a new one." });
			}
			const headers = deliveryHeaders({
				name: `projective-audit-pack-${row.data.project_slug}-${row.data.slug}.zip`,
				mime: "application/zip",
			});
			const length = upstream.headers.get("content-length");
			if (length) headers.set("content-length", length);
			return ok({ status: 200, headers, body: upstream.body });
		} catch (error) {
			return unreachable(error);
		}
	}
	// #endregion

	// #region Scheduler
	/** Whether a request carries the legal jobs' bearer (`LEGAL_CRON_SECRET`), shared with LG4's. */
	static isCronAuthorised(authorization: string | null): boolean {
		return IpTransferDeedBackendService.isCronAuthorised(authorization);
	}

	/**
	 * One run of the `legal-audit-packs` job: build up to `limit` claimed packs, then remove every archive
	 * past its expiry. Without `LEGAL_DEED_SIGNING_KEY` it claims nothing (a pack is never unsigned) and
	 * reports `signing_key_missing`, but still removes expired archives. A build that throws is handed
	 * back for a retry (failing for good on its third attempt) and logged with its cause; it never stops
	 * the rest of the run. `recordLinks` names where each record's PDF sends a reader to check it.
	 */
	static async sweep(
		limit: number,
		recordLinks: RecordLinks,
		now: () => Date = () => new Date(),
	): Promise<ServiceResult<AuditPackSweep>> {
		if (!isProjectsBackendLive()) {
			return fail(503, { message: "The audit pack job can't run in this environment." });
		}
		const tally: AuditPackSweep = { built: 0, retried: 0, failed: 0, expired: 0 };
		const key = await parseSigningKey(serverEnv().legalDeedSigningKey);
		if (!key) tally.skipped = "signing_key_missing";

		let claims: AuditPackClaim[] = [];
		if (key) {
			try {
				claims = AuditPackClaimSchema.array().parse(
					await rpc("claim_audit_packs", { p_limit: limit }),
				);
			} catch (error) {
				return unreachable(error);
			}
		}
		for (const claim of claims) {
			try {
				const outcome = await build(claim, key!, recordLinks, now());
				if (outcome === "built") tally.built += 1;
				else if (outcome === "too_large") {
					await rpc("release_audit_pack", { p_pack: claim.id, p_reason: "too_large" });
					tally.failed += 1;
				}
			} catch (error) {
				console.error("[legal:audit-packs:build]", claim.id, error);
				try {
					const next = await rpc("release_audit_pack", {
						p_pack: claim.id,
						p_reason: "build_failed",
					});
					if (next === "pending") tally.retried += 1;
					else tally.failed += 1;
				} catch (releaseError) {
					console.error("[legal:audit-packs:release]", claim.id, releaseError);
				}
			}
		}

		let expiries: AuditPackExpiry[];
		try {
			expiries = AuditPackExpirySchema.array().parse(
				await rpc("due_audit_pack_expiries", { p_limit: 50 }),
			);
		} catch (error) {
			return unreachable(error);
		}
		for (const expiry of expiries) {
			try {
				await removeArchive(expiry.storage_path);
				if (await rpc("expire_audit_pack", { p_pack: expiry.id }) === true) tally.expired += 1;
			} catch (error) {
				console.error("[legal:audit-packs:expire]", expiry.id, error);
			}
		}
		return ok(tally);
	}
	// #endregion
}
