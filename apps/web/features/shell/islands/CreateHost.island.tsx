import type { ComponentType, JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import type { UserContext } from "@projective/types/auth";
import { workspaceHref as listingHref } from "@projective/types/catalogue";
import { PLATFORM_BASE_CURRENCY } from "@projective/types/finance";
import { workspaceHref } from "@projective/types/workspace";
import type { ProjectCreateModalProps } from "@web/features/projects/components/ProjectCreateModal.tsx";
import type { CatalogueCreateModalProps } from "@web/features/catalogue/islands/CatalogueCreateModal.island.tsx";
import type { CreateWorkspaceModalProps } from "@web/features/workspaces/islands/CreateWorkspaceModal.island.tsx";
import { afterOverlay } from "@web/utils/after-overlay.ts";
import { createOffered } from "../core/actions-model.ts";
import { onOpenCreateModal } from "../core/create-bridge.ts";
import {
	createClickRequest,
	createHref,
	type CreateRequest,
	createRequestOf,
	withoutCreateParam,
} from "../core/create-request.ts";
import { useEffectiveContext } from "../core/effective-context.ts";

/**
 * CreateHost — the one owner of every create modal (Decision #788): New project, New listing, New team
 * and New business, mounted once in the signed-in shell (`UserShell`) and opened over whatever page
 * the reader is on.
 *
 * Three ways in, one modal per entity:
 * - **A link.** The header's "+", the mobile Create tab, an empty state's button: any link to a create
 *   address (`create-request.ts`). The host takes a plain press in the capture phase on `window`,
 *   before the client navigation and the progress bar hear it, and opens the modal instead. A link to
 *   something this account is not offered is left alone, so its page can say why.
 * - **A call.** `openCreateModal()` (`create-bridge.ts`), from a control that is not a link or that
 *   carries more than an address can: the freelancer a project is for, the ticket it comes from.
 * - **An arrival.** A page loaded at a create address opens its modal, by the same rule as a link, and
 *   `?create=` is stripped.
 *
 * Creating something closes the modal and goes to it. Each form is imported the first time it is
 * wanted, so a page that never creates anything downloads none of them; pointing at or focusing a
 * create link fetches its form ahead of the press.
 */

/** Props for {@link CreateHost}. */
export interface CreateHostProps {
	/** The server's context; the dev persona axes are layered on in the browser. */
	context: UserContext;
}

// #region Forms
interface Forms {
	project?: ComponentType<ProjectCreateModalProps>;
	listing?: ComponentType<CatalogueCreateModalProps>;
	workspace?: ComponentType<CreateWorkspaceModalProps>;
}

/** The form an entity uses: a team and a business share one. */
function formOf(entity: CreateRequest["entity"]): keyof Forms {
	return entity === "team" || entity === "business" ? "workspace" : entity;
}

async function importForm(key: keyof Forms): Promise<Forms> {
	switch (key) {
		case "project":
			return {
				project: (await import("@web/features/projects/components/ProjectCreateModal.tsx"))
					.ProjectCreateModal,
			};
		case "listing":
			return {
				listing: (await import("@web/features/catalogue/islands/CatalogueCreateModal.island.tsx"))
					.default,
			};
		case "workspace":
			return {
				workspace:
					(await import("@web/features/workspaces/islands/CreateWorkspaceModal.island.tsx"))
						.default,
			};
	}
}
// #endregion

/** The link an event happened on, or `null`. */
function linkOf(event: Event): HTMLAnchorElement | null {
	const target = event.target;
	return target instanceof Element ? target.closest<HTMLAnchorElement>("a[href]") : null;
}

export default function CreateHost(props: CreateHostProps): JSX.Element | null {
	const { context } = useEffectiveContext(props.context).value;
	const forms = useSignal<Forms>({});
	/** What is open, or was: a closing modal still needs its props while it animates out. */
	const request = useSignal<CreateRequest | null>(null);
	const open = useSignal(false);
	/** The newest ask, so a form that arrives late never opens over a newer one. */
	const ask = useRef(0);
	const closed = useRef<(() => void) | undefined>(undefined);
	/** The live context, for listeners bound once. */
	const live = useRef(context);
	live.current = context;

	// #region Open and close
	async function ensure(key: keyof Forms): Promise<void> {
		if (forms.peek()[key]) return;
		const loaded = await importForm(key);
		forms.value = { ...forms.peek(), ...loaded };
	}

	/** Open a modal, or go to its address if its form cannot be fetched. */
	async function show(next: CreateRequest, onClosed?: () => void): Promise<void> {
		const mine = ++ask.current;
		try {
			await ensure(formOf(next.entity));
		} catch {
			if (mine === ask.current) globalThis.location.assign(createHref(next));
			return;
		}
		if (mine !== ask.current) {
			onClosed?.();
			return;
		}
		closed.current?.();
		closed.current = onClosed;
		request.value = next;
		// A turn later, so a form mounting for the first time plays its entrance like any other.
		setTimeout(() => {
			if (mine === ask.current) open.value = true;
		}, 0);
	}

	/**
	 * Not gated on `open`: a `Dialog` dismissed by Escape or its scrim has already written `false`
	 * into the signal by the time it calls this.
	 */
	function close(): void {
		const after = closed.current;
		closed.current = undefined;
		open.value = false;
		after?.();
	}

	function goTo(href: string): void {
		close();
		globalThis.location.assign(href);
	}
	// #endregion

	useEffect(() => {
		// #region Arrival
		const arrival = createRequestOf(globalThis.location.href);
		if (arrival) {
			const { pathname, search, hash } = globalThis.location;
			const here = `${pathname}${search}${hash}`;
			const clean = withoutCreateParam(here);
			if (clean !== here) history.replaceState(history.state, "", clean);
			if (createOffered(live.current, arrival)) void show(arrival);
		}
		// #endregion

		// #region Links
		function onClick(event: MouseEvent): void {
			const link = linkOf(event);
			if (!link) return;
			const next = createClickRequest({
				href: link.href,
				origin: globalThis.location.origin,
				target: link.target,
				download: link.hasAttribute("download"),
				button: event.button,
				modified: event.metaKey || event.ctrlKey || event.shiftKey || event.altKey,
				defaultPrevented: event.defaultPrevented,
			});
			if (!next || !createOffered(live.current, next)) return;
			event.preventDefault();
			// A menu closes on the press and hands focus back to its trigger. Opened after that, the
			// modal returns focus to the trigger too, rather than to a row that no longer exists.
			const menu = link.closest('[role="menu"]');
			if (menu) afterOverlay(menu, () => void show(next));
			else void show(next);
		}

		/** Fetch a form ahead of the press. A failure here is retried, and handled, by the press. */
		function onHint(event: Event): void {
			const link = linkOf(event);
			const next = link ? createRequestOf(link.href) : null;
			if (next) ensure(formOf(next.entity)).catch(() => {});
		}

		globalThis.addEventListener("click", onClick, true);
		globalThis.addEventListener("pointerover", onHint, { capture: true, passive: true });
		globalThis.addEventListener("focusin", onHint, true);
		// #endregion

		const unsubscribe = onOpenCreateModal((detail) => {
			void show(detail.request, detail.onClosed);
			return true;
		});
		return () => {
			globalThis.removeEventListener("click", onClick, true);
			globalThis.removeEventListener("pointerover", onHint, true);
			globalThis.removeEventListener("focusin", onHint, true);
			unsubscribe();
		};
	}, []);

	// #region Render
	const current = request.value;
	if (!current) return null;
	const { project: ProjectForm, listing: ListingForm, workspace: WorkspaceForm } = forms.value;
	const accountCurrency = context.homeCurrency ?? PLATFORM_BASE_CURRENCY;

	if (current.entity === "project") {
		if (!ProjectForm) return null;
		const flow = current.flow ?? "single";
		return (
			<ProjectForm
				// The form's pacing is fixed for the life of a mount.
				key={flow}
				open={open.value}
				flow={flow}
				initialType={current.type ?? "pipeline"}
				defaultCurrency={current.currency ?? accountCurrency}
				scopeId={context.contextId ?? ""}
				restricted={context.restricted}
				seller={current.seller}
				billedTo={current.billedTo}
				linkPreset={current.linkPreset}
				onClose={close}
				onCreated={(slug) => goTo(`/projects/${encodeURIComponent(slug)}`)}
			/>
		);
	}
	if (current.entity === "listing") {
		if (!ListingForm) return null;
		const { team } = current;
		return (
			<ListingForm
				open={open}
				kind={current.kind}
				model={current.model}
				team={team}
				defaultCurrency={accountCurrency}
				onClose={close}
				onCreated={(slug) => goTo(listingHref(slug, { team, tab: "edit", section: "basics" }))}
			/>
		);
	}
	if (!WorkspaceForm) return null;
	return (
		<WorkspaceForm
			kind={current.entity}
			open={open}
			onClose={close}
			onCreated={(created) => goTo(workspaceHref(created.kind, created.handle))}
		/>
	);
	// #endregion
}
