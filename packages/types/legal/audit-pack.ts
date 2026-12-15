/**
 * legal/audit-pack — a project's audit pack (LEGAL_COMPLIANCE LG5, Decisions #530 (B), #646): the rows
 * of `projects.audit_packs`, what the person's and the operator's doors answer, the parts the build job
 * reads (`projects.collect_audit_pack`), and the pack's signed manifest. Zero drift with
 * `00000017_tables_finance.sql` is enforced by `audit-pack.contract.test.ts`.
 *
 * Who gets which (Decision #530 (B), ruled A): the client party gets the whole project, with every
 * invoice that carries a line for its escrows, whole; a payee gets their own transfer records, the
 * agreements they accepted and a statement of their own payouts, never a client invoice or another
 * payee's payout. The database decides it part by part; nothing here widens it.
 *
 * @module
 */
import { z } from "zod";
import { Sha256HexSchema, TransferPartySchema } from "./transfer-record.ts";

// #region Policy and vocabularies
/** The rules the request door enforces (`00001181`), mirrored for the copy that states them. */
export const AUDIT_PACK_POLICY = {
	/** A request needs a sign-in this recent. */
	recentSignInMinutes: 10,
	/** How long a built pack can be downloaded. */
	linkDays: 7,
	/** Build attempts before a pack fails for good. */
	maxAttempts: 3,
	/** The longest reason an operator may give. */
	reasonMaxLength: 500,
} as const;

/** Which side of the project a pack is for. */
export const AUDIT_PACK_SIDES = ["client", "payee"] as const;
export const AuditPackSideSchema = z.enum(AUDIT_PACK_SIDES);
export type AuditPackSide = z.infer<typeof AuditPackSideSchema>;

/** The pack's lifecycle (PRODUCT_MANAGEMENT.md §3.13). */
export const AUDIT_PACK_STATUSES = ["pending", "building", "ready", "expired", "failed"] as const;
export const AuditPackStatusSchema = z.enum(AUDIT_PACK_STATUSES);
export type AuditPackStatus = z.infer<typeof AuditPackStatusSchema>;

/** Why a pack failed for good. */
export const AUDIT_PACK_FAILURES = ["build_failed", "too_large", "account_erased"] as const;
export const AuditPackFailureSchema = z.enum(AUDIT_PACK_FAILURES);
export type AuditPackFailure = z.infer<typeof AuditPackFailureSchema>;

/** A pack's address: `apk-` and ten symbols of the slug alphabet (Decision #88). */
export const AuditPackSlugSchema = z.string().regex(/^apk-[23456789abcdefghjkmnopqrstuvwxyz]{10}$/);

/** A project's address, as the request names it. */
export const ProjectSlugSchema = z.string().regex(/^prj-[23456789abcdefghjkmnopqrstuvwxyz]{10}$/);

/** What the request and operator doors refuse with (the exception message). */
export const AUDIT_PACK_REFUSALS = [
	"side_invalid",
	"minor_refused",
	"not_party",
	"account_closing",
	"already_pending",
	"rate_limited",
	"reauth_required",
	"not_operator",
	"reason_required",
	"dispute_unknown",
] as const;
export type AuditPackRefusal = (typeof AUDIT_PACK_REFUSALS)[number];

/** Whether a door's exception message is one of {@link AUDIT_PACK_REFUSALS}. */
export function isAuditPackRefusal(message: string): message is AuditPackRefusal {
	return (AUDIT_PACK_REFUSALS as readonly string[]).includes(message);
}
// #endregion

// #region The row
/** One row of `projects.audit_packs`, every column (camelCase). */
export const AuditPackRowSchema = z.object({
	id: z.string().uuid(),
	slug: AuditPackSlugSchema,
	projectId: z.string().uuid(),
	side: AuditPackSideSchema,
	subjectUserId: z.string().uuid().nullable(),
	requestedBy: z.string().uuid(),
	disputeId: z.string().uuid().nullable(),
	operatorReason: z.string().nullable(),
	status: AuditPackStatusSchema,
	requestedAt: z.string(),
	startedAt: z.string().nullable(),
	attempts: z.number().int().min(0),
	readyAt: z.string().nullable(),
	expiresAt: z.string().nullable(),
	expiredAt: z.string().nullable(),
	failedAt: z.string().nullable(),
	failureReason: AuditPackFailureSchema.nullable(),
	storagePath: z.string().nullable(),
	byteSize: z.number().int().min(0).nullable(),
	fileCount: z.number().int().min(0).nullable(),
	manifestSha256: Sha256HexSchema.nullable(),
	keyId: z.string().nullable(),
	publicKey: z.string().nullable(),
});
export type AuditPackRow = z.infer<typeof AuditPackRowSchema>;
// #endregion

