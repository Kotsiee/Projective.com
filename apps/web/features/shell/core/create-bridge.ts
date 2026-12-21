import { createHref, type CreateRequest } from "./create-request.ts";

/**
 * create-bridge — how a control that is not a link opens a create modal: `openCreateModal({ entity:
 * "project", type: "task" })`. A link needs no call, because the global host takes a press on any
 * create address itself (`create-request.ts`).
 *
 * A window event rather than an import of the modals, so a control never pulls a form into its
 * island's bundle. The event is cancelable: the mounted `CreateHost` claims it with
 * `preventDefault()`. Where nothing claims it, the bridge navigates to the create's own address, so
 * the control always does something.
 */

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
