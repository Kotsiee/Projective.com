import { test } from "@projective/testing";
import { assert, assertEquals, assertMatch, assertRejects } from "@std/assert";
import { existsSync, rmSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import {
	decoderSandboxProblem,
	NODE_NET_PERMISSION_MAJOR,
	nodeDecoderArgv,
	spawnDecoder,
} from "./decoder-sandbox.ts";
import type { ImageJobReply } from "./image-jobs.ts";
import { MediaPipeline, MediaUnavailableError, workerUrl } from "./pipeline.ts";
import type { ProbeReport, ProbeRequest } from "./sandbox-probe.testing.ts";

// #region Fixtures

const NODE_MAJOR = Number(process.versions.node.split(".")[0]);
const PROBE = new URL("./sandbox-probe.testing.ts", import.meta.url);
const WRITTEN = new URL("./sandbox-probe.written", import.meta.url);
const ROOT = new URL("../../../../", import.meta.url);
const ENV_NAME = "DECODER_SANDBOX_PROBE";

/** What every probe is asked to try. */
const REQUEST: ProbeRequest = {
	envName: ENV_NAME,
	writeTo: WRITTEN.href,
	readOutside: new URL("package.json", ROOT).href,
	// A closed local port that fetch does not block on its own (port 9 is on the Fetch spec's list).
	netUrl: "http://127.0.0.1:49151/",
};

/**
 * A solid-colour RGBA PNG, built by hand, so the codecs run only inside the sandbox under test.
 */
function solidPng(width: number, height: number, rgba: readonly number[]): Uint8Array {
	const row = new Uint8Array(1 + width * 4);
	for (let x = 0; x < width; x++) row.set(rgba, 1 + x * 4);
	const raw = new Uint8Array(row.length * height);
	for (let y = 0; y < height; y++) raw.set(row, y * row.length);
	const header = new Uint8Array(13);
	new DataView(header.buffer).setUint32(0, width);
	new DataView(header.buffer).setUint32(4, height);
	header.set([8, 6, 0, 0, 0], 8);
	const chunks = [
		chunk("IHDR", header),
		chunk("IDAT", new Uint8Array(deflateSync(raw))),
		chunk("IEND", new Uint8Array()),
	];
	const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
	const out = new Uint8Array(signature.length + chunks.reduce((n, c) => n + c.length, 0));
	out.set(signature);
	chunks.reduce((at, c) => (out.set(c, at), at + c.length), signature.length);
	return out;
}

/** One PNG chunk: length, type, data, and the CRC-32 of type and data. */
function chunk(type: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + data.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, data.length);
	out.set(new TextEncoder().encode(type), 4);
	out.set(data, 8);
	let crc = 0xffffffff;
	for (const byte of out.subarray(4, 8 + data.length)) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
	}
	view.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0);
	return out;
}

/** Run one message through a sandboxed decoder at `entry`, and stop it. */
function exchange(entry: URL, message: unknown): Promise<unknown> {
	return new Promise((resolve, reject) => {
		const decoder = spawnDecoder(entry, {
			onMessage(data) {
				decoder.terminate();
				resolve(data);
			},
			onCrash(reason) {
				reject(new Error(`the decoder crashed: ${reason}`));
			},
		});
		decoder.post(message);
	});
}

/** Run the probe with a secret in this process's environment, and clean up after it. */
async function probe(): Promise<ProbeReport> {
	process.env[ENV_NAME] = "the service-role key stands in here";
	try {
		return await exchange(PROBE, REQUEST) as ProbeReport;
	} finally {
		delete process.env[ENV_NAME];
		if (existsSync(WRITTEN)) rmSync(WRITTEN);
	}
}

// #endregion

// #region The grant

test("decoder sandbox: the child is granted only the reads its code needs, and nothing else", () => {
	const entry = new URL("./image-worker.ts", import.meta.url);
	const argv = nodeDecoderArgv(entry);
	assertEquals(argv[0], "--permission");
	const reads = argv.filter((flag) => flag.startsWith("--allow-fs-read=")).map((flag) =>
		flag.slice(16)
	);
	const root = fileURLToPath(ROOT);
	const expected = [
		"packages/backend/services/media/",
		"packages/backend/package.json",
		"packages/backend/node_modules",
		"packages/types",
		"node_modules",
	].map((path) => fileURLToPath(new URL(path, ROOT)));
	assertEquals(
		reads.map((path) => path.replace(/[\\/]+$/, "")),
		expected.map((path) => path.replace(/[\\/]+$/, "")),
	);
	assert(
		!reads.some((path) => path.replace(/[\\/]+$/, "") === root.replace(/[\\/]+$/, "")),
		"never the app root",
	);
	const granting = argv.filter((flag) =>
		flag.startsWith("--allow-") && !flag.startsWith("--allow-fs-read=")
	);
	assertEquals(granting, [], "no write, child-process, worker, network, addon or WASI grant");
});

// #endregion

// #region What the child holds

test(
	"decoder sandbox: the child holds no env, write, child process or read outside its grant",
	async () => {
		const report = await probe();
		// Started with an empty environment: this process's variables never reach the child.
		assertEquals(report.env, "absent");
		assertEquals(report.write, "refused");
		assertEquals(report.child, "refused");
		assertEquals(report.readOutside, "refused");
		assertEquals(report.grants?.["fs.write"], false);
		assertEquals(report.grants?.child, false);
		assertEquals(report.grants?.worker, false);
		assert(!existsSync(WRITTEN), "nothing was written");
	},
);

test(
	"decoder sandbox: no network — refused from Node 25, and below it no decoder is started",
	async () => {
		if (NODE_MAJOR >= NODE_NET_PERMISSION_MAJOR) {
			assertEquals(decoderSandboxProblem(), null);
			const report = await probe();
			assertEquals(report.net, "refused");
			assertEquals(report.grants?.net, false);
			return;
		}
		assertMatch(decoderSandboxProblem() ?? "", /cannot refuse the decoder the network/);
		const refused = await MediaPipeline.run({
			kind: "ingest",
			bytes: new TextEncoder().encode("never decoded"),
			mime: "image/png",
		}).then(() => null, (error: Error) => error);
		assert(
			refused instanceof MediaUnavailableError,
			"the pool starts no decoder it cannot sandbox",
		);
		assertEquals(refused.message, "Media processing isn't available on this server.");
		MediaPipeline.shutdown();
	},
);

test(
	"decoder sandbox: a real job decodes inside the sandbox, so the codecs' WASM is within the grant",
	async () => {
		const entry = workerUrl();
		assert(entry, "the decoder module must resolve from source");
		const png = solidPng(900, 600, [20, 120, 220, 255]);
		const render = await exchange(entry, {
			id: 1,
			job: {
				kind: "render",
				bytes: png,
				mime: "image/png",
				purpose: "avatar",
				crop: { zoom: 2, rotation: 15, cx: 0, cy: 0 },
			},
		}) as ImageJobReply;
		assert(render.ok, render.ok ? "" : render.message);
		assert("tiers" in render.result);
		assertEquals(render.result.full!.width, render.result.full!.height);
		assertEquals(render.result.tiers.sm.width, 96);
		assert(render.result.blurhash);
		const refused = await exchange(entry, {
			id: 2,
			job: { kind: "ingest", bytes: new TextEncoder().encode("not a picture"), mime: "image/png" },
		}) as ImageJobReply;
		assertEquals(refused.ok, false);
		assert(!refused.ok && refused.rejection, "a refusal of the input names the input");
		await assertRejects(() =>
			exchange(new URL("./no-such-decoder.ts", import.meta.url), { id: 3 })
		);
	},
);

// #endregion
