import { signal } from "@preact/signals";
import { useToast } from "@projective/ui/feedback";
import type { CalendarEvent } from "@projective/types/scheduling";
import { absoluteHref } from "@projective/ui/navigation";
import { eventDetailsText } from "../core/event-details.ts";

/**
 * Whether a body has to mount a toast host for a copied link to speak through: one module signal feeds
 * every host, so a calendar's body mounts one only when the shell has none.
 */
export const entryToastHost = signal(false);

/** What an entry's menu copies, each answering out loud whether it landed. */
export interface EntryClipboard {
	/** Say whether the menu's own Copy link landed. */
	linkCopied: (ok: boolean) => void;
	/** Copy the entry as plain text: its title, when, where, and the address that opens it. */
	copyDetails: (event: CalendarEvent, tz: string, link: string) => Promise<void>;
}

/** The clipboard rows of an entry's menu, on every calendar that draws one. */
export function useEntryClipboard(): EntryClipboard {
	const toast = useToast();
	const say = (ok: boolean, done: string, failed: string): void => {
		if (!document.querySelector(".ui-toast")) entryToastHost.value = true;
		toast.show({
			severity: ok ? "success" : "warning",
			summary: ok ? done : failed,
			life: 3000,
		});
	};
	return {
		linkCopied: (ok) => say(ok, "Link copied", "Couldn't copy the link"),
		copyDetails: async (event, tz, link) => {
			let ok = true;
			try {
				await navigator.clipboard.writeText(eventDetailsText(event, tz, absoluteHref(link)));
			} catch {
				ok = false;
			}
			say(ok, "Details copied", "Couldn't copy the details");
		},
	};
}
