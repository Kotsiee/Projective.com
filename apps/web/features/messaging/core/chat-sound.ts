import { MessagingService } from "./MessagingService.ts";

/**
 * chat-sound — the Messaging setting "Chat sound" (`notifications.sound`, CAS D1's sound half): a
 * short chime when someone else's message reaches an open chat in a visible tab. Never for one's own
 * message, never in a hidden tab, and never while the setting is off.
 *
 * The setting is read once through `GET /api/messaging/settings` and trusted for a minute; Settings →
 * Messaging hands a saved value straight here ({@link rememberChatSound}), so switching it off is
 * heard at once. A failed read keeps the chat quiet, because a sound nobody asked for is the worse
 * mistake. A browser that refuses to play before the person has interacted with the page refuses
 * silently.
 */

/** The chime, served from `apps/web/static/` (a 0.25 s, 16 kHz mono WAV). */
export const CHAT_SOUND_URL = "/sounds/chat-message.wav";

/** How long a read of the setting is trusted. */
const SETTING_TTL_MS = 60_000;

/** At most one chime in this window, however many messages land in it. */
const CHIME_GAP_MS = 1_500;

let setting: { on: boolean; at: number } | null = null;
let reading: Promise<boolean> | null = null;
let lastChime = 0;
let audio: HTMLAudioElement | null = null;

/** Record the setting as just saved, so the next arrival obeys it without a read. */
export function rememberChatSound(on: boolean): void {
	setting = { on, at: Date.now() };
}

/** Whether the setting is on: the remembered value while fresh, else one shared read. */
function soundOn(): Promise<boolean> {
	if (setting && Date.now() - setting.at < SETTING_TTL_MS) return Promise.resolve(setting.on);
	reading ??= MessagingService.settings().then((res) => {
		const on = res.ok && res.data ? res.data.settings.notifications.sound : false;
		setting = { on, at: Date.now() };
		return on;
	}).finally(() => {
		reading = null;
	});
	return reading;
}

/** Play the chime for a message from someone else, when the setting is on and the tab is visible. */
export async function playChatSound(
	doc: Pick<Document, "visibilityState"> = document,
): Promise<void> {
	if (doc.visibilityState !== "visible") return;
	if (!(await soundOn())) return;
	const now = Date.now();
	if (doc.visibilityState !== "visible" || now - lastChime < CHIME_GAP_MS) return;
	lastChime = now;
	try {
		audio ??= new Audio(CHAT_SOUND_URL);
		audio.currentTime = 0;
		await audio.play();
	} catch {
		// Autoplay refused before any interaction, or no audio device: the message still landed.
	}
}
