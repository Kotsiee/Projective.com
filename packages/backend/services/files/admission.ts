import {
	ASSET_METADATA_VERSION,
	type AssetMetadata,
	type FileHoldReason,
	formatLimit,
	isPasswordProtected,
	LIBRARY_IMAGE_MAX_BYTES,
	LIBRARY_UPLOAD_MAX_BYTES,
	LIBRARY_VIDEO_MAX_BYTES,
	type MalwareOverride,
	PROCESSABLE_IMAGE_MIME,
	type RefinedSniff,
	refineSniff,
	refusedUploadReason,
	sanitisedNote,
	SNIFF_BYTES,
	sniffBytes,
	unsupportedReason,
} from "@projective/types/files";
import {
	classifyContactBytes,
	CONTACT_ATTACHMENT_MAX_BYTES,
	formatBytes,
	looksLikeText,
} from "@projective/types/contact";
import { INTAKE_FILE_MAX_BYTES, intakeFileMimeAllowed } from "@projective/types/services";
import { getServiceClient } from "../../core/supabase.ts";
import { removeObjects } from "../../core/storage-signed.ts";
import type { ImageJobResult } from "../media/image-jobs.ts";
import { imageEnvelope, videoEnvelope } from "../media/envelopes.ts";
import { MediaPipeline, MediaRejectedError, MediaUnavailableError } from "../media/pipeline.ts";
import {
	MALWARE_FOUND,
	MALWARE_SCAN_TOO_LARGE,
	MALWARE_SCAN_UNAVAILABLE,
	scanForMalware,
} from "./malware-scan.ts";
import { HASH_MATCH_UNAVAILABLE, knownImageMatch } from "./known-image-match.ts";
import { sanitizeSvg } from "./svg-sanitize.ts";
import { acceptUpload, UNDECODABLE } from "./upload-acceptance.ts";

/**
 * admission — the one sequence every upload passes before it leaves quarantine (T&S SN2; CAS §6.4;
 * Decision #339 (m)): **sniff → policy → scan → decode → known-image match → envelope**, then the
 * caller promotes. Each pipeline names its {@link AdmissionPolicy} (what it admits, how large, what it
 * decodes) and keeps only what is its own: reading its row, the claim, and where the bytes go.
 *
 * | Purpose          | Pipeline                                  | Admits                                                    | Decodes                      |
 * | :--------------- | :---------------------------------------- | :-------------------------------------------------------- | :--------------------------- |
 * | `library_any`    | the `/files` hub (`live-uploads.ts`)       | anything but a program; markup inert or sanitised (#396)  | processable stills           |
 * | `library_media`  | the media picker (`media/library.ts`)      | processable stills and showcase videos                    | the still, or a video poster |
 * | `contact`        | `/contact` (`contact/live-attachments.ts`) | pictures, PDFs and plain text                             | nothing                      |
 * | `intake`         | a buyer question's file (`live-uploads.ts`) | pictures, PDFs, text, Office and ZIP, 10 MB (SC13, #639) | nothing                      |
 *
 * The sequence writes nothing: it reads the bytes the caller already holds and answers an
 * {@link Admission}. So a failure at any step leaves nothing half-written, and the scan
 * (`scanForMalware`) and the decode (`MediaPipeline.run` `ingest`) each have exactly one call site on
 * the admission path. A file the node flags `macros`, or whose container carries a VBA project, is
 * admitted with `metadata.macros = true` and can never be made Public (AV-5; the database refuses it).
 * A password-protected file (the node flags `encrypted`, or the container says so) is admitted with
 * `metadata.encrypted = true`, and a download of it asks first (Decision #662). Shortcuts, Windows
 * scripts and disk images are refused for every purpose, by the name they would open under (#662).
 * The envelope is always the server's own: what a client declared never survives the promote.
 * Every picture, and a video's poster, meets the known-image match before the promote, whatever the
 * purpose (T&S H1, Decision #731; `known-image-match.ts`, off behind `HASH_MATCH_LIVE`).
 */

// #region Policies

