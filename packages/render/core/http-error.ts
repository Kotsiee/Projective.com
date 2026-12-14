/**
 * Fresh's `HttpError`, the one class both `fresh` and `fresh/runtime` export under
 * `PAGE_RENDERER=own` (Decision #756 (G)(6), RT9). An error page reads `ctx.error.status` from it;
 * any other error answers 500.
 */

import type { ErrorStatus } from "@std/http/status";

export type { ErrorStatus };

/** An error that carries the HTTP status the error page answers with. */
export class HttpError extends Error {
	/** The status the error page answers with. */
	status: ErrorStatus;

	/** An error answering `status`, with an optional message and cause. */
	constructor(status: ErrorStatus, message?: string, options?: ErrorOptions) {
		super(message, options);
		this.name = this.constructor.name;
		this.status = status;
	}
}
