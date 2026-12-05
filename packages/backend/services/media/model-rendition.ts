import {
	ASSET_METADATA_VERSION,
	type AssetMetadata,
	renditionLocation,
} from "@projective/types/files";
import { PORTFOLIO_LIMITS } from "@projective/types/profile";
import { getServiceClient, getUserClient } from "../../core/supabase.ts";
import { downloadObject, uploadObject } from "../../core/storage-signed.ts";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { MediaRejectedError, MediaUnavailableError } from "./pipeline.ts";
import { screenForPublication } from "./publication-gate.ts";
import {
	type Rendition,
	type RenditionOwner,
	renditionRefusal,
	retireRendition,
} from "./showcase-rendition.ts";

/**
 * model-rendition — the public copy of a glTF 3D model a portfolio piece shows (Decision #688).
 *
 * A model is published the way a picture is: re-read from the caller's own library under their
 * session, checked, screened, and copied by the service role into the public `showcase` bucket as a
 * `files.items` row the surface's own door (`org.save_portfolio_piece`) then decides on. What is
 * checked is what a model can hide:
 *
 *  - **Only self-contained glTF 2.0** — a `.glb`, or a `.gltf` whose buffers and images are `data:`
 *    URIs. A model that fetches anything from elsewhere is refused: the public copy must be the
 *    whole of what is shown, and a third-party URL would be a tracking and substitution channel.
 *  - **No compressed geometry or textures** (Draco, Meshopt, KTX2/Basis, AVIF). The viewer carries no
 *    decoder for them, and a texture the gate cannot decode is a texture nobody screened.
 *  - **Every texture is screened** as the picture it is (`screenForPublication`, T&S SN3): a model is
 *    a container of pictures, and a flagged one refuses the model exactly as a flagged still would.
 *
 * Geometry itself carries no text or picture a viewer can read, so it is not screened.
 */

// #region glTF inspection (pure)

/** What a model is refused with when it is not a self-contained glTF 2.0 file. */
export const MODEL_UNREADABLE =
	"That 3D model can't be used. Upload a .glb or a self-contained .gltf (glTF 2.0).";
/** What a model that loads anything from elsewhere is refused with. */
export const MODEL_EXTERNAL =
	"That model loads files from elsewhere. Export it as a single .glb with its textures embedded.";
/** What a compressed model is refused with. */
export const MODEL_COMPRESSED =
	"That model uses compression the viewer can't open (Draco, Meshopt or KTX2). Export it without mesh or texture compression.";
/** What a model over the size cap is refused with. */
export const MODEL_TOO_LARGE =
	`That model is too large. A portfolio model can be up to ${PORTFOLIO_LIMITS.modelMb} MB.`;
/** What a model with too many textures to screen is refused with. */
export const MODEL_TOO_MANY_TEXTURES =
	`That model has more than ${PORTFOLIO_LIMITS.modelTextures} textures. Merge some and try again.`;

/** Extensions whose payload the viewer cannot decode or the gate cannot screen. */
const COMPRESSED_EXTENSIONS: ReadonlySet<string> = new Set([
	"KHR_draco_mesh_compression",
	"EXT_meshopt_compression",
	"KHR_meshopt_compression",
	"KHR_texture_basisu",
	"EXT_texture_avif",
]);

/** The picture formats a texture may be: what the gate decodes and a browser `<img>` draws. */
const TEXTURE_MIMES = ["image/png", "image/jpeg", "image/webp"] as const;
type TextureMime = typeof TEXTURE_MIMES[number];

/** One embedded texture, as the gate screens it. */
export interface GltfTexture {
	mime: TextureMime;
	bytes: Uint8Array;
}

/**
 * A model that passed inspection: every texture in it, and the bytes to publish — ALWAYS one binary
 * glTF (`.glb`). A `.gltf`'s embedded `data:` buffers and images are packed into the GLB's own BIN
 * chunk, so a page loads one object and decodes every texture from a `blob:` image under the app's
 * policy, which allows no `data:` or `blob:` fetches (`apps/web/utils/csp.ts`).
 */
export interface GltfInspection {
	/** What the person uploaded. */
	format: "glb" | "gltf";
	/** What is published: always a GLB. */
	mime: "model/gltf-binary";
	glb: Uint8Array;
	textures: GltfTexture[];
}

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

interface GltfBufferView {
	buffer?: unknown;
	byteOffset?: unknown;
	byteLength?: unknown;
	[key: string]: unknown;
}