/** A pipeline's purpose. */
export type AdmissionPurpose = "library_any" | "library_media" | "contact" | "intake";

/** What a policy decided about the bytes, before the scan. */
type PolicyVerdict =
	| { ok: false; hostile: boolean; message: string }
	| {
		ok: true;
		/** The type the object is stored and served with: always the sniff's, never the client's. */
		mime: string;
		ext: string;
		/** `images`: a processable still is decoded; `media`: the still, or a video's poster. */
		decode: "none" | "images" | "media";
		/** An SVG goes through `sanitizeSvg` before anything is stored. */
		sanitize: boolean;
		/** Markup kept as text: filed with storage as `text/plain`. */
		inert: boolean;
		/** The browser's reading, when the policy keeps it (the hub only). */
		clientMetadata?: AssetMetadata;
	};

/** The facts a policy decides on. */
interface PolicyInput {
	sniffed: RefinedSniff | null;
	bytes: Uint8Array;
	displayName: string;
	declaredMime: string;
	clientMetadata?: AssetMetadata;
}

/** One purpose's rules: the size cap for what the bytes are, and the admit or refuse decision. */
export interface AdmissionPolicy {
	purpose: AdmissionPurpose;
	/** The largest file this purpose takes, given what the sniff says it is. */
	maxBytes(sniffed: RefinedSniff | null): number;
	decide(input: PolicyInput): PolicyVerdict;
}

/** The `/files` hub: anything but a program (Decision #396 for markup). */
export const LIBRARY_ANY: AdmissionPolicy = {
	purpose: "library_any",
	// The library's own limit, not the buckets': they take a 2 GiB file to sell (Decision #659).
	maxBytes: () => LIBRARY_UPLOAD_MAX_BYTES,
	decide({ sniffed, clientMetadata, displayName }) {
		const verdict = acceptUpload(sniffed, clientMetadata, displayName);
		if (!verdict.ok) return verdict;
		return {
			ok: true,
			mime: verdict.mime,
			ext: sniffed?.ext ?? ((/\.([a-z0-9]{1,8})$/i.exec(displayName)?.[1] ?? "bin").toLowerCase()),
			decode: verdict.decode ? "images" : "none",
			sanitize: verdict.sanitize,
			inert: verdict.inert,
			clientMetadata: verdict.metadata,
		};
	},
};

/** The media picker: a still the pipeline can process, or a showcase video. */
export const LIBRARY_MEDIA: AdmissionPolicy = {
	purpose: "library_media",
	maxBytes: (sniffed) =>
		sniffed?.family === "video" ? LIBRARY_VIDEO_MAX_BYTES : LIBRARY_IMAGE_MAX_BYTES,
	decide({ sniffed }) {
		const reason = unsupportedReason(sniffed, true);
		if (reason || !sniffed) {
			const hostile = sniffed?.family === "executable" || sniffed?.family === "markup";
			return { ok: false, hostile, message: reason ?? "This file can't be used." };
		}
		return {
			ok: true,
			mime: sniffed.mime,
			ext: sniffed.ext,
			decode: "media",
			sanitize: false,
			inert: false,
		};
	},
};

/** `/contact`: pictures, PDFs and plain text, by the contact bucket's own types (Decision #276). */
export const CONTACT: AdmissionPolicy = {
	purpose: "contact",
	maxBytes: () => CONTACT_ATTACHMENT_MAX_BYTES,
	decide({ sniffed, declaredMime, bytes }) {
		const verdict = classifyContactBytes(sniffed, declaredMime, bytes);
		if (!verdict.ok) return verdict;
		return {
			ok: true,
			mime: verdict.mime,
			ext: sniffed?.ext ?? (verdict.mime === "application/pdf" ? "pdf" : "txt"),
			decode: "none",
			sanitize: false,
			inert: false,
		};
	},
};

/**
 * A buyer question's file (MARKETPLACE SC13, Decision #639 (1b)): pictures, PDFs, plain text, Office
 * documents and ZIP archives, 10 MB each, judged by the sniffed bytes. Office files with macros are
 * admitted and stay off Public like any other (AV-5); a program, markup or a video never is. Nothing is
 * decoded: an answer's file is read by one seller, and no public screen applies (#148).
 */
