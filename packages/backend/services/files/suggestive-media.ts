import { AsyncLocalStorage } from "node:async_hooks";
import type { MediaRef } from "@projective/types/files";
import { getUserClient, useMocks } from "../../core/supabase.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";

/**
 * suggestive-media — the viewer pass that keeps a picture with the suggestive mark from a viewer under
 * 18 (Decision #686; the owner's rule of 2026-12-03, "Explicit or suggestive content cannot ever be
 * shown to minors").
 *
 * ## Two halves
 *
 * - **The mark** is a fact about a picture: the publication gate scored one of NudeNet's covered labels
 *   at the suggestive tier (`files.publication_screenings.suggestive`, `files.fn_is_suggestive`), on the
 *   picture or on the library original it was cut from. It is the same for every viewer, so a read
 *   shared across viewers (the explore catalogue, read once for every visitor) may carry it:
 *   `files.fn_public_media_ref` adds `suggestive: true` to a marked reference.
 * - **The viewer** is withheld marked pictures when signed in and not provably 18 by their STORED date
 *   of birth (`files.fn_withholds_suggestive()` = `org.fn_is_minor(auth.uid())`, read under their own
 *   session). Never a request flag, a cookie or a token claim (`UserContext.restricted` is chrome,
 *   minted up to an hour earlier). A lookup that fails withholds (fail closed); a guest is no person
 *   and is shown what an adult is (#686 flag (a)).
 *
 * A read that runs under the viewer's own session needs neither: `fn_public_media_ref` answers `NULL`
 * for a marked picture there. This module is for the reads that do not: a shared cache, an anonymous
 * or service-role read. They ask {@link viewerWithholdsSuggestive} (the request's answer, asked once)
 * and drop every marked picture with {@link shownRef} / {@link withoutSuggestive} before it is mapped
 * to a URL.
 *
 * ## The request's viewer
 *
 * The global middleware opens {@link runForViewer} around every request, page and `/api` alike, with
 * a getter for the request's acting reader. Nothing is read until a shared read asks; the first ask
 * reads the viewer's stored date of birth once, and every later ask in the same request reuses it. A
 * synchronous caller ({@link viewerWithholdsSuggestiveNow}) is answered from that settled answer; one
 * that asks before it settles is withheld (fail closed) while the lookup runs. Outside any request (a
 * cron job, a warm-up) there is no viewer, and nothing is withheld from nobody.
 * Withholding renders the honest absence every surface already draws for a missing picture (an
 * initials avatar, a placeholder tile, no slide).
 */

// #region The viewer

/** `files.fn_withholds_suggestive()` under one access token; `null` when it did not answer. */
export type WithholdsLookup = (accessToken: string) => Promise<boolean | null>;

async function readWithholds(accessToken: string): Promise<boolean | null> {
	try {
		const { data, error } = await getUserClient(accessToken).schema("files").rpc(
			"fn_withholds_suggestive",
		);
		if (error || typeof data !== "boolean") {
			console.error(
				`[files:suggestive-media] fn_withholds_suggestive did not answer: ${
					error?.code ?? "no row"
				}`,
			);
			return null;
		}
		return data;
	} catch {
		return null;
	}
}

/** One answer per actor (one actor per request), so several shared reads ask the database once. */
const answers = new WeakMap<ReadActor, Promise<boolean>>();

/**
 * Whether this request's viewer is withheld marked pictures: signed in and not provably 18 by their
 * stored date of birth. A guest (no live session) is `false`; a lookup that fails is `true`.
 */
export function withholdsSuggestive(
	actor: ReadActor,
	lookup: WithholdsLookup = readWithholds,
): Promise<boolean> {
	if (!canReadLive(actor)) return Promise.resolve(false);
	// The fixture corpus has no database and no stored dates of birth: no viewer is restricted there.
	if (lookup === readWithholds && useMocks()) return Promise.resolve(false);
	const known = answers.get(actor);
	if (known) return known;
	const answer = lookup(actor.accessToken).then((withhold) => withhold ?? true);
	answers.set(actor, answer);
	return answer;
}

/** One request's viewer: how to find them, and the answer once asked. */
interface ViewerScope {
	actor: () => ReadActor;
	lookup: WithholdsLookup;
	answer?: Promise<boolean>;
	settled?: boolean;
}

const viewerScope = new AsyncLocalStorage<ViewerScope>();

/**
 * Run `fn` with `actor` as the request's viewer for the whole async subtree. `actor` is a getter, read
 * on the first ask, so a token a later guard renews is the one asked with.
 */
export function runForViewer<T>(
	actor: () => ReadActor,
	fn: () => T,
	lookup: WithholdsLookup = readWithholds,
): T {
	return viewerScope.run({ actor, lookup }, fn);
}

