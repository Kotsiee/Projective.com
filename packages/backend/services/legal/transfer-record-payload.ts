/**
 * transfer-record-payload — the transfer record's content (LEGAL_COMPLIANCE LG4, Decision #643): the
 * payload built from the facts `projects.claim_ip_transfer_requests` hands the issue job and the
 * SHA-256 of each stored file, and a party's view of an issued record. Pure, and pinned by
 * `transfer-record-payload.test.ts`: `projects.issue_ip_transfer_deed` compares every key of the
 * payload with the database, so a key added here without the door's knowing refuses every record.
 *
 * @module
 */
import {
	TRANSFER_RECORD_FORMAT,
	TRANSFER_RECORD_TYPE,
	type TransferParty,
	type TransferRecordPayload,
	TransferRecordPayloadSchema,
	type TransferRecordView,
} from "@projective/types/legal";

// #region The claim's facts
/** One delivered file as the claim names it: where its bytes are stored, if they are. */
export interface ClaimedFile {
	id: string;
	name: string;
	mimeType: string;
	sizeBytes: number;
	stored: boolean;
	bucket: string | null;
	path: string | null;
}

/** One claimed request, as `projects.claim_ip_transfer_requests` answers it. */
export interface TransferFacts {
	deedId: string;
	slug: string;
	attempt: number;
	project: TransferRecordPayload["project"];
	stage: TransferRecordPayload["stage"];
	ticket: TransferRecordPayload["ticket"];
	escrow: TransferRecordPayload["escrow"];
	assignor: TransferParty;
	assignee: TransferParty;
	ip: TransferRecordPayload["ip"];
	deed: TransferRecordPayload["deed"];
	acceptances: TransferRecordPayload["acceptances"];
	files: ClaimedFile[];
}
// #endregion

// #region The payload
/** What the issue job adds to the facts: the key it signs with, the moment, each stored file's hash. */
export interface PayloadStamp {
	keyId: string;
	issuedAt: string;
	/** The SHA-256 of each stored file's bytes, keyed by file id. */
	fileHashes: ReadonlyMap<string, string>;
}

/**
 * The record's payload: the facts exactly as the database stated them (every value carried through
 * unchanged, so the issue door's comparison holds), the envelope (`type`, `version`, `slug`,
 * `keyId`, `issuedAt`), and each delivered file without its storage address and, if stored, with its
 * hash. A stored file with no hash throws: a record is issued whole or not at all.
 */
export function buildTransferPayload(
	facts: TransferFacts,
	stamp: PayloadStamp,
): TransferRecordPayload {
	const files = facts.files.map((f) => {
		const base = {
			id: f.id,
			name: f.name,
			mimeType: f.mimeType,
			sizeBytes: f.sizeBytes,
			stored: f.stored,
		};
		if (!f.stored) return base;
		const sha256 = stamp.fileHashes.get(f.id);
		if (!sha256 || !/^[0-9a-f]{64}$/.test(sha256)) {
			throw new Error(`file ${f.id} is stored but has no SHA-256 of its bytes`);
		}
		return { ...base, sha256 };
	});
	const payload = {
		type: TRANSFER_RECORD_TYPE,
		version: TRANSFER_RECORD_FORMAT,
		slug: facts.slug,
		keyId: stamp.keyId,
		issuedAt: stamp.issuedAt,
		project: facts.project,
		stage: facts.stage,
		ticket: facts.ticket,
		escrow: facts.escrow,
		assignor: facts.assignor,
		assignee: facts.assignee,
		ip: facts.ip,
		deed: facts.deed,
		acceptances: facts.acceptances,
		files,
	} as TransferRecordPayload;
	// Checked, never parsed into: a parse would drop or reshape a key the database compares.
	const check = TransferRecordPayloadSchema.safeParse(payload);
	if (!check.success) throw new Error(`the record's payload is malformed: ${check.error.message}`);
	return payload;
}
// #endregion

// #region A party's view
/** The columns a party's list reads (`projects.ip_transfer_deeds`, issued rows under RLS). */
export interface IssuedRecordRow {
	slug: string;
	issued_at: string;
	ip_mode: TransferRecordView["ipMode"];
	portfolio_rights: TransferRecordView["portfolioRights"];
	document_version: string;
	payload_canonical: string;
	payload_sha256: string;
	key_id: string;
	assignor_user_id: string | null;
	assignor_team_id: string | null;
	assignee_user_id: string | null;
	assignee_business_id: string | null;
}

/**
 * One issued record as `viewerId`'s list shows it, read from the signed payload itself, so the list
 * says only what the record says. The viewer's side: the person paid made the work and the person
 * paying paid for it; a workspace member is on the side of the one workspace the record names, and
 * `null` when it names a team and a business (membership is the policy's to know, not the list's).
 * A payload that does not parse is `null`.
 */
export function transferRecordView(
	row: IssuedRecordRow,
	viewerId: string,
): TransferRecordView | null {
	let payload: TransferRecordPayload;
	try {
		const parsed = TransferRecordPayloadSchema.safeParse(JSON.parse(row.payload_canonical));
		if (!parsed.success) return null;
		payload = parsed.data;
	} catch {
		return null;
	}
	const side = row.assignor_user_id === viewerId
		? "assignor"
		: row.assignee_user_id === viewerId
		? "assignee"
		: row.assignor_team_id !== null && row.assignee_business_id === null
		? "assignor"
		: row.assignee_business_id !== null && row.assignor_team_id === null
		? "assignee"
		: null;
	return {
		slug: row.slug,
		issuedAt: row.issued_at,
		projectTitle: payload.project.title,
		stageName: payload.stage.name,
		ticketTitle: payload.ticket.title,
		assignor: payload.assignor,
		assignee: payload.assignee,
		ipMode: row.ip_mode,
		portfolioRights: row.portfolio_rights,
		documentVersion: row.document_version,
		fileCount: payload.files.length,
		payloadSha256: row.payload_sha256,
		keyId: row.key_id,
		side,
	};
}
// #endregion