// #region The person's view (`projects.get_audit_packs`)
/** A project the person may request a pack for. */
export interface AuditPackProject {
	slug: string;
	title: string;
	/** The sides the person is: the client party, a payee, or both. */
	sides: AuditPackSide[];
	/** Whether one of their packs for it is being prepared. */
	open: boolean;
	/** When the next may be filed, while the one-a-day limit holds; otherwise `null`. */
	nextRequestAt: string | null;
}

/** One of the person's packs, newest first. A ready pack past its expiry reads `expired`. */
export interface AuditPackSummary {
	slug: string;
	projectSlug: string;
	projectTitle: string;
	side: AuditPackSide;
	status: AuditPackStatus;
	requestedAt: string;
	readyAt: string | null;
	expiresAt: string | null;
	byteSize: number | null;
	fileCount: number | null;
	manifestSha256: string | null;
	failureReason: AuditPackFailure | null;
	/** An operator's pack, produced for a dispute. */
	forDispute: boolean;
}

/** Where the person stands. A 13–17 account (`minor`) is offered nothing. */
export interface AuditPackState {
	minor: boolean;
	projects: AuditPackProject[];
	packs: AuditPackSummary[];
	signInFresh: boolean;
	accountClosing: boolean;
}

/** `projects.get_audit_packs()` / `request_audit_pack` / `produce_audit_pack` as stored (snake_case). */
export const AuditPackStateRowSchema = z
	.object({
		minor: z.boolean(),
		projects: z.array(z.object({
			slug: z.string(),
			title: z.string(),
			sides: z.array(AuditPackSideSchema),
			open: z.boolean(),
			next_request_at: z.string().nullable(),
		})),
		packs: z.array(z.object({
			slug: AuditPackSlugSchema,
			project_slug: z.string(),
			project_title: z.string(),
			side: AuditPackSideSchema,
			status: AuditPackStatusSchema,
			requested_at: z.string(),
			ready_at: z.string().nullable(),
			expires_at: z.string().nullable(),
			byte_size: z.number().int().nullable(),
			file_count: z.number().int().nullable(),
			manifest_sha256: z.string().nullable(),
			failure_reason: AuditPackFailureSchema.nullable(),
			for_dispute: z.boolean(),
		})),
		sign_in_fresh: z.boolean(),
		account_closing: z.boolean(),
	})
	.transform((row): AuditPackState => ({
		minor: row.minor,
		projects: row.projects.map((p) => ({
			slug: p.slug,
			title: p.title,
			sides: p.sides,
			open: p.open,
			nextRequestAt: p.next_request_at,
		})),
		packs: row.packs.map((k) => ({
			slug: k.slug,
			projectSlug: k.project_slug,
			projectTitle: k.project_title,
			side: k.side,
			status: k.status,
			requestedAt: k.requested_at,
			readyAt: k.ready_at,
			expiresAt: k.expires_at,
			byteSize: k.byte_size,
			fileCount: k.file_count,
			manifestSha256: k.manifest_sha256,
			failureReason: k.failure_reason,
			forDispute: k.for_dispute,
		})),
		signInFresh: row.sign_in_fresh,
		accountClosing: row.account_closing,
	}));

/** The person's request: a project by its address, and the side. */
export const RequestAuditPackInputSchema = z.object({
	project: ProjectSlugSchema,
	side: AuditPackSideSchema,
});
export type RequestAuditPackInput = z.infer<typeof RequestAuditPackInputSchema>;

