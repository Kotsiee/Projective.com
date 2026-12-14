import { statSync } from "node:fs";
import process from "node:process";
import {
	type DecoderEvents,
	type DecoderHandle,
	decoderSandbox,
	decoderSandboxProblem,
	spawnDecoder,
} from "./decoder-sandbox.ts";
import type { ImageJob, ImageJobOutput, ImageJobReply, ImageJobRequest } from "./image-jobs.ts";

/**
 * MediaPipeline — runs image jobs in a small pool of decoder sandboxes, off the request thread.
 *
 * ## Why a sandbox, and why it is loaded by URL
 *
 * Decoding a phone photo is most of a second of CPU, and the SSR server renders every other request
 * on the same event loop — inline, one avatar upload would freeze every page load for its duration.
 * A decoder runs it in parallel, in the sandbox `decoder-sandbox.ts` starts: a read-only Deno Worker,
 * or on Node a child process under the permission model, with no env, net, write or child process.
 * The decoder module is loaded by URL rather than imported, which keeps it (and its WASM codec
 * libraries) OUT of the Vite SSR graph and the production bundle: the runtime loads it natively from
 * source, the same in `deno task dev`, `deno serve` and `deno test`.
 *
 * {@link workerUrl} therefore resolves the module on disk: beside this file when this file is itself
 * running from source (tests, dev), otherwise from the repository root (the production server runs
 * the built bundle from the repo root, where the source still is). If neither exists the pipeline
 * reports itself unavailable — a named refusal, never a silent inline fallback that would bring the
 * blocking back. So does a Node whose permission model cannot sandbox the decoder
 * (`decoderSandboxProblem`): the decoder never runs unsandboxed.
 *
 * ## Pool
 *
 * {@link POOL_SIZE} workers, each handed ONE job at a time (a job's peak memory is a few full-size
 * RGBA copies, so two concurrent jobs per worker would double it for no throughput). Further jobs
 * queue in order, at most {@link MAX_QUEUED} of them: past that a job is refused at once as
 * unavailable (a 503 and a retry for the uploader), so a burst cannot queue unbounded memory (T&S SN2,
 * SEC V5). A queued job that has not started within {@link QUEUE_DEADLINE_MS} is failed the same way.
 * A job that exceeds {@link JOB_TIMEOUT_MS} is failed and its worker replaced — a wedged decoder must
 * not keep its slot. A worker that crashes fails its job and is replaced.
 */

// #region Configuration

/** Concurrent jobs across the server. Two keeps a burst moving without starving the SSR thread. */
export const POOL_SIZE = 2;

/** The longest a single job may run before its worker is replaced. */
export const JOB_TIMEOUT_MS = 90_000;

/** Jobs that may wait for a worker; one more is refused as unavailable (SEC V5). */
export const MAX_QUEUED = 8;

/** The longest a job may wait for a worker before it is failed as unavailable (SEC V5). */
export const QUEUE_DEADLINE_MS = 30_000;

/** What the uploader reads when the pipeline is full. */
export const PIPELINE_BUSY = "We're processing a lot of pictures right now. Try again in a moment.";

/** The decoder module, relative to the repository root. */
const WORKER_FROM_ROOT = "packages/backend/services/media/image-worker.ts";

// #endregion

// #region Errors

/** A refusal of the INPUT — the message is written for the person who uploaded it. */
export class MediaRejectedError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "MediaRejectedError";
	}
}

/** The pipeline itself could not run the job (no decoder, a crash, a timeout). */
export class MediaUnavailableError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "MediaUnavailableError";
	}
}

// #endregion

// #region Decoder resolution

let resolvedUrl: URL | null | undefined;

function fileExists(url: URL): boolean {
	try {
		return statSync(url).isFile();
	} catch {
		return false;
	}
}

/** Resolve the decoder module on disk (see the module note); `null` when it cannot be found. */
export function workerUrl(): URL | null {
	if (resolvedUrl !== undefined) return resolvedUrl;
	const candidates: URL[] = [];
	try {
		const beside = new URL("./image-worker.ts", import.meta.url);
		if (beside.protocol === "file:") candidates.push(beside);
	} catch { /* a non-hierarchical import.meta.url — fall through to the repo root */ }
	try {
		const root = process.cwd().replace(/\\/g, "/").replace(/\/+$/, "");
		candidates.push(new URL(`file:///${root.replace(/^\/+/, "")}/${WORKER_FROM_ROOT}`));
	} catch { /* no cwd — nothing more to try */ }
	resolvedUrl = candidates.find(fileExists) ?? null;
	return resolvedUrl;
}

// #endregion

// #region Pool

interface Pending {
	resolve: (result: unknown) => void;
	reject: (error: Error) => void;
	timer: ReturnType<typeof setTimeout>;
}

interface Slot {
	decoder: DecoderHandle;
	busy: boolean;
	current: number | null;
}

