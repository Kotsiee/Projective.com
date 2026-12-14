import type { clientKey } from "@web/utils/client-key.ts";

/**
 * remote-addr — the type of a request's transport address (`ctx.info.remoteAddr`) as the per-IP key
 * reads it. It is taken from {@link clientKey}'s own parameter, so the code that passes an address on
 * names no runtime's type and follows `client-key.ts` when that file changes the shape it accepts.
 */

// #region Remote address
/** A request's transport address, exactly as {@link clientKey} accepts it. */
export type RemoteAddr = Parameters<typeof clientKey>[0];
// #endregion