/** The scope's actor; a getter that throws reads as a viewer nobody could identify. */
function scopeActor(scope: ViewerScope): ReadActor | null {
	try {
		return scope.actor();
	} catch {
		return null;
	}
}

/** Start (or join) the scope's one lookup. */
function askScope(scope: ViewerScope): Promise<boolean> {
	if (!scope.answer) {
		const actor = scopeActor(scope);
		const answer = actor ? withholdsSuggestive(actor, scope.lookup) : Promise.resolve(true);
		scope.answer = answer.then((withhold) => {
			scope.settled = withhold;
			return withhold;
		});
	}
	return scope.answer;
}

/**
 * Whether this request's viewer is withheld marked pictures ({@link withholdsSuggestive}), asked once
 * per request. `false` outside any request.
 */
export function viewerWithholdsSuggestive(): Promise<boolean> {
	const scope = viewerScope.getStore();
	return scope ? askScope(scope) : Promise.resolve(false);
}

/**
 * {@link viewerWithholdsSuggestive}, synchronously, for a caller that cannot await: the settled answer
 * when there is one; a guest's `false`; otherwise `true` (fail closed) while the lookup it starts
 * runs. `false` outside any request.
 */
export function viewerWithholdsSuggestiveNow(): boolean {
	const scope = viewerScope.getStore();
	if (!scope) return false;
	if (scope.settled !== undefined) return scope.settled;
	const actor = scopeActor(scope);
	if (actor && !canReadLive(actor)) return false;
	if (actor && scope.lookup === readWithholds && useMocks()) return false;
	void askScope(scope);
	return true;
}
// #endregion

// #region The pass

/** Anything that carries the mark: a media reference, a mapped picture, a catalogue slide. */
export interface MaybeSuggestive {
	suggestive?: boolean | null;
}

/** A reference as this viewer may see it: `null` for a marked one when they are withheld it. */
export function shownRef<T extends MaybeSuggestive>(
	ref: T | null | undefined,
	withhold: boolean,
): T | null {
	if (!ref) return null;
	return withhold && ref.suggestive === true ? null : ref;
}

/** The pictures of a list this viewer may see, in order. */
export function withoutSuggestive<T extends MaybeSuggestive>(
	items: readonly T[],
	withhold: boolean,
): T[] {
	return withhold ? items.filter((item) => item.suggestive !== true) : [...items];
}

/** {@link shownRef} over a map of references (`files.get_public_media`'s answer). */
export function shownRefs(
	refs: ReadonlyMap<string, MediaRef>,
	withhold: boolean,
): ReadonlyMap<string, MediaRef> {
	if (!withhold) return refs;
	return new Map([...refs].filter(([, ref]) => ref.suggestive !== true));
}

function isMarked(value: unknown): boolean {
	return !!value && typeof value === "object" && !Array.isArray(value) &&
		(value as MaybeSuggestive).suggestive === true;
}

/**
 * A database document (an `org.get_profile_view` read made anonymously) as a withheld viewer may see
 * it: every marked reference becomes `null` in a field and is dropped from a list, which is the shape
 * `files.fn_public_media_ref` gives the same read made under that viewer's own session.
 */
export function stripSuggestive<T>(doc: T): T {
	const walk = (value: unknown): unknown => {
		if (Array.isArray(value)) return value.filter((entry) => !isMarked(entry)).map(walk);
		if (!value || typeof value !== "object") return value;
		if (isMarked(value)) return null;
		return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, walk(entry)]));
	};
	return walk(doc) as T;
}
// #endregion

// #region One stored picture

/** `files.fn_withheld_from_caller(item)` under one access token; `null` when it did not answer. */
export type ItemWithheldLookup = (accessToken: string, itemId: string) => Promise<boolean | null>;

async function readItemWithheld(accessToken: string, itemId: string): Promise<boolean | null> {
	try {
		const { data, error } = await getUserClient(accessToken).schema("files").rpc(
			"fn_withheld_from_caller",
			{ p_item_id: itemId },
		);
		return error || typeof data !== "boolean" ? null : data;
	} catch {
		return null;
	}
}

/**
 * Whether one stored picture is withheld from this caller: public, marked, and the caller is withheld
 * marked pictures — for a door that serves bytes by id (the media proxy). A guest is never withheld; a
 * lookup that fails withholds.
 */
export function itemWithheldFrom(
	actor: ReadActor,
	itemId: string,
	lookup: ItemWithheldLookup = readItemWithheld,
): Promise<boolean> {
	if (!canReadLive(actor)) return Promise.resolve(false);
	if (lookup === readItemWithheld && useMocks()) return Promise.resolve(false);
	return lookup(actor.accessToken, itemId).then((withheld) => withheld ?? true);
}
// #endregion
