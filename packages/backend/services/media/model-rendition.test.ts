import { assertEquals, assertStrictEquals, assertThrows } from "@std/assert";
import {
	inspectGltf,
	isGltfName,
	MODEL_COMPRESSED,
	MODEL_EXTERNAL,
	MODEL_TOO_MANY_TEXTURES,
	MODEL_UNREADABLE,
	textureMimeOf,
} from "./model-rendition.ts";
import { MediaRejectedError } from "./pipeline.ts";

/**
 * model-rendition_test — what a portfolio glTF model must be before it is published (Decision #688):
 * self-contained glTF 2.0, no compressed payload, every texture handed to the gate as the picture it
 * really is.
 */

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);

function pad4(bytes: Uint8Array, fill: number): Uint8Array {
	const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4).fill(fill);
	padded.set(bytes);
	return padded;
}

/** A GLB container: header, JSON chunk, optional BIN chunk. */
function glb(json: unknown, bin?: Uint8Array): Uint8Array {
	const jsonBytes = pad4(new TextEncoder().encode(JSON.stringify(json)), 0x20);
	const binBytes = bin ? pad4(bin, 0) : null;
	const length = 12 + 8 + jsonBytes.length + (binBytes ? 8 + binBytes.length : 0);
	const out = new Uint8Array(length);
	const view = new DataView(out.buffer);
	view.setUint32(0, 0x46546c67, true);
	view.setUint32(4, 2, true);
	view.setUint32(8, length, true);
	view.setUint32(12, jsonBytes.length, true);
	view.setUint32(16, 0x4e4f534a, true);
	out.set(jsonBytes, 20);
	if (binBytes) {
		const at = 20 + jsonBytes.length;
		view.setUint32(at, binBytes.length, true);
		view.setUint32(at + 4, 0x004e4942, true);
		out.set(binBytes, at + 8);
	}
	return out;
}

const base = { asset: { version: "2.0" }, meshes: [{ primitives: [] }] };

function rejects(bytes: Uint8Array, message: string): void {
	const error = assertThrows(() => inspectGltf(bytes), MediaRejectedError);
	assertEquals(error.message, message);
}

Deno.test("a GLB with an embedded texture passes and hands the texture to the gate", () => {
	const bin = new Uint8Array([...PNG]);
	const model = glb({
		...base,
		buffers: [{ byteLength: bin.length }],
		bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.length }],
		images: [{ bufferView: 0, mimeType: "image/png" }],
	}, bin);
	const out = inspectGltf(model);
	assertEquals(out.format, "glb");
	assertEquals(out.mime, "model/gltf-binary");
	assertEquals(out.textures.length, 1);
	assertEquals(out.textures[0].mime, "image/png");
	// A self-contained GLB is published as it came.
	assertStrictEquals(out.glb, model);
});

Deno.test("a texture's format is read from its bytes, not its declaration", () => {
	const bin = new Uint8Array([...JPEG]);
	const out = inspectGltf(glb({
		...base,
		buffers: [{ byteLength: bin.length }],
		bufferViews: [{ buffer: 0, byteLength: bin.length }],
		images: [{ bufferView: 0, mimeType: "image/png" }],
	}, bin));
	assertEquals(out.textures[0].mime, "image/jpeg");
});