/** An operator's request: the dispute, the side, the payee for a payee's pack, and why. */
export const ProduceAuditPackInputSchema = z
	.object({
		dispute: z.string().uuid(),
		side: AuditPackSideSchema,
		payee: z.string().trim().min(1).max(64).optional(),
		reason: z.string().trim().min(1).max(AUDIT_PACK_POLICY.reasonMaxLength),
	})
	.refine((v) => v.side === "client" || v.payee !== undefined, {
		message: "A payee's pack names the payee.",
		path: ["payee"],
	});
export type ProduceAuditPackInput = z.infer<typeof ProduceAuditPackInputSchema>;

/** `projects.get_audit_pack_download(slug)`: the pack the caller may download now. */
export const AuditPackDownloadRowSchema = z.object({
	slug: AuditPackSlugSchema,
	storage_path: z.string(),
	byte_size: z.number().int().min(0),
	ready_at: z.string(),
	project_slug: z.string(),
	side: AuditPackSideSchema,
});
export type AuditPackDownloadRow = z.infer<typeof AuditPackDownloadRowSchema>;
// #endregion

// #region The job's view
/** One pack the job claimed (`projects.claim_audit_packs`). */
export const AuditPackClaimSchema = z.object({
	id: z.string().uuid(),
	slug: AuditPackSlugSchema,
	project_id: z.string().uuid(),
	side: AuditPackSideSchema,
	attempts: z.number().int().min(1),
	requested_at: z.string(),
});
export type AuditPackClaim = z.infer<typeof AuditPackClaimSchema>;

/** One ready pack past its expiry (`projects.due_audit_pack_expiries`). */
export const AuditPackExpirySchema = z.object({ id: z.string().uuid(), storage_path: z.string() });
export type AuditPackExpiry = z.infer<typeof AuditPackExpirySchema>;

/** What one run of the `legal-audit-packs` job did. */
export interface AuditPackSweep {
	built: number;
	retried: number;
	failed: number;
	expired: number;
	/** Set when nothing could be built: `signing_key_missing` while `LEGAL_DEED_SIGNING_KEY` is unset. */
	skipped?: "signing_key_missing";
}

const Party = TransferPartySchema.nullable();
const Money = z.number().int();

/** `project`: the project, its IP setting and NDA, and the pack's own facts. */
export const AuditPackProjectPartSchema = z.object({
	slug: z.string(),
	title: z.string(),
	format: z.string().nullable(),
	status: z.string(),
	createdAt: z.string(),
	clientPerson: Party,
	clientBusiness: Party,
	ip: z.object({
		mode: z.string(),
		portfolioRights: z.string(),
		stages: z.array(
			z.object({ name: z.string(), override: z.string().nullable(), effective: z.string() }),
		),
	}),
	nda: z.object({
		required: z.boolean(),
		source: z.string(),
		document: z.object({
			id: z.string().uuid(),
			name: z.string(),
			mime: z.string(),
			sizeBytes: z.number().int().min(0),
			stored: z.boolean(),
			bucket: z.string().nullable(),
			path: z.string().nullable(),
		}).nullable(),
	}),
	pack: z.object({
		slug: AuditPackSlugSchema,
		side: AuditPackSideSchema,
		requestedAt: z.string(),
		requestedBy: Party,
		subject: Party,
		dispute: z.object({ id: z.string().uuid(), reason: z.string() }).nullable(),
	}),
});
export type AuditPackProjectPart = z.infer<typeof AuditPackProjectPartSchema>;

/** `records`: each issued transfer record, as signed. */
export const AuditPackRecordSchema = z.object({
	slug: z.string(),
	issuedAt: z.string(),
	payload: z.string(),
	sha256: Sha256HexSchema,
	signature: z.string(),
	keyId: z.string(),
	publicKey: z.string(),
});
export type AuditPackRecord = z.infer<typeof AuditPackRecordSchema>;

/** `agreements`: each party's acceptances of the platform's documents. */
export const AuditPackAgreementSchema = z.object({
	party: Party,
	roles: z.array(AuditPackSideSchema),
	acceptances: z.array(z.object({
		id: z.string().uuid(),
		document: z.string(),
		version: z.string(),
		surface: z.string(),
		acceptedAt: z.string(),
		effectiveDate: z.string().nullable(),
	})),
});
export type AuditPackAgreement = z.infer<typeof AuditPackAgreementSchema>;

