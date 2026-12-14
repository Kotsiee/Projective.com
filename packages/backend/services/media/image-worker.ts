import { serveDecoder } from "./decoder-host.ts";
import {
	type ImageJobReply,
	type ImageJobRequest,
	runImageJob,
	transferablesOf,
} from "./image-jobs.ts";
import { ImageRejection } from "./image-codec.ts";

/**
 * image-worker — the media pipeline's decoder entry.
 *
 * Started by `pipeline.ts` inside the decoder sandbox (`decoder-sandbox.ts`: a Deno Worker with
 * read access only, or a Node child process under the permission model), so this module and
 * everything it imports (the `@jsquash` codecs, omggif) are loaded by the runtime NATIVELY, outside
 * the Vite SSR module graph and outside the production bundle. That is deliberate twice over: a
 * CPU-bound decode never blocks the request thread, and the WASM codec libraries never pass through
 * a bundler that would have to relocate their `.wasm` files.
 *
 * Protocol: one request `{ id, job }` in, one reply `{ id, ok, result | message, rejection }` out.
 * In a Worker the encoded buffers are TRANSFERRED back rather than copied.
 */

serveDecoder(async (message) => {
	const { id, job } = message as ImageJobRequest;
	try {
		const result = await runImageJob(job);
		const reply: ImageJobReply = { id, ok: true, result };
		return { reply, transfer: transferablesOf(result) };
	} catch (err) {
		const reply: ImageJobReply = {
			id,
			ok: false,
			rejection: err instanceof ImageRejection,
			message: err instanceof Error ? err.message : String(err),
		};
		return { reply };
	}
});