interface GltfImage {
	uri?: unknown;
	bufferView?: unknown;
	mimeType?: unknown;
	[key: string]: unknown;
}

interface GltfJson {
	asset?: { version?: unknown };
	extensionsUsed?: unknown;
	extensionsRequired?: unknown;
	buffers?: Array<{ uri?: unknown; byteLength?: unknown; [key: string]: unknown }>;
	bufferViews?: GltfBufferView[];
	images?: GltfImage[];
	meshes?: unknown;
	[key: string]: unknown;
}

function reject(message: string): never {
	throw new MediaRejectedError(message);
}

/** Decode a base64 `data:` URI, or `null` when it is not one. */
function dataUri(uri: string): { mime: string; bytes: Uint8Array } | null {
	const match = /^data:([a-z0-9.+/-]*)(;[a-z0-9=;-]*)?;base64,([A-Za-z0-9+/=\s]*)$/i.exec(uri);
	if (!match) return null;
	try {
		const binary = atob(match[3].replace(/\s+/g, ""));
		const bytes = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
		return { mime: match[1].toLowerCase(), bytes };
	} catch {
		return null;
	}
}

/** The picture format the bytes themselves are, read from their magic — never from a declaration. */
export function textureMimeOf(bytes: Uint8Array): TextureMime | null {
	if (
		bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e &&
		bytes[3] === 0x47
	) {
		return "image/png";
	}
	if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
		return "image/jpeg";
	}
	if (
		bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 &&
		bytes[3] === 0x46 &&
		bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
	) return "image/webp";
	return null;
}