export const INTAKE: AdmissionPolicy = {
	purpose: "intake",
	maxBytes: () => INTAKE_FILE_MAX_BYTES,
	decide({ sniffed, declaredMime, bytes, displayName }) {
		const nameExt = (/\.([a-z0-9]{1,8})$/i.exec(displayName)?.[1] ?? "").toLowerCase();
		if (sniffed) {
			if (sniffed.family === "executable") {
				return { ok: false, hostile: true, message: "Programs can't be sent as an answer." };
			}
			if (sniffed.family === "markup") {
				return {
					ok: false,
					hostile: true,
					message: "Web pages and SVG files can't be sent as an answer.",
				};
			}
			if (!intakeFileMimeAllowed(sniffed.mime)) {
				return { ok: false, hostile: false, message: INTAKE_REFUSED };
			}
			return {
				ok: true,
				mime: sniffed.mime,
				ext: sniffed.ext,
				decode: "none",
				sanitize: false,
				inert: false,
			};
		}
		// No magic: plain text, CSV, Markdown and RTF read as text, and are filed as `text/plain`.
		const textual = declaredMime.startsWith("text/") || declaredMime === "application/rtf" ||
			["txt", "csv", "md", "rtf"].includes(nameExt);
		if (textual && looksLikeText(bytes)) {
			return {
				ok: true,
				mime: "text/plain",
				ext: ["csv", "md", "rtf"].includes(nameExt) ? nameExt : "txt",
				decode: "none",
				sanitize: false,
				inert: false,
			};
		}
		return { ok: false, hostile: false, message: INTAKE_REFUSED };
	},
};

const INTAKE_REFUSED = "Send a picture, a PDF, a text or Office document, or a ZIP.";

/** Every policy, by purpose. */
export const ADMISSION_POLICIES: Readonly<Record<AdmissionPurpose, AdmissionPolicy>> = {
	library_any: LIBRARY_ANY,
	library_media: LIBRARY_MEDIA,
	contact: CONTACT,
	intake: INTAKE,
};
// #endregion

// #region The sequence

/** What the caller hands the sequence: the bytes it holds and the facts about them. */
export interface AdmissionInput {
	policy: AdmissionPolicy;
	/** The whole stored object, read once from quarantine. */
	bytes: Uint8Array;
	rowId: string;
	displayName: string;
	/** The type the client declared: a guess, read only by the contact policy for text and PDFs. */
	declaredMime: string;
	/** The browser's reading of the bytes (the hub sends one). */
	clientMetadata?: AssetMetadata;
	/** A video's poster still, from the browser (the media picker), with its duration. */
	poster?: Uint8Array | null;
	durationMs?: number;
	/** `pj.dev.malware`, read by a development build's route resolver. */
	malwareOverride?: MalwareOverride;
}

/** The sequence's seams; the live scan, decode and match by default. A test supplies each. */
export interface AdmissionDeps {
	scan?: typeof scanForMalware;
	ingest?: (bytes: Uint8Array, mime: string) => Promise<ImageJobResult>;
	match?: typeof knownImageMatch;
}

/** The sequence's answer. Only `admitted` is promoted; the others say how the caller leaves the row. */
export type Admission =
	| {
		kind: "refused";
		/** Hostile (a program, a lying file, malware): the row is `quarantined`; otherwise `error`. */
		hostile: boolean;
		message: string;
		/** The envelope to keep on the refused row (an infected file's scan record), when there is one. */
		metadata?: AssetMetadata;
	}
	/** The scan, the decode or a live match could not run: the row goes back to `pending_upload`, and a 503. */
	| { kind: "unavailable"; message: string }
	/**
	 * The known-image match held it (T&S H1): the row is parked, its quarantine object KEPT, and the
	 * reason recorded where only the server reads it. Carries no envelope: nothing about it is written
	 * to the row the uploader can read.
	 */
	| { kind: "held"; reason: FileHoldReason; matcher: string }
	| {
		kind: "admitted";
		sniffed: RefinedSniff | null;
		mime: string;
		ext: string;
		/** The bytes to store: the upload, or a sanitised SVG in its place. */
		stored: Uint8Array;
		/** Markup kept as text: storage is told `text/plain`. */
		inert: boolean;
		/** The server's envelope: the decode's, else the client's reading, with `av`, `macros`, `encrypted`. */
		metadata: AssetMetadata;
		/** The decoded still (or the video's poster): its tiers are the caller's to write. */
		decoded: ImageJobResult | null;
		/** A macro-bearing Office file (AV-5): admitted privately, never Public. */
		macros: boolean;
	};

