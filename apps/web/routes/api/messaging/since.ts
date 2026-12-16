import { define } from "@web/utils/state.ts";
import { sinceHandlers } from "@features/messaging/routes/since-handler.ts";

/**
 * `GET /api/messaging/since?ref=…[&channel=…]` with `If-None-Match: "<newest message id>"` — the
 * live-update long-poll an open chat holds (Decision #339, ruling N2; CAS M6). `ref` names a
 * conversation (its `cht-` ref), or with `channel` a project's room. `200` with the messages after the
 * anchor and a new `ETag`, or `304` once the 25 s hold passes with nothing new; without a shared store it
 * answers at once with `Retry-After: 5`. `no-store`; `401` for a guest; `404` for a chat the caller
 * cannot read. The handler and its contract live in `since-handler.ts`.
 */
export const handler = define.handlers(sinceHandlers());
