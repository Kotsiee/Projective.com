/**
 * legal/transfer-record — the signed transfer record issued once a ticket escrow's money has finally
 * cleared to its payee (LEGAL_COMPLIANCE LG4, Decisions #530, #643): the rows of
 * `projects.ip_transfer_deeds`, the payload the platform signs (RFC 8785 canonical JSON, Ed25519), what
 * a party's list shows, the public check's answer and the published keys. Code says "deed"; every
 * label a person reads says "Transfer record" until counsel rules (Decision #530 (d)). Zero drift with
 * `00000017_tables_finance.sql` is enforced by `transfer-record.contract.test.ts`.
 *
 * @module
 */
import { z } from "zod";
import { LegalVersionSchema } from "../content/legal.ts";
import { IpOwnershipMode, PortfolioDisplayRights } from "../projects/create.ts";

// #region Vocabularies
/** The record's lifecycle (PRODUCT_MANAGEMENT.md §3.12): requested → issued, or requested → withdrawn. */
export const TRANSFER_RECORD_STATES = ["requested", "issued", "withdrawn"] as const;
export const TransferRecordStateSchema = z.enum(TRANSFER_RECORD_STATES);
export type TransferRecordState = z.infer<typeof TransferRecordStateSchema>;

/** The project IP setting (`public.ip_option_mode`), the projects package's own vocabulary. */
export const IpOptionModeSchema = IpOwnershipMode;
export type IpOptionMode = z.infer<typeof IpOptionModeSchema>;

/** Whether the work may be shown in a portfolio (`public.portfolio_rights`). */
export const PortfolioRightsSchema = PortfolioDisplayRights;
export type PortfolioRights = z.infer<typeof PortfolioRightsSchema>;

/** A record's address: `ipt-` and ten symbols of the slug alphabet (Decision #88). */
export const TransferRecordSlugSchema = z.string().regex(
	/^ipt-[23456789abcdefghjkmnopqrstuvwxyz]{10}$/,
);

/** A SHA-256 digest as 64 lowercase hex characters. */
export const Sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/);

/** The `type` every signed payload carries. */
export const TRANSFER_RECORD_TYPE = "projective.ip-transfer-record";
/** The payload's own format version. */
export const TRANSFER_RECORD_FORMAT = 1;
// #endregion

// #region The row
/** One row of `projects.ip_transfer_deeds`, every column (camelCase). */
export const IpTransferDeedRowSchema = z.object({
	id: z.string().uuid(),
	slug: TransferRecordSlugSchema,
	escrowId: z.string().uuid(),
	ticketId: z.string().uuid(),
	stageId: z.string().uuid(),
	projectId: z.string().uuid(),
	pendingReleaseId: z.string().uuid().nullable(),
	assignorUserId: z.string().uuid().nullable(),
	assignorTeamId: z.string().uuid().nullable(),
	assigneeUserId: z.string().uuid().nullable(),
	assigneeBusinessId: z.string().uuid().nullable(),
	state: TransferRecordStateSchema,
	requestedAt: z.string(),
	attempts: z.number().int().min(0),
	claimedUntil: z.string().nullable(),
	lastError: z.string().nullable(),
	withdrawnAt: z.string().nullable(),
	withdrawnReason: z.literal("not_finally_released").nullable(),
	ipMode: IpOptionModeSchema.nullable(),
	portfolioRights: PortfolioRightsSchema.nullable(),
	documentSlug: z.literal("ip-transfer-deed"),
	documentVersion: LegalVersionSchema.nullable(),
	acceptanceIds: z.array(z.string().uuid()),
	manifest: z.unknown().nullable(),
	payloadCanonical: z.string().nullable(),
	payloadSha256: Sha256HexSchema.nullable(),
	signature: z.string().nullable(),
	keyId: z.string().nullable(),
	publicKey: z.string().nullable(),
	issuedAt: z.string().nullable(),
});
export type IpTransferDeedRow = z.infer<typeof IpTransferDeedRowSchema>;
// #endregion

// #region The signed payload
/** A party as the record names it. */
export const TransferPartySchema = z.object({
	kind: z.enum(["person", "team", "business"]),
	id: z.string().uuid(),
	handle: z.string(),
	name: z.string().nullable(),
	legalName: z.string().nullable().optional(),
});
export type TransferParty = z.infer<typeof TransferPartySchema>;

