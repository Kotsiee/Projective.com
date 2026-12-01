import {
	type PublicationPurpose,
	SHOWCASE_VIDEO_MIME,
	SNIFF_BYTES,
	sniffBytes,
} from "@projective/types/files";
import {
	callSafetyNode,
	SAFETY_NODE_TIMEOUT_MS,
	type SafetyNodeConfig,
	type SafetyNodeFetch,
} from "../../core/safety-node.ts";

/**
 * video-remux — a video's metadata stripped on the safety node before it is published (T&S SN5; SEC
 * Z2, P-2; CAS F13; Decision #340, ruling T3 (a)).
 *
 * `POST /remux/video` (`Projective-Safety` contract 0.2.0) copies the first video stream and the first
 * audio stream into a fresh container of the input's own family with `-c copy`: no re-encode, and no
 * tag, chapter or other stream survives (GPS and creation atoms, a phone's make and model, subtitles,
 * cover art). The node probes its own output before it answers. The app trusts none of that: the body
 * must hash to the node's `X-Content-SHA256`, and it is sniffed again here, so a body that is not a
 * showcase video (MP4, MOV, WebM) is refused. The caller then screens the remuxed bytes, never the
 * upload, and publishes exactly what was screened.
 *
 * Nothing here keeps or logs a byte: the answer is held in memory for the caller, and a log line
 * carries a status code at most.
 */

// #region Answers
/** The sentence a video the node will not remux (or that is not one) is refused with. */
export const VIDEO_UNREADABLE =
	"This video can't be read, so it can't be published. Try an MP4, MOV or WebM file.";

/** What the node answered: the remuxed video, a refusal, or nothing usable. */
export type RemuxAnswer =
	| { kind: "remuxed"; bytes: Uint8Array; mime: string; ext: string; ffmpeg: string }
	| { kind: "refused"; message: string }
	| { kind: "unavailable" };
// #endregion

// #region The call
/** Lowercase hex SHA-256 of `bytes`. */
async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Remux one video on the node. Refused (a 422 for the caller) when the node will not read it (`415`,
 * `413`, `400`) or when what comes back is not a showcase video; unavailable (a 503) when nothing
 * usable answered: no answer, the node's typed `503`, any other status, or a body whose hash is not the
 * one the node sent.
 */
export async function remuxOnNode(
	config: SafetyNodeConfig,
	video: { bytes: Uint8Array; mime: string; ext: string },
	purpose: PublicationPurpose,
	requestId: string,
	fetcher: SafetyNodeFetch = fetch,
): Promise<RemuxAnswer> {
	const form = new FormData();
	form.append(
		"video",
		new Blob([video.bytes as BlobPart], { type: video.mime }),
		`video.${video.ext}`,
	);
	form.append("purpose", purpose);
	const response = await callSafetyNode(config, {
		method: "POST",
		path: "/remux/video",
		body: form,
		timeoutMs: SAFETY_NODE_TIMEOUT_MS.remuxVideo,
		requestId,
	}, fetcher);
	if (!response) return { kind: "unavailable" };
	if (response.status === 415 || response.status === 413 || response.status === 400) {
		await response.body?.cancel();
		return { kind: "refused", message: VIDEO_UNREADABLE };
	}
	if (response.status !== 200) {
		await response.body?.cancel();
		console.error(`[media:remux] /remux/video answered ${response.status} (request ${requestId})`);
		return { kind: "unavailable" };
	}
	const bytes = new Uint8Array(await response.arrayBuffer());
	const claimed = response.headers.get("x-content-sha256") ?? "";
	if (!/^[a-f0-9]{64}$/.test(claimed) || claimed !== await sha256Hex(bytes)) {
		console.error(`[media:remux] the remuxed body does not match its hash (request ${requestId})`);
		return { kind: "unavailable" };
	}
	// A body that is not a showcase video is refused, whatever the node said it was.
	const sniffed = sniffBytes(bytes.subarray(0, SNIFF_BYTES));
	if (!sniffed || sniffed.family !== "video" || !SHOWCASE_VIDEO_MIME.includes(sniffed.mime)) {
		return { kind: "refused", message: VIDEO_UNREADABLE };
	}
	return {
		kind: "remuxed",
		bytes,
		mime: sniffed.mime,
		ext: sniffed.ext,
		ffmpeg: (response.headers.get("x-remux-version") ?? "").slice(0, 64),
	};
}
// #endregion
