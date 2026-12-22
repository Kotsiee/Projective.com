import { createHref, type CreateRequest } from "./create-request.ts";
import type { CreatedRecord } from "./created-record.ts";

/**
 * create-bridge — the global create host's two window events.
 *
 * **Open.** How a control that is not a link opens a create modal: `openCreateModal({ entity:
 * "project", type: "task" })`. A link needs no call, because the global host takes a press on any
 * create address itself (`create-request.ts`).
 *
 * **Created.** How a list on the page learns that something it shows now exists: `onCreated()`. The
 * reader stays on the page after a create, so the page has to catch up instead of being reloaded.
 *
 * A window event rather than an import of the modals, so a control never pulls a form into its
 * island's bundle. The event is cancelable: the mounted `CreateHost` claims it with
 * `preventDefault()`. Where nothing claims it, the bridge navigates to the create's own address, so
 * the control always does something.
 */

// #region Open
/** The event name. */
export const CREATE_OPEN_EVENT = "pj:create-open";

/** What an open request carries. */
export interface CreateOpenDetail {
	request: CreateRequest;
	/** Called once the modal has closed, whether or not something was created. */
	onClosed?: () => void;
}

/** Open a create modal over the current page. Returns whether a host took it. */
export function openCreateModal(request: CreateRequest, onClosed?: () => void): boolean {
	let claimed = false;
	try {
		const event = new CustomEvent<CreateOpenDetail>(CREATE_OPEN_EVENT, {
			detail: { request, onClosed },
			cancelable: true,
		});
		claimed = globalThis.dispatchEvent(event) === false;
	} catch {
		claimed = false;
	}
	if (!claimed) globalThis.location?.assign(createHref(request));
	return claimed;
}

/**
 * Subscribe to open requests. The listener returns `true` to claim one, and the bridge then does not
 * navigate. Returns an unsubscribe.
 */
export function onOpenCreateModal(listener: (detail: CreateOpenDetail) => boolean): () => void {
	const handle = (event: Event) => {
		const detail = (event as CustomEvent<CreateOpenDetail>).detail;
		if (detail && listener(detail)) event.preventDefault();
	};
	globalThis.addEventListener(CREATE_OPEN_EVENT, handle);
	return () => globalThis.removeEventListener(CREATE_OPEN_EVENT, handle);
}
// #endregion

// #region Created
/** Fired once something has been created. */
export const CREATED_EVENT = "pj:created";

/** Tell the page something was created. Called by the create host alone. */
export function announceCreated(record: CreatedRecord): void {
	globalThis.dispatchEvent(new CustomEvent<CreatedRecord>(CREATED_EVENT, { detail: record }));
}

/**
 * Hear about everything created over this page. The write has already dropped its feature's cached
 * reads, so a listener only has to read again. Returns an unsubscribe.
 */
export function onCreated(listener: (record: CreatedRecord) => void): () => void {
	const handle = (event: Event) => {
		const record = (event as CustomEvent<CreatedRecord>).detail;
		if (record) listener(record);
	};
	globalThis.addEventListener(CREATED_EVENT, handle);
	return () => globalThis.removeEventListener(CREATED_EVENT, handle);
}
// #endregion
