import type { JSX } from "preact";
import { useSignalEffect } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { Tooltip } from "@projective/ui/feedback";
import { openSettings } from "@features/settings/core/settings-bridge.ts";
import "../styles/profile.css";
import {
	anchorOfHash,
	type OwnerEdit,
	PREVIEW_PARAM,
	SETTINGS_ANCHOR,
} from "../core/owner-edit.ts";
import { isOwnerPreview, ownerPreview } from "../core/profile-state.ts";

/**
 * OwnerBar — the inline-end of the owner's one-row utility bar above their own `/[handle]` (Decision
 * #689, refining #687 and #439): two 40px circles on `--surface-1` with one hairline each — the
 * **Preview** toggle and **Settings**. On a team's or business's console Profile (Decision #715) a
 * third sits between them, **View public profile** (`globe`, the console's own glyph for that
 * address), a link to `/@handle`. The bar's inline-start is the way back and its centre the
 * Discovery Score's compact strip, both rendered by the layout.
 *
 * # Edit mode and Visitor preview
 *
 * The owner's page has two modes, and this toggle is the switch between them. **Edit mode** — the
 * default — is their page with every block editable where it stands and without the visitor's rig
 * (Hire, Add to project, Message, Follow); only the sections they edit on (Work, Experience) are
 * tabs. **Visitor preview** is the page exactly as a visitor reads it: no pencils, no empty
 * invitations, the rig back and all four tabs. The toggle is `aria-pressed` and shows its state
 * plainly: an open eye while editing ("look as a visitor"), a struck-through eye on the inverted
 * monochrome circle while previewing (`[aria-pressed="true"]` in `profile-edit.css`) — the
 * profile's chrome takes no brand fill (Decision #96).
 *
 * The mode is ONE fact — `ownerPreview` (`core/profile-state.ts`), read through `isOwnerPreview` by
 * every island on the page — and it is addressable: Visitor preview is `?preview=1`, kept in the
 * address with `replaceState` so a reload or a shared link opens the same view. The server-rendered
 * parts of the page follow it through `data-pf-mode` on the page's `.pf-scope` (a control that drives
 * server-rendered DOM acts on the DOM, §3 gate 11).
 *
 * An address that opens one of the owner's editors (`/@handle#skills`, the Discovery Score's steps)
 * is a request to edit: it leaves Visitor preview so the editor it names can open.
 *
 * Settings opens the account-level settings that are not edited on the page — Settings → Profile as
 * the contextual modal, or a workspace's console Settings for a team or business. It also takes the
 * one legacy address no block answers: `#privacy` (where `/[handle]/edit#privacy` now lands) opens
 * Settings → Profile, then leaves the address. Only a real problem is said — `note`, when the
 * owner's editors could not be read.
 */
export interface OwnerBarProps {
	/** A sentence for a real problem (the editors could not be read), else nothing. */
	note?: string | null;
	/** A team's or business's console Settings; absent, the person's own Settings → Profile. */
	consoleSettingsHref?: string | null;
	/**
	 * The public page (`/@handle`), on a console Profile only — the page the owner edits there lives at
	 * another address. Absent on `/@handle` itself, which is that page.
	 */
	publicHref?: string | null;
	/** Whether this page is the person's own (Settings → Profile applies). */
	personal: boolean;
	/** The owner's edit rights; `null` when they could not be read (no modes, no toggle). */
	edit?: OwnerEdit | null;
}

/** The page root the server-rendered parts of the owner's page hang their mode off. */
const SCOPE_SELECTOR = ".pf-scope";

/** Keep `?preview=1` in the address in step with the mode, without a navigation. */
function writePreviewParam(preview: boolean): void {
	try {
		const url = new URL(globalThis.location.href);
		if ((url.searchParams.get(PREVIEW_PARAM) === "1") === preview) return;
		if (preview) url.searchParams.set(PREVIEW_PARAM, "1");
		else url.searchParams.delete(PREVIEW_PARAM);
		globalThis.history?.replaceState(
			globalThis.history.state,
			"",
			`${url.pathname}${url.search}${url.hash}`,
		);
	} catch { /* no `location` — non-fatal, the mode simply is not in the address */ }
}