const POSTER_UNREADABLE =
	"We couldn't read a frame from this video. Try an MP4 or WebM that plays in your browser.";

function genericEnvelope(): AssetMetadata {
	return {
		version: ASSET_METADATA_VERSION,
		source: "server",
		extractedAt: new Date().toISOString(),
		media: { kind: "generic" },
		notes: [],
	};
}

/** An envelope less the keys only the admission writes (`av`, `macros`, `encrypted`), whoever sent it. */
function withoutServerKeys(metadata: AssetMetadata): AssetMetadata {
	const { av: _av, macros: _macros, encrypted: _encrypted, ...rest } = metadata;
	return rest;
}

/** `AssetMetadataSchema` caps its notes here. */
const MAX_METADATA_NOTES = 8;

/**
 * Run one upload through its policy. Never writes; never throws for anything the file did (an
 * unexpected failure of the caller's own storage is the caller's to catch).
 */
export async function admitUpload(
	input: AdmissionInput,
	deps: AdmissionDeps = {},
): Promise<Admission> {
	const { policy, bytes } = input;
	const scanBytes = deps.scan ?? scanForMalware;
	const ingest = deps.ingest ??
		((b: Uint8Array, mime: string) => MediaPipeline.run({ kind: "ingest", bytes: b, mime }));
	const match = deps.match ?? knownImageMatch;

	// 1. Sniff: the leading magic, then the container (OOXML parts, OLE2 streams, a VBA project).
	const first = sniffBytes(bytes.subarray(0, SNIFF_BYTES));
	const sniffed = refineSniff(first, bytes);

	// 2. The policy. Every purpose first refuses a type that runs on a double-click (#662), then applies
	// its size cap for what the bytes are, then admits or refuses.
	const refusedType = refusedUploadReason(input.displayName);
	if (refusedType) return { kind: "refused", hostile: false, message: refusedType };
	const cap = policy.maxBytes(sniffed);
	if (bytes.byteLength > cap) {
		return {
			kind: "refused",
			hostile: false,
			message: policy.purpose === "contact"
				? `This file is larger than ${formatBytes(cap)}.`
				: `This file is larger than ${formatLimit(cap)}.`,
		};
	}
	const verdict = policy.decide({
		sniffed,
		bytes,
		displayName: input.displayName,
		declaredMime: input.declaredMime,
		clientMetadata: input.clientMetadata,
	});
	if (!verdict.ok) return { kind: "refused", hostile: verdict.hostile, message: verdict.message };

	// 3. The scan (T&S SN1): ClamAV on the bytes, before any decoder reads them.
	const scan = await scanBytes(bytes, { override: input.malwareOverride, requestId: input.rowId });
	if (scan.kind === "unavailable") {
		return { kind: "unavailable", message: MALWARE_SCAN_UNAVAILABLE };
	}
	if (scan.kind === "too_large") {
		return { kind: "refused", hostile: false, message: MALWARE_SCAN_TOO_LARGE };
	}
	if (scan.kind === "infected") {
		return {
			kind: "refused",
			hostile: true,
			message: MALWARE_FOUND,
			metadata: { ...genericEnvelope(), av: scan.record },
		};
	}
	const macros = sniffed?.macros === true ||
		(scan.kind === "clean" && (scan.record.flags ?? []).includes("macros"));
	const encrypted = isPasswordProtected(first, bytes) ||
		(scan.kind === "clean" && (scan.record.flags ?? []).includes("encrypted"));

	// 4. The decode: a processable still, or a video's poster (the server does not decode video).
	let decoded: ImageJobResult | null = null;
	let metadata: AssetMetadata | undefined = verdict.clientMetadata;
	/** What the known-image match sees: every picture, whatever the purpose, or a video's poster. */
	let picture: { bytes: Uint8Array; mime: string } | null = sniffed?.family === "image"
		? { bytes, mime: sniffed.mime }
		: null;
	const still = verdict.decode !== "none" && sniffed?.family === "image" &&
		PROCESSABLE_IMAGE_MIME.includes(verdict.mime);
	const video = verdict.decode === "media" && sniffed?.family === "video";
	if (video) {
		const posterSniff = input.poster ? sniffBytes(input.poster.subarray(0, SNIFF_BYTES)) : null;
		if (!input.poster || posterSniff?.family !== "image") {
			return { kind: "refused", hostile: false, message: POSTER_UNREADABLE };
		}
		const result = await decode(input.poster, posterSniff.mime, policy, ingest);
		if (result.kind !== "ok") return result.admission;
		decoded = result.decoded;
		metadata = videoEnvelope(decoded, input.durationMs ?? 0);
		picture = { bytes: input.poster, mime: posterSniff.mime };
	} else if (still) {
		const result = await decode(bytes, verdict.mime, policy, ingest);
		if (result.kind !== "ok") return result.admission;
		decoded = result.decoded;
		metadata = imageEnvelope(decoded);
	}

	// 5. The known-image match (T&S H1, #731): every picture, in both zones, before anything is
	// promoted. Off (`HASH_MATCH_LIVE`, pending counsel), it answers `clear` and sends nothing.
	if (picture) {
		const found = await match({
			rowId: input.rowId,
			purpose: policy.purpose,
			bytes: picture.bytes,
			mime: picture.mime,
			decoded,
		});
		if (found.kind === "hold") {
			return { kind: "held", reason: found.reason, matcher: found.matcher };
		}
		if (found.kind === "unavailable") {
			return { kind: "unavailable", message: HASH_MATCH_UNAVAILABLE };
		}
	}
	const envelope: AssetMetadata = {
		...withoutServerKeys(metadata ?? genericEnvelope()),
		...(scan.kind === "clean" ? { av: scan.record } : {}),
		...(macros ? { macros: true } : {}),
		...(encrypted ? { encrypted: true } : {}),
	};

	// 6. What is stored: a cleaned SVG replaces what was uploaded.
	let stored = bytes;
	if (verdict.sanitize) {
		const checked = sanitizeSvg(bytes);
		if (!checked.ok) return { kind: "refused", hostile: false, message: checked.reason };
		stored = checked.bytes;
		if (checked.changed) {
			envelope.notes = [sanitisedNote(checked.removed), ...envelope.notes].slice(
				0,
				MAX_METADATA_NOTES,
			);
		}
	}

	return {
		kind: "admitted",
		sniffed,
		mime: verdict.mime,
		ext: verdict.ext,
		stored,
		inert: verdict.inert,
		metadata: envelope,
		decoded,
		macros,
	};
}