/** One delivered file: a stored one carries the SHA-256 of its stored bytes, read on the server. */
export const TransferFileSchema = z.object({
	id: z.string().uuid(),
	name: z.string(),
	mimeType: z.string(),
	sizeBytes: z.number().int().min(0),
	stored: z.boolean(),
	sha256: Sha256HexSchema.optional(),
});
export type TransferFile = z.infer<typeof TransferFileSchema>;

/** One acceptance the record references by id (Decision #530 (g)). */
export const TransferAcceptanceSchema = z.object({
	id: z.string().uuid(),
	document: z.enum(["ip-transfer-deed", "terms"]),
	version: LegalVersionSchema,
	acceptedAt: z.string(),
});

/** The record's payload: what the platform signs, as RFC 8785 canonical JSON. */
export const TransferRecordPayloadSchema = z.object({
	type: z.literal(TRANSFER_RECORD_TYPE),
	version: z.literal(TRANSFER_RECORD_FORMAT),
	slug: TransferRecordSlugSchema,
	keyId: z.string().min(1),
	issuedAt: z.string(),
	project: z.object({ id: z.string().uuid(), slug: z.string(), title: z.string() }),
	stage: z.object({ id: z.string().uuid(), slug: z.string(), name: z.string() }),
	ticket: z.object({ id: z.string().uuid(), slug: z.string(), title: z.string() }),
	escrow: z.object({
		id: z.string().uuid(),
		currency: z.string().regex(/^[A-Z]{3}$/),
		amountMinor: z.number().int().min(0),
		releasedAt: z.string().nullable(),
		clearedAt: z.string().nullable(),
	}),
	assignor: TransferPartySchema,
	assignee: TransferPartySchema,
	ip: z.object({ mode: IpOptionModeSchema, portfolioRights: PortfolioRightsSchema }),
	deed: z.object({ document: z.literal("ip-transfer-deed"), version: LegalVersionSchema }),
	acceptances: z.array(TransferAcceptanceSchema),
	files: z.array(TransferFileSchema),
});
export type TransferRecordPayload = z.infer<typeof TransferRecordPayloadSchema>;
// #endregion

// #region What a party reads
/** One issued record as a party's list shows it. */
export interface TransferRecordView {
	slug: string;
	issuedAt: string;
	projectTitle: string;
	stageName: string;
	ticketTitle: string;
	assignor: TransferParty;
	assignee: TransferParty;
	ipMode: IpOptionMode;
	portfolioRights: PortfolioRights;
	documentVersion: string;
	fileCount: number;
	payloadSha256: string;
	keyId: string;
	/** The viewer's side: the one who made the work, the one who paid for it, or `null` when unknown. */
	side: "assignor" | "assignee" | null;
}

/** The signed record a party downloads to check it themselves: the exact text, its hash and signature. */
export const SignedTransferRecordSchema = z.object({
	slug: TransferRecordSlugSchema,
	payload: z.string(),
	sha256: Sha256HexSchema,
	signature: z.string(),
	keyId: z.string(),
	publicKey: z.string(),
	algorithm: z.literal("Ed25519"),
	canonicalization: z.literal("RFC 8785"),
});
export type SignedTransferRecord = z.infer<typeof SignedTransferRecordSchema>;
// #endregion

// #region The public check and the keys (Decision #530 (c), (e))
/** The public check's question: a record's slug and the SHA-256 of its payload. */
export const TransferCheckQuerySchema = z.object({
	record: TransferRecordSlugSchema,
	sha256: z.string().trim().toLowerCase().pipe(Sha256HexSchema),
});
export type TransferCheckQuery = z.infer<typeof TransferCheckQuerySchema>;

/** The public check's whole answer: valid with its issue date, or not valid. It names no party. */
export const TransferCheckAnswerSchema = z.discriminatedUnion("valid", [
	z.object({ valid: z.literal(true), issuedAt: z.string() }),
	z.object({ valid: z.literal(false) }),
]);
export type TransferCheckAnswer = z.infer<typeof TransferCheckAnswerSchema>;

/** One published signing key: its id, the raw 32-byte Ed25519 public key (base64url) and its use. */
export const TransferKeySchema = z.object({
	keyId: z.string(),
	publicKey: z.string(),
	algorithm: z.literal("Ed25519"),
	current: z.boolean(),
	firstUsed: z.string().nullable(),
	lastUsed: z.string().nullable(),
});
export type TransferKey = z.infer<typeof TransferKeySchema>;
// #endregion