Deno.test("a self-contained .gltf is packed into one GLB the page loads without data: fetches", () => {
	const png64 = btoa(String.fromCharCode(...PNG));
	const json = {
		...base,
		buffers: [
			{ uri: "data:application/octet-stream;base64,AAAA", byteLength: 3 },
			{ uri: "data:application/octet-stream;base64,AQID", byteLength: 3 },
		],
		bufferViews: [{ buffer: 0, byteLength: 3 }, { buffer: 1, byteOffset: 1, byteLength: 2 }],
		images: [{ uri: `data:image/png;base64,${png64}`, name: "albedo" }],
	};
	const out = inspectGltf(new TextEncoder().encode(JSON.stringify(json)));
	assertEquals(out.format, "gltf");
	assertEquals(out.mime, "model/gltf-binary");
	assertEquals(out.textures.length, 1);
	// The packed GLB is itself a model that passes, with every uri gone and the image a bufferView.
	const again = inspectGltf(out.glb);
	assertEquals(again.format, "glb");
	assertStrictEquals(again.glb, out.glb);
	assertEquals(again.textures[0].bytes, PNG);
	const view = new DataView(out.glb.buffer, out.glb.byteOffset);
	const packed = JSON.parse(
		new TextDecoder().decode(out.glb.subarray(20, 20 + view.getUint32(12, true))),
	);
	assertEquals(packed.buffers.length, 1);
	assertEquals(packed.bufferViews[1], { buffer: 0, byteOffset: 5, byteLength: 2 });
	assertEquals(packed.images[0], { name: "albedo", bufferView: 2, mimeType: "image/png" });
	// The second buffer's run starts 4-byte aligned, so its bytes sit where the view now points.
	const bin = out.glb.subarray(20 + view.getUint32(12, true) + 8);
	assertEquals([...bin.subarray(5, 7)], [2, 3]);
});

Deno.test("anything loaded from elsewhere is refused", () => {
	rejects(
		new TextEncoder().encode(JSON.stringify({ ...base, buffers: [{ uri: "mesh.bin" }] })),
		MODEL_EXTERNAL,
	);
	rejects(
		new TextEncoder().encode(
			JSON.stringify({ ...base, images: [{ uri: "https://example.com/t.png" }] }),
		),
		MODEL_EXTERNAL,
	);
});

Deno.test("compressed geometry or textures are refused", () => {
	rejects(glb({ ...base, extensionsUsed: ["KHR_draco_mesh_compression"] }), MODEL_COMPRESSED);
	rejects(glb({ ...base, extensionsRequired: ["KHR_texture_basisu"] }), MODEL_COMPRESSED);
	rejects(glb({ ...base, extensionsUsed: ["EXT_meshopt_compression"] }), MODEL_COMPRESSED);
	// A texture that is no picture the gate can decode is a texture nobody screened.
	const bin = new Uint8Array([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb]);
	rejects(
		glb({
			...base,
			buffers: [{ byteLength: bin.length }],
			bufferViews: [{ buffer: 0, byteLength: bin.length }],
			images: [{ bufferView: 0, mimeType: "image/png" }],
		}, bin),
		MODEL_COMPRESSED,
	);
});

Deno.test("glTF 1.0, a model with no mesh, and junk are unreadable", () => {
	rejects(glb({ asset: { version: "1.0" }, meshes: [{}] }), MODEL_UNREADABLE);
	rejects(glb({ asset: { version: "2.0" } }), MODEL_UNREADABLE);
	rejects(new TextEncoder().encode("not a model"), MODEL_UNREADABLE);
	rejects(new Uint8Array([0x67, 0x6c, 0x54, 0x46, 1, 0, 0, 0, 12, 0, 0, 0]), MODEL_UNREADABLE);
});

Deno.test("a bufferView past its buffer is unreadable", () => {
	const bin = new Uint8Array([...PNG]);
	rejects(
		glb({
			...base,
			buffers: [{ byteLength: bin.length }],
			bufferViews: [{ buffer: 0, byteOffset: 8, byteLength: 64 }],
			images: [{ bufferView: 0, mimeType: "image/png" }],
		}, bin),
		MODEL_UNREADABLE,
	);
});

Deno.test("more textures than the gate screens is refused", () => {
	const images = Array.from({ length: 17 }, () => ({ uri: "data:image/png;base64,AAAA" }));
	rejects(glb({ ...base, images }), MODEL_TOO_MANY_TEXTURES);
});

Deno.test("textureMimeOf and isGltfName", () => {
	assertEquals(textureMimeOf(PNG), "image/png");
	assertEquals(textureMimeOf(JPEG), "image/jpeg");
	assertEquals(
		textureMimeOf(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])),
		"image/webp",
	);
	assertEquals(textureMimeOf(new Uint8Array([1, 2, 3])), null);
	assertEquals(isGltfName("Chair.GLB", "application/octet-stream"), true);
	assertEquals(isGltfName("scene", "model/gltf+json"), true);
	assertEquals(isGltfName("chair.obj", "model/obj"), false);
});