/** The one decode on the admission path: a refusal of the bytes, or the pipeline being unavailable. */
async function decode(
	bytes: Uint8Array,
	mime: string,
	policy: AdmissionPolicy,
	ingest: (bytes: Uint8Array, mime: string) => Promise<ImageJobResult>,
): Promise<{ kind: "ok"; decoded: ImageJobResult } | { kind: "stop"; admission: Admission }> {
	try {
		return { kind: "ok", decoded: await ingest(bytes, mime) };
	} catch (error) {
		if (error instanceof MediaRejectedError) {
			return {
				kind: "stop",
				admission: {
					kind: "refused",
					hostile: false,
					// The hub says one plain sentence; the media picker passes the pipeline's own (a size, a format).
					message: policy.purpose === "library_any" ? UNDECODABLE : error.message || UNDECODABLE,
				},
			};
		}
		if (error instanceof MediaUnavailableError) {
			return { kind: "stop", admission: { kind: "unavailable", message: error.message } };
		}
		throw error;
	}
}
// #endregion

// #region Settling an upload that is not admitted

/** The answer a refused, unavailable or held upload gives its caller's route. */
export interface Settled {
	status: 422 | 503;
	message: string;
	errors?: Record<string, string>;
}

/**
 * The uploader's sentence for a file the known-image match held: the same generic refusal, with the
 * same `rejected` field code, as any hostile file, so nothing tells them why (T&S H1).
 */
