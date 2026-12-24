import type { ComponentType, JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import type { UserContext } from "@projective/types/auth";
import { workspaceHref as listingHref } from "@projective/types/catalogue";
import { PLATFORM_BASE_CURRENCY } from "@projective/types/finance";
import { workspaceHref } from "@projective/types/workspace";
import { refreshPartials } from "@projective/render/navigation";
import { Toast, useToast } from "@projective/ui/feedback";
import type { ProjectCreateModalProps } from "@web/features/projects/components/ProjectCreateModal.tsx";
import type { CatalogueCreateModalProps } from "@web/features/catalogue/islands/CatalogueCreateModal.island.tsx";
import type { CreateWorkspaceModalProps } from "@web/features/workspaces/islands/CreateWorkspaceModal.island.tsx";
import { WorkspaceService } from "@web/features/workspaces/core/WorkspaceService.ts";
import { afterOverlay } from "@web/utils/after-overlay.ts";
import type { CreateRefusalDialogProps } from "../components/CreateRefusalDialog.tsx";
import { announceCreated, onOpenCreateModal } from "../core/create-bridge.ts";
import {
	type ListingHome,
	listingHomes,
	pageCreateDefaults,
	withCreateDefaults,
} from "../core/create-defaults.ts";
import { type CreateRefusal, createRefusal } from "../core/create-refusal.ts";
import {
	createClickRequest,
	createHref,
	type CreateRequest,
	createRequestOf,
	pageUnderCreate,
} from "../core/create-request.ts";
import { createdPartials } from "../core/created-partials.ts";
import { type CreatedRecord, createdToast } from "../core/created-record.ts";
import { learnAccountFacts, useEffectiveContext } from "../core/effective-context.ts";

/**
 * CreateHost — the one owner of every create modal (Decision #788): New project, New listing, New team
 * and New business, mounted once in the signed-in shell (`UserShell`) and opened over whatever page
 * the reader is on.
 *
 * Three ways in, one modal per entity:
 * - **A link.** The header's "+" menu, the phone's Create sheet, an empty state's button: any link to a create
 *   address (`create-request.ts`). The host takes a plain press in the capture phase on `window`,
 *   before the client navigation and the progress bar hear it, and opens the modal instead.
 * - **A call.** `openCreateModal()` (`create-bridge.ts`), from a control that is not a link or that
 *   carries more than an address can: the freelancer a project is for, the ticket it comes from.
 * - **An arrival.** A page loaded at a create address opens its modal, by the same rule as a link, and
 *   the address becomes the page's own.
 *
 * The page in view may preset who it is for (`create-defaults.ts`): the modal shows the preset and the
 * reader can change it. A create this account is not offered says why in place (`create-refusal.ts`)
 * rather than leading to a page that turns the reader away, or to a form the server would refuse.
 *
 * Opening, dismissing and creating all leave the reader on the page (Decision #792). What was created
 * is announced, so the lists that show it read again, and a toast names it with a link to it. Each form
 * is imported the first time it is wanted, so a page that never creates anything downloads none of
 * them; pointing at or focusing a create link fetches its form ahead of the press.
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
	refusal?: ComponentType<CreateRefusalDialogProps>;
}

/** What the host is showing: a form, or why there is none. */
type Shown =
	| { kind: "form"; request: CreateRequest; homes: ListingHome[] }
	| { kind: "refusal"; refusal: CreateRefusal };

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
		case "refusal":
			return {
				refusal: (await import("../components/CreateRefusalDialog.tsx")).CreateRefusalDialog,
			};
	}
}
// #endregion

// #region Page
/** The link an event happened on, or `null`. */
function linkOf(event: Event): HTMLAnchorElement | null {
	const target = event.target;
	return target instanceof Element ? target.closest<HTMLAnchorElement>("a[href]") : null;
}