export default function OwnerBar(
	{ note, consoleSettingsHref, publicHref, personal, edit = null }: OwnerBarProps,
): JSX.Element | null {
	const preview = isOwnerPreview(edit);

	useEffect(() => {
		if (!personal || globalThis.location.hash !== `#${SETTINGS_ANCHOR}`) return;
		globalThis.history?.replaceState(
			globalThis.history.state,
			"",
			`${globalThis.location.pathname}${globalThis.location.search}`,
		);
		openSettings("profile");
	}, [personal]);

	// An editor's address is a request to edit: leave Visitor preview so the block can open it.
	useEffect(() => {
		if (!edit) return;
		const take = () => {
			if (anchorOfHash(globalThis.location.hash) && isOwnerPreview(edit)) {
				ownerPreview.value = false;
			}
		};
		take();
		globalThis.addEventListener("hashchange", take);
		return () => globalThis.removeEventListener("hashchange", take);
	}, [edit]);

	// The server-rendered parts follow the mode through the page root's attribute, and the address
	// carries it. Only once the owner has toggled: the server already painted its own answer.
	useSignalEffect(() => {
		if (!edit) return;
		const chosen = ownerPreview.value;
		if (chosen === null) return;
		document.querySelector<HTMLElement>(SCOPE_SELECTOR)?.setAttribute(
			"data-pf-mode",
			chosen ? "preview" : "edit",
		);
		writePreviewParam(chosen);
	});

	// Icon-only: a real `aria-label` and a `Tooltip`, never a native `title` (Decision #715).
	const toggle = edit
		? (
			<Tooltip content={preview ? "Back to editing" : "View as a visitor"} placement="bottom">
				<Button
					severity="neutral"
					variant="outlined"
					rounded
					iconOnly
					icon={<Icon name={preview ? "eye-off" : "eye"} />}
					class="pf-ownerbar__circle pf-ownerbar__preview"
					aria-label="View as a visitor"
					aria-pressed={preview ? "true" : "false"}
					onClick={() => (ownerPreview.value = !isOwnerPreview(edit))}
				/>
			</Tooltip>
		)
		: null;

	// A real link to the visitor's address (§C.1: never a button that assigns `location`), so it opens
	// in place and a middle-click or the context menu opens it in a new tab.
	const publicPage = publicHref
		? (
			<Tooltip content="View public profile" placement="bottom">
				<Button
					href={publicHref}
					severity="neutral"
					variant="outlined"
					rounded
					iconOnly
					icon={<Icon name="globe" />}
					class="pf-ownerbar__circle pf-ownerbar__public"
					aria-label="View public profile"
				/>
			</Tooltip>
		)
		: null;

	const settings = personal
		? (
			<Tooltip content="Profile settings" placement="bottom">
				<Button
					severity="neutral"
					variant="outlined"
					rounded
					iconOnly
					icon={<Icon name="settings" />}
					class="pf-ownerbar__circle"
					aria-label="Profile settings"
					aria-haspopup="dialog"
					onClick={() => openSettings("profile")}
				/>
			</Tooltip>
		)
		: consoleSettingsHref
		? (
			<Tooltip content="Settings" placement="bottom">
				<Button
					href={consoleSettingsHref}
					severity="neutral"
					variant="outlined"
					rounded
					iconOnly
					icon={<Icon name="settings" />}
					class="pf-ownerbar__circle"
					aria-label="Settings"
				/>
			</Tooltip>
		)
		: null;
	if (!settings && !toggle && !publicPage && !note) return <span class="pf-ownerbar__end" hidden />;
	return (
		<div class="pf-ownerbar__end">
			{note ? <p class="pf-ownerbar__note" role="status">{note}</p> : null}
			{toggle}
			{publicPage}
			{settings}
		</div>
	);
}