interface Queued {
	job: ImageJob;
	resolve: (result: unknown) => void;
	reject: (error: Error) => void;
	/** Fails the job if it is still waiting at {@link QUEUE_DEADLINE_MS}. */
	deadline: ReturnType<typeof setTimeout>;
}

const slots: Slot[] = [];
const pending = new Map<number, Pending>();
const queue: Queued[] = [];
let nextId = 1;

function spawn(url: URL): Slot {
	// The decoder reports only after this function has returned the slot it refers to.
	const events: DecoderEvents = {
		onMessage(data) {
			const reply = data as ImageJobReply;
			const entry = pending.get(reply.id);
			if (!entry) return;
			clearTimeout(entry.timer);
			pending.delete(reply.id);
			slot.busy = false;
			slot.current = null;
			if (reply.ok) entry.resolve(reply.result);
			else entry.reject(reply.rejection ? new MediaRejectedError(reply.message) : new MediaUnavailableError(reply.message));
			pump();
		},
		onCrash(reason) {
			retire(slot, new MediaUnavailableError(`The media worker crashed: ${reason}`));
		},
	};
	const slot: Slot = { decoder: spawnDecoder(url, events), busy: false, current: null };
	return slot;
}

let sandboxWarned = false;

/** Whether this server can start a decoder; on Node, says once in the log why it cannot. */
function sandboxAvailable(): boolean {
	const problem = decoderSandboxProblem();
	if (problem && decoderSandbox() === "node-process" && !sandboxWarned) {
		sandboxWarned = true;
		console.warn(`[media] media processing is off: ${problem}`);
	}
	return problem === null;
}

/** Fail a slot's in-flight job, terminate it, and let the queue respawn a replacement. */
function retire(slot: Slot, error: Error): void {
	const id = slot.current;
	if (id !== null) {
		const entry = pending.get(id);
		if (entry) {
			clearTimeout(entry.timer);
			pending.delete(id);
			entry.reject(error);
		}
	}
	try {
		slot.decoder.terminate();
	} catch { /* already gone */ }
	const at = slots.indexOf(slot);
	if (at >= 0) slots.splice(at, 1);
	pump();
}

function pump(): void {
	while (queue.length > 0) {
		let slot = slots.find((s) => !s.busy);
		if (!slot && slots.length < POOL_SIZE) {
			const url = workerUrl();
			if (!url || !sandboxAvailable()) {
				for (const q of queue.splice(0)) {
					clearTimeout(q.deadline);
					q.reject(new MediaUnavailableError("Media processing isn't available on this server."));
				}
				return;
			}
			slot = spawn(url);
			slots.push(slot);
		}
		if (!slot) return;
		const next = queue.shift()!;
		clearTimeout(next.deadline);
		const id = nextId++;
		slot.busy = true;
		slot.current = id;
		const owner = slot;
		const timer = setTimeout(() => {
			retire(owner, new MediaUnavailableError("Processing this file took too long."));
		}, JOB_TIMEOUT_MS);
		pending.set(id, { resolve: next.resolve, reject: next.reject, timer });
		// Copy into a fresh buffer the decoder can take ownership of; the caller keeps its own bytes.
		const bytes = next.job.bytes.slice();
		const request: ImageJobRequest = { id, job: { ...next.job, bytes } };
		owner.decoder.post(request, [bytes.buffer]);
	}
}

// #endregion

// #region Public API

export const MediaPipeline = {
	/**
	 * Run one image job. Resolves with the encoded outputs; rejects with {@link MediaRejectedError}
	 * when the INPUT is refused (not a readable picture, too large) and {@link MediaUnavailableError}
	 * when the pipeline could not run it.
	 */
	run<J extends ImageJob>(job: J): Promise<ImageJobOutput<J>> {
		return new Promise<unknown>((resolve, reject) => {
			// A job no free worker can take now waits only while the queue has room (SEC V5).
			const idle = slots.some((s) => !s.busy) || slots.length < POOL_SIZE;
			if (!idle && queue.length >= MAX_QUEUED) {
				reject(new MediaUnavailableError(PIPELINE_BUSY));
				return;
			}
			const entry: Queued = {
				job,
				resolve,
				reject,
				deadline: setTimeout(() => {
					const at = queue.indexOf(entry);
					if (at === -1) return;
					queue.splice(at, 1);
					reject(new MediaUnavailableError(PIPELINE_BUSY));
				}, QUEUE_DEADLINE_MS),
			};
			queue.push(entry);
			pump();
		}) as Promise<ImageJobOutput<J>>;
	},

	/** Terminate every decoder — for tests and a clean shutdown. Pending jobs are failed. */
	shutdown(): void {
		// The queue first: retiring a slot pumps the queue, which would otherwise spawn a replacement.
		for (const q of queue.splice(0)) {
			clearTimeout(q.deadline);
			q.reject(new MediaUnavailableError("The media pipeline shut down."));
		}
		for (const slot of [...slots]) retire(slot, new MediaUnavailableError("The media pipeline shut down."));
	},
};

// #endregion
