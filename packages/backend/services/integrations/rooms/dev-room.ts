import type { MintedRoom } from "./adapters.ts";

/**
 * dev-room — the room a local build mints when its host has no conferencing account (Decision #700).
 *
 * No seeded persona holds a Google, Zoom or Microsoft connection, so without this a local walk could
 * never see a generated link, a Copy or a Regenerate. Under `DENO_ENV=development` only, a room with
 * no connection behind it is minted here instead: a real, joinable Jitsi room with a fresh unguessable
 * name, so `/meet/rom-…` opens a meeting end to end. Its meeting id carries {@link DEV_MEETING_PREFIX}
 * so the sync and join paths, which talk to a provider, leave it alone.
 *
 * Production never reaches this: {@link RoomBackendService} checks the environment, and the door that
 * queues such a room (`scheduling.dev_queue_entry_room`) is executable by the service role only.
 */

/** Marks a meeting id this file minted. No provider issues an id with it. */
export const DEV_MEETING_PREFIX = "dev-";

/** Whether this meeting id came from {@link mintDevRoom}. */
export function isDevMeeting(meetingId: string | null | undefined): boolean {
	return typeof meetingId === "string" && meetingId.startsWith(DEV_MEETING_PREFIX);
}

/** A new development room: a Jitsi room no one else can guess, open to whoever holds the link. */
export function mintDevRoom(): MintedRoom {
	const name = crypto.randomUUID().replaceAll("-", "");
	return {
		meetingId: `${DEV_MEETING_PREFIX}${name}`,
		hostId: null,
		joinUrl: `https://meet.jit.si/projective-dev-${name.slice(0, 20)}`,
		passcode: null,
		registration: false,
		guarded: false,
	};
}
