/**
 * `node scripts/serve-build.ts <server.js> <port>` serves one build of the app as production does
 * (`deploy/listen.ts`), on a port of its own and on loopback only. `npm run page:parity` starts its two
 * builds with it, and `npm run share` the one it tunnels, under the permission flags of
 * `npm run serve` (`serveFlags`, `script-runtime.ts`); `deploy/server.ts` is the same for the one build
 * the image ships. Node runs it as it is, by stripping its types.
 */
import { resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { listen } from "../deploy/listen.ts";
import type { Handler } from "../deploy/listen.ts";

const [file, port] = process.argv.slice(2);
if (!file || !Number.isInteger(Number(port))) {
	console.error("usage: node scripts/serve-build.ts <server.js> <port>");
	process.exit(2);
}
const { default: app } = await import(pathToFileURL(resolve(file)).href) as {
	default: { fetch: Handler };
};
listen((request, info) => app.fetch(request, info), Number(port), "127.0.0.1");