/**
 * `invoices`: each invoice whole, its row and its lines as stored (snake_case, so the one invoice
 * renderer reads them), a line marked `on_project` when it is for one of the project's escrows.
 */
export const AuditPackInvoiceSchema = z.object({
	invoice: z.record(z.string(), z.unknown()).and(z.object({ id: z.string().uuid() })),
	issuedTo: Party,
	lines: z.array(z.record(z.string(), z.unknown()).and(z.object({ on_project: z.boolean() }))),
});
export type AuditPackInvoice = z.infer<typeof AuditPackInvoiceSchema>;

/** `escrows`: every escrow held on the project. */
export const AuditPackEscrowSchema = z.object({
	id: z.string().uuid(),
	ticket: z.object({ slug: z.string(), title: z.string() }).nullable(),
	stage: z.string(),
	payer: Party,
	payee: Party,
	amountCents: Money,
	platformFeeCents: Money,
	clientFeeCents: Money,
	deadlineBonusCents: Money,
	currency: z.string(),
	status: z.string(),
	createdAt: z.string(),
	releasedAt: z.string().nullable(),
});
export type AuditPackEscrow = z.infer<typeof AuditPackEscrowSchema>;

/** `receipts`: each card payment that funded the project's escrows. */
export const AuditPackReceiptSchema = z.object({
	id: z.string().uuid(),
	stage: z.string(),
	amountCents: Money,
	receivedCents: Money.nullable(),
	refundedCents: Money,
	currency: z.string(),
	status: z.string(),
	paidAt: z.string().nullable(),
	createdAt: z.string(),
	escrowIds: z.array(z.string().uuid()),
});
export type AuditPackReceipt = z.infer<typeof AuditPackReceiptSchema>;

/** `payouts`: a payee's own clearing rows on the project's escrows. */
export const AuditPackPayoutSchema = z.object({
	id: z.string().uuid(),
	escrowId: z.string().uuid(),
	ticket: z.object({ slug: z.string(), title: z.string() }).nullable(),
	stage: z.string(),
	wallet: Party,
	reason: z.string(),
	amountCents: Money,
	recoveredCents: Money,
	currency: z.string(),
	state: z.string(),
	releasedAt: z.string(),
	availableAt: z.string(),
	clearedAt: z.string().nullable(),
});
export type AuditPackPayout = z.infer<typeof AuditPackPayoutSchema>;
// #endregion

// #region The signed manifest
/** The `type` every pack's manifest carries. */
export const AUDIT_PACK_TYPE = "projective.audit-pack";
/** The manifest's own format version. */
export const AUDIT_PACK_FORMAT = 1;

/** One file of the pack, as the manifest lists it. */
export const AuditPackFileSchema = z.object({
	path: z.string().min(1),
	sha256: Sha256HexSchema,
	bytes: z.number().int().min(0),
});
export type AuditPackFile = z.infer<typeof AuditPackFileSchema>;

/**
 * The pack's `manifest.json`: written as its RFC 8785 canonical JSON, so the file's bytes are exactly
 * what `signature.json` signs. Lists every other file of the ZIP with its SHA-256 and size.
 */
export const AuditPackManifestSchema = z.object({
	type: z.literal(AUDIT_PACK_TYPE),
	version: z.literal(AUDIT_PACK_FORMAT),
	slug: AuditPackSlugSchema,
	side: AuditPackSideSchema,
	project: z.object({ slug: z.string(), title: z.string() }),
	requestedAt: z.string(),
	generatedAt: z.string(),
	keyId: z.string().min(1),
	files: z.array(AuditPackFileSchema),
});
export type AuditPackManifest = z.infer<typeof AuditPackManifestSchema>;

/** The pack's `signature.json`: the Ed25519 signature over `manifest.json`'s bytes, and its key. */
export const AuditPackSignatureSchema = z.object({
	algorithm: z.literal("Ed25519"),
	canonicalization: z.literal("RFC 8785"),
	signs: z.literal("manifest.json"),
	keyId: z.string().min(1),
	publicKey: z.string().min(1),
	manifestSha256: Sha256HexSchema,
	signature: z.string().min(1),
});
export type AuditPackSignature = z.infer<typeof AuditPackSignatureSchema>;
// #endregion