function stringList(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

const align4 = (n: number) => Math.ceil(n / 4) * 4;

/** A GLB container around a JSON document and one BIN chunk. Pure — exported for tests. */
export function writeGlb(json: unknown, bin: Uint8Array): Uint8Array {
	const text = new TextEncoder().encode(JSON.stringify(json));
	const jsonLength = align4(text.length);
	const binLength = align4(bin.length);
	const total = 12 + 8 + jsonLength + (binLength ? 8 + binLength : 0);
	const out = new Uint8Array(total);
	const view = new DataView(out.buffer);
	view.setUint32(0, GLB_MAGIC, true);
	view.setUint32(4, 2, true);
	view.setUint32(8, total, true);
	view.setUint32(12, jsonLength, true);
	view.setUint32(16, CHUNK_JSON, true);
	out.fill(0x20, 20, 20 + jsonLength);
	out.set(text, 20);
	if (binLength) {
		const at = 20 + jsonLength;
		view.setUint32(at, binLength, true);
		view.setUint32(at + 4, CHUNK_BIN, true);
		out.set(bin, at + 8);
	}
	return out;
}

/**
 * Read a model's container, refuse what the platform cannot publish, and hand back every embedded
 * texture for screening and the GLB to publish. Throws {@link MediaRejectedError} with the sentence
 * the person is shown.
 */
export function inspectGltf(bytes: Uint8Array): GltfInspection {
	if (bytes.byteLength > PORTFOLIO_LIMITS.modelMb * 1024 * 1024) reject(MODEL_TOO_LARGE);
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let json: GltfJson;
	let bin: Uint8Array | null = null;
	let format: GltfInspection["format"];
	if (bytes.byteLength >= 12 && view.getUint32(0, true) === GLB_MAGIC) {
		format = "glb";
		if (view.getUint32(4, true) !== 2) reject(MODEL_UNREADABLE);
		const length = view.getUint32(8, true);
		if (length > bytes.byteLength || length < 20) reject(MODEL_UNREADABLE);
		const jsonLength = view.getUint32(12, true);
		if (view.getUint32(16, true) !== CHUNK_JSON || 20 + jsonLength > length) {
			reject(MODEL_UNREADABLE);
		}
		json = parseJson(bytes.subarray(20, 20 + jsonLength));
		const binAt = 20 + jsonLength;
		if (binAt + 8 <= length) {
			const binLength = view.getUint32(binAt, true);
			if (view.getUint32(binAt + 4, true) === CHUNK_BIN && binAt + 8 + binLength <= length) {
				bin = bytes.subarray(binAt + 8, binAt + 8 + binLength);
			}
		}
	} else {
		format = "gltf";
		json = parseJson(bytes);
	}

	const version = json.asset?.version;
	if (typeof version !== "string" || !version.startsWith("2.")) reject(MODEL_UNREADABLE);
	if (!Array.isArray(json.meshes) || json.meshes.length === 0) reject(MODEL_UNREADABLE);
	const extensions = [...stringList(json.extensionsUsed), ...stringList(json.extensionsRequired)];
	if (extensions.some((e) => COMPRESSED_EXTENSIONS.has(e))) reject(MODEL_COMPRESSED);

	// Every buffer is the GLB's own BIN chunk (buffer 0, no uri) or an embedded data: URI.
	let packed = false;
	const buffers: Uint8Array[] = (json.buffers ?? []).map((b, i) => {
		if (b.uri === undefined) {
			if (format === "glb" && i === 0 && bin) return bin;
			return reject(MODEL_UNREADABLE);
		}
		if (typeof b.uri !== "string") return reject(MODEL_UNREADABLE);
		const decoded = dataUri(b.uri);
		packed = true;
		return decoded ? decoded.bytes : reject(MODEL_EXTERNAL);
	});

	const images = json.images ?? [];
	if (images.length > PORTFOLIO_LIMITS.modelTextures) reject(MODEL_TOO_MANY_TEXTURES);
	const textures: GltfTexture[] = images.map((image) => {
		let data: Uint8Array;
		if (typeof image.uri === "string") {
			const decoded = dataUri(image.uri);
			if (!decoded) return reject(MODEL_EXTERNAL);
			data = decoded.bytes;
			packed = true;
		} else if (typeof image.bufferView === "number") {
			const bv = json.bufferViews?.[image.bufferView];
			const buffer = typeof bv?.buffer === "number" ? buffers[bv.buffer] : undefined;
			const offset = typeof bv?.byteOffset === "number" ? bv.byteOffset : 0;
			const length = typeof bv?.byteLength === "number" ? bv.byteLength : -1;
			if (!buffer || length < 0 || offset + length > buffer.byteLength) {
				return reject(MODEL_UNREADABLE);
			}
			data = buffer.subarray(offset, offset + length);
		} else {
			return reject(MODEL_UNREADABLE);
		}
		const mime = textureMimeOf(data);
		if (!mime) return reject(MODEL_COMPRESSED);
		return { mime, bytes: data };
	});

	const glb = format === "glb" && !packed ? bytes : packGlb(json, buffers, textures);
	return { format, mime: "model/gltf-binary", glb, textures };
}

/**
 * Pack a model whose buffers or images are `data:` URIs into one GLB: every buffer becomes a 4-byte
 * aligned run of the BIN chunk (each bufferView re-pointed at it), and every `data:` image becomes a
 * bufferView of its own. Nothing else in the document changes.
 */
function packGlb(json: GltfJson, buffers: Uint8Array[], textures: GltfTexture[]): Uint8Array {
	const parts: Uint8Array[] = [];
	let length = 0;
	const append = (data: Uint8Array): number => {
		const at = align4(length);
		if (at > length) parts.push(new Uint8Array(at - length));
		parts.push(data);
		length = at + data.length;
		return at;
	};
	const bases = buffers.map((b) => append(b));
	const bufferViews: GltfBufferView[] = (json.bufferViews ?? []).map((bv) => {
		const index = typeof bv.buffer === "number" ? bv.buffer : 0;
		const offset = typeof bv.byteOffset === "number" ? bv.byteOffset : 0;
		return { ...bv, buffer: 0, byteOffset: (bases[index] ?? 0) + offset };
	});
	const images: GltfImage[] = (json.images ?? []).map((image, i) => {
		if (typeof image.uri !== "string") return image;
		const texture = textures[i];
		const at = append(texture.bytes);
		bufferViews.push({ buffer: 0, byteOffset: at, byteLength: texture.bytes.length });
		const { uri: _uri, ...rest } = image;
		return { ...rest, bufferView: bufferViews.length - 1, mimeType: texture.mime };
	});
	const bin = new Uint8Array(align4(length));
	let at = 0;
	for (const part of parts) {
		bin.set(part, at);
		at += part.length;
	}
	const out: GltfJson = { ...json, buffers: bin.length ? [{ byteLength: bin.length }] : [] };
	if (bufferViews.length) out.bufferViews = bufferViews;
	if (images.length) out.images = images;
	return writeGlb(out, bin);
}

function parseJson(bytes: Uint8Array): GltfJson {
	try {
		const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) reject(MODEL_UNREADABLE);
		return parsed as GltfJson;
	} catch (error) {
		if (error instanceof MediaRejectedError) throw error;
		return reject(MODEL_UNREADABLE);
	}
}

/** Whether a library file looks like a glTF model by its name or its stored type. */
export function isGltfName(name: string, mime: string | null | undefined): boolean {
	return /\.(glb|gltf)$/i.test(name.trim()) || /^model\/gltf(-binary|\+json)$/i.test(mime ?? "");
}

