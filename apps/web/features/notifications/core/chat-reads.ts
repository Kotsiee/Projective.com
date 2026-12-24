import { signal } from "@preact/signals";

/**
 * chat-reads — how the inbox learns that a chat was just read (Decision #803).
 *
 * The server reads a chat's message notices with the chat (`comms.mark_dm_read`,
 * `comms.mark_room_read`), so the badge summary this page holds is out of date the moment a read mark
 * is accepted. The two senders (`messaging/core/read-marks`, `projects/core/chat-read-marks`) say so
 * here, and the page's one poller (`startInboxPolling`) re-reads the summary. Its own module, with
 * nothing else in it, so a sender does not pull the inbox in.
 */

/** Bumped each time the server accepts a chat's read mark. */
export const chatReads = signal(0);

/** Say that a chat's read mark was accepted. */
export function chatWasRead(): void {
	chatReads.value++;
}