/** Where a created record lives. */
function recordHref(record: CreatedRecord): string {
	switch (record.entity) {
		case "project":
			return `/projects/${encodeURIComponent(record.slug)}`;
		case "listing":
			return listingHref(record.slug, {
				team: record.team?.handle,
				tab: "edit",
				section: "basics",
			});
		case "team":
		case "business":
			return workspaceHref(record.entity, record.handle);
	}
}

const FOCUS_WATCH_MS = 4000;
const FOCUS_POLL_MS = 100;

/**
 * Keep keyboard focus on the page while its lists catch up. The control that opened the modal takes
 * focus back as it closes, and may then leave with the empty state it stood in; focus goes to the
 * page's `<main>` instead of falling to `<body>`.
 */
function keepFocusOnPage(): void {
	const until = Date.now() + FOCUS_WATCH_MS;
	const check = () => {
		const main = document.querySelector<HTMLElement>("main");
		if (main && document.activeElement === document.body && !main.closest("[inert]")) {
			if (!main.hasAttribute("tabindex")) main.tabIndex = -1;
			main.focus({ preventScroll: true });
		}
		if (Date.now() < until) setTimeout(check, FOCUS_POLL_MS);
	};
	setTimeout(check, FOCUS_POLL_MS);
}
// #endregion

