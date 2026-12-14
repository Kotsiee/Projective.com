/**
 * The client build as the server reads it (Decision #756 (C)(3), RT9): the boot module, the client
 * entry's stylesheets, each island's chunk, export and stylesheets, and the static-file table. The
 * `projective:islands` Vite plugin writes this module's content when it builds the server; on its
 * own the module is empty, which is what a type-check or a unit test sees.
 */

import type { ClientAssets } from "./island.ts";
import type { StaticFileEntry } from "./middlewares.ts";

/** The client build: {@link ClientAssets} and every file static serving answers for. */
export interface BuildAssets extends ClientAssets {
	staticFiles: [string, StaticFileEntry][];
}

const assets: BuildAssets = { boot: "", entryAssets: [], islands: {}, staticFiles: [] };

export default assets;
