import { type ReadonlySignal, useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";

/** The slice of the Navigation API used here; a browser without it hears Back and Forward alone. */
interface NavigationLike {
	addEventListener(type: "currententrychange", listener: () => void): void;
	removeEventListener(type: "currententrychange", listener: () => void): void;
}

/**
 * useLivePath — the pathname on screen: the server's, then the address bar's. The Wallet, Home and
 * Settings swap their pages in place, so an island outside the swapped region outlives the path it was
 * rendered with.
 */
export function useLivePath(initial: string): ReadonlySignal<string> {
	const path = useSignal(initial);
	useEffect(() => {
		const read = () => (path.value = globalThis.location.pathname);
		const navigation = (globalThis as { navigation?: NavigationLike }).navigation;
		read();
		navigation?.addEventListener("currententrychange", read);
		globalThis.addEventListener("popstate", read);
		return () => {
			navigation?.removeEventListener("currententrychange", read);
			globalThis.removeEventListener("popstate", read);
		};
	}, []);
	return path;
}