export const HELD_MESSAGE = "This file can't be uploaded.";

/** {@link settleAdmission}'s writes; the live service by default. A test supplies each. */
export interface SettleDeps {
	mark: typeof markUpload;
	remove: (bucket: string, paths: readonly string[]) => Promise<boolean>;
	/** `files.hold_known_image`: true held, false nothing to hold, `null` the door did not answer. */
	hold: (id: string, matcher: string) => Promise<boolean | null>;
}

const LIVE_SETTLE: SettleDeps = {
	mark: markUpload,
	remove: removeObjects,
	hold: holdKnownImage,
};

/**
 * Leave the row and its quarantine object as an outcome requires, and say what the route answers:
 *
 * - `refused`: the object is deleted (its bytes are never kept) and the row is `quarantined` (hostile)
 *   or `error`, keeping the scan's record when there is one;
 * - `unavailable`: the row goes back to `pending_upload` and the object stays, so a retry finishes it;
 * - `held`: the object is KEPT and never deleted (preservation, T&S H1): `files.hold_known_image`
 *   parks the row `quarantined`, records the hold where no client reads it (`files.item_holds`) and
 *   alerts operators, in one transaction. If that door does not answer, the row is still parked
 *   `quarantined`, so the upload sweep never takes its object.
 *
 * Best-effort on the row (a failed write leaves it for the upload sweep); the object delete never
 * throws (`removeObjects` answers false).
 */
export async function settleAdmission(
	row: { id: string; storage_path: string },
	outcome: Exclude<Admission, { kind: "admitted" }>,
	deps: SettleDeps = LIVE_SETTLE,
): Promise<Settled> {
	if (outcome.kind === "unavailable") {
		await deps.mark(row.id, "pending_upload");
		return { status: 503, message: outcome.message };
	}
	if (outcome.kind === "held") {
		if (await deps.hold(row.id, outcome.matcher) === null) {
			await deps.mark(row.id, "quarantined");
			console.error("[files:hash-match] the hold was not recorded for", row.id);
		}
		return { status: 422, message: HELD_MESSAGE, errors: { file: "rejected" } };
	}
	await deps.remove("quarantine", [row.storage_path]);
	await deps.mark(row.id, outcome.hostile ? "quarantined" : "error", outcome.metadata);
	return {
		status: 422,
		message: outcome.message,
		errors: { file: outcome.hostile ? "rejected" : "unsupported" },
	};
}

/** Set an upload's status (service role), with the envelope to keep. Best-effort. */
export async function markUpload(
	id: string,
	status: "error" | "quarantined" | "pending_upload",
	metadata?: AssetMetadata,
): Promise<void> {
	try {
		await getServiceClient().schema("files").from("items")
			.update({ status, ...(metadata ? { metadata } : {}), updated_at: new Date().toISOString() })
			.eq("id", id);
	} catch { /* the upload sweep finds it */ }
}

/**
 * Hold one upload for preservation through `files.hold_known_image` (service role, T&S H1): true when
 * it was held, false when the row was no longer mid-admission, `null` when the door did not answer.
 */
async function holdKnownImage(id: string, matcher: string): Promise<boolean | null> {
	try {
		const { data, error } = await getServiceClient().schema("files").rpc("hold_known_image", {
			p_item_id: id,
			p_matcher: matcher,
		});
		return error ? null : data === true;
	} catch {
		return null;
	}
}
// #endregion
