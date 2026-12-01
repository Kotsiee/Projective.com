import type { JoinStore } from "./wizardStore.ts";

/**
 * Whether `/join` may show the Google One Tap prompt now: an individual's sign-up that is not under
 * the under-13 lock. Enterprise sign-up is corporate-credential based, a Google arrival already
 * holds its identity, and the two completion states are signed in. The page handler refuses the
 * last two and the server's lock (`oneTapConfigFor`); the wizard re-checks live, because its account
 * type and the tab's own lock change after the page loads.
 */
export function offersOneTap(store: JoinStore): boolean {
	return !store.isEnterprise.value && !store.ageLocked.value && !store.isOAuth &&
		!store.ownerCompletion && !store.termsCompletion;
}