export default function CreateHost(props: CreateHostProps): JSX.Element | null {
	const { context } = useEffectiveContext(props.context).value;
	const forms = useSignal<Forms>({});
	/** What is open, or was: a closing modal still needs its props while it animates out. */
	const shown = useSignal<Shown | null>(null);
	const open = useSignal(false);
	const toast = useToast();
	/** Mounted only when no other island has already put a stack up (they share one signal). */
	const toastMounted = useSignal(false);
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

	/**
	 * Show what a request comes to once its component is here, or go to the request's own address when
	 * it cannot be fetched.
	 */
	async function present(
		request: CreateRequest,
		key: keyof Forms,
		content: () => Shown,
		onClosed?: () => void,
	): Promise<void> {
		const mine = ++ask.current;
		try {
			await ensure(key);
		} catch {
			if (mine === ask.current) globalThis.location.assign(createHref(request));
			return;
		}
		if (mine !== ask.current) {
			onClosed?.();
			return;
		}
		closed.current?.();
		closed.current = onClosed;
		shown.value = content();
		// A turn later, so a form mounting for the first time plays its entrance like any other.
		setTimeout(() => {
			if (mine === ask.current) open.value = true;
		}, 0);
	}

	/** Open the modal, preset by the page as it stands when the form is ready. */
	function show(asked: CreateRequest, onClosed?: () => void): void {
		void present(asked, formOf(asked.entity), () => {
			const defaults = pageCreateDefaults();
			const request = withCreateDefaults(asked, defaults);
			const { isFreelancer, contextType } = live.current;
			const homes = request.entity === "listing"
				? listingHomes({
					team: request.team,
					defaults,
					// Acting as a team, "your own" would mean that team's catalogue.
					ownsCatalogue: isFreelancer && contextType !== "team",
				})
				: [];
			return { kind: "form", request, homes };
		}, onClosed);
	}

	/** Why this account is not offered a create on this page, or `null` when it is. */
	function refusalOf(request: CreateRequest): CreateRefusal | null {
		return createRefusal(live.current, withCreateDefaults(request, pageCreateDefaults()));
	}

	/** Open what was asked for, or say why this account is not offered it. */
	function answer(request: CreateRequest, onClosed?: () => void): void {
		const refusal = refusalOf(request);
		if (refusal) void present(request, "refusal", () => ({ kind: "refusal", refusal }), onClosed);
		else show(request, onClosed);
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
	// #endregion

	// #region Created
	/** The facts in the session token are as old as the page; bring the chrome up to date with this. */
	async function learnFrom(record: CreatedRecord): Promise<void> {
		if (record.entity === "team") learnAccountFacts({ belongsToTeam: true });
		if (record.entity !== "business") return;
		learnAccountFacts({ belongsToBusiness: true });
		const res = await WorkspaceService.roster("business");
		if (res.ok && res.data) learnAccountFacts({ businessHeadroom: res.data.canCreate });
	}

	/** Tell the page. `finished` is `false` while the modal still has something to say about it. */
	function created(record: CreatedRecord, finished = true): void {
		announceCreated(record);
		void refreshPartials(createdPartials(record.entity));
		void learnFrom(record);
		if (!finished) return;
		close();
		if (!document.querySelector(".ui-toast")) toastMounted.value = true;
		toast.show(createdToast(record, recordHref(record)));
		keepFocusOnPage();
	}
	// #endregion

	useEffect(() => {
		// #region Arrival
		const arrival = createRequestOf(globalThis.location.href);
		if (arrival) {
			const { pathname, search, hash } = globalThis.location;
			history.replaceState(history.state, "", pageUnderCreate(`${pathname}${search}${hash}`));
			answer(arrival);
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
			if (!next) return;
			event.preventDefault();
			// A menu closes on the press and hands focus back to its trigger, and so does a phone's sheet.
			// Opened after that, the modal returns focus to the trigger too, rather than to a row that no
			// longer exists.
			const menu = link.closest('[role="menu"], .shell-sheet');
			if (menu) afterOverlay(menu, () => answer(next));
			else answer(next);
		}

		/** Fetch a form ahead of the press. A failure here is retried, and handled, by the press. */
		function onHint(event: Event): void {
			const link = linkOf(event);
			const next = link ? createRequestOf(link.href) : null;
			if (!next) return;
			ensure(refusalOf(next) ? "refusal" : formOf(next.entity)).catch(() => {});
		}

		globalThis.addEventListener("click", onClick, true);
		globalThis.addEventListener("pointerover", onHint, { capture: true, passive: true });
		globalThis.addEventListener("focusin", onHint, true);
		// #endregion

		// A page that draws its own create for a project, a team or a business has read whether this
		// account may use it, which is newer than what the shell knows. Who sells is the shell's own fact.
		const unsubscribe = onOpenCreateModal(({ request, onClosed }) => {
			if (request.entity === "listing") answer(request, onClosed);
			else show(request, onClosed);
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
	const accountCurrency = context.homeCurrency ?? PLATFORM_BASE_CURRENCY;

	function modal(current: Shown): JSX.Element | null {
		const {
			project: ProjectForm,
			listing: ListingForm,
			workspace: WorkspaceForm,
			refusal: Refusal,
		} = forms.value;
		if (current.kind === "refusal") {
			return Refusal ? <Refusal open={open} refusal={current.refusal} onClose={close} /> : null;
		}
		const { request } = current;
		if (request.entity === "project") {
			if (!ProjectForm) return null;
			const flow = request.flow ?? "single";
			return (
				<ProjectForm
					// The form's pacing is fixed for the life of a mount.
					key={flow}
					open={open.value}
					flow={flow}
					initialType={request.type ?? "pipeline"}
					defaultCurrency={accountCurrency}
					scopeId={context.contextId ?? ""}
					restricted={context.restricted}
					seller={request.seller}
					billedTo={request.billedTo}
					linkPreset={request.linkPreset}
					onClose={close}
					onCreated={(made, finished) => created({ entity: "project", ...made }, finished)}
				/>
			);
		}
		if (request.entity === "listing") {
			if (!ListingForm) return null;
			return (
				<ListingForm
					open={open}
					kind={request.kind}
					model={request.model}
					homes={current.homes}
					defaultCurrency={accountCurrency}
					onClose={close}
					onCreated={(made) => created({ entity: "listing", ...made })}
				/>
			);
		}
		if (!WorkspaceForm) return null;
		return (
			<WorkspaceForm
				kind={request.entity}
				open={open}
				onClose={close}
				onCreated={({ kind, handle, name }) => created({ entity: kind, handle, name })}
			/>
		);
	}

	return (
		<>
			{shown.value && modal(shown.value)}
			{toastMounted.value ? <Toast position="bottom-center" /> : null}
		</>
	);
	// #endregion
}