// #endregion

// #region Library read

interface ModelSourceRow {
	id: string;
	display_name: string;
	original_name: string | null;
	mime_type: string;
	size_bytes: number;
	bucket_id: string;
	storage_path: string;
}

/**
 * One of the caller's own LIBRARY files that names itself a glTF model, re-read under their session
 * (a file that is not theirs is simply not found). `null` when it is not theirs, not finished, or not
 * a model. The bytes are proved by {@link inspectGltf}, not by the name.
 */
async function readLibraryModel(actor: ReadActor & { accessToken: string }, id: string) {
	const { data, error } = await getUserClient(actor.accessToken).schema("files").from("items")
		.select("id, display_name, original_name, mime_type, size_bytes, bucket_id, storage_path")
		.eq("id", id)
		.eq("owner_user_id", actor.userId)
		.eq("purpose", "library")
		.eq("status", "uploaded")
		.eq("source", "supabase")
		.is("deleted_at", null)
		.maybeSingle();
	if (error || !data) return null;
	const row = data as ModelSourceRow;
	const name = row.original_name || row.display_name;
	return isGltfName(name, row.mime_type) ? row : null;
}

// #endregion

// #region Write

/**
 * Publish one of the caller's library glTF models as a public portfolio item. The caller places the
 * rendition through its own door and retires it if that door refuses.
 */
export async function cutModelRendition(
	sourceFileId: string,
	actor: ReadActor,
	owner: RenditionOwner,
	displayName = "Portfolio model",
): Promise<ServiceResult<{ rendition: Rendition; sourceId: string }>> {
	if (!canReadLive(actor)) return fail(401, { message: "Sign in to add media." });
	const source = await readLibraryModel(actor, sourceFileId);
	if (!source) {
		return fail(404, {
			message: "That file isn't a 3D model in your library.",
			errors: { sourceAssetId: "not_found" },
		});
	}
	if (source.size_bytes > PORTFOLIO_LIMITS.modelMb * 1024 * 1024) {
		return fail(422, { message: MODEL_TOO_LARGE, errors: { sourceAssetId: "unsupported" } });
	}
	const id = crypto.randomUUID();
	const rendition: Rendition = { id, bucket: "showcase", paths: [] };
	try {
		const bytes = await downloadObject(source.bucket_id, source.storage_path);
		if (!bytes) throw new MediaUnavailableError("That file couldn't be read. Try another.");
		const model = inspectGltf(bytes);
		// Nothing reaches a public bucket unscreened (T&S SN3): every texture, as the picture it is.
		for (const texture of model.textures) {
			await screenForPublication({
				bytes: texture.bytes,
				mime: texture.mime,
				purpose: "showcase",
				itemId: source.id,
				actorUserId: actor.userId,
				override: actor.moderationOverride ?? null,
			});
		}
		const location = renditionLocation("showcase", owner.id, id, "model.glb");
		if (
			!await uploadObject("showcase", location.path, model.glb, model.mime, { immutable: true })
		) {
			throw new MediaUnavailableError("The model couldn't be stored.");
		}
		rendition.paths.push(location.path);
		const metadata: AssetMetadata = {
			version: ASSET_METADATA_VERSION as 1,
			source: "server",
			extractedAt: new Date().toISOString(),
			media: { kind: "generic" },
			notes: [
				`glTF 2.0 from a .${model.format}; ${model.textures.length} embedded texture(s) screened`,
			],
		};
		const inserted = await getServiceClient().schema("files").from("items").insert({
			id,
			owner_user_id: owner.type === "user" ? owner.id : actor.userId,
			owner_type: owner.type,
			owner_entity_id: owner.type === "user" ? null : owner.id,
			bucket_id: "showcase",
			storage_path: location.path,
			display_name: displayName,
			original_name: source.original_name || source.display_name,
			mime_type: model.mime,
			size_bytes: model.glb.byteLength,
			category: "3D",
			metadata,
			status: "uploaded",
			visibility: "public",
			source: "supabase",
			purpose: "showcase",
			derived_from_id: source.id,
		});
		if (inserted.error) throw new MediaUnavailableError("The model couldn't be recorded.");
		return ok({ rendition, sourceId: source.id });
	} catch (error) {
		await retireRendition(rendition);
		const refusal = renditionRefusal(error);
		return fail(refusal.status, { message: refusal.message, errors: refusal.errors });
	}
}

// #endregion
