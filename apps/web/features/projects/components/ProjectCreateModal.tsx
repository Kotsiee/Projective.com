import type { JSX } from "preact";
import "../styles/project-create-modal.css";
import { useComputed, useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { Backdrop, useAppModal } from "@projective/ui/overlay";
import { styleVars } from "@ui/core/style.ts";
import { Button, Checkbox, FormControl, InputText, Select, Textarea } from "@projective/ui/fields";
import type { FieldStatus } from "@projective/ui/fields";
import { toDisplayCurrency, toMinorUnits } from "@projective/types/finance";
import { PERSONAL_PROJECT_NOTE } from "@projective/types/auth";
import { HintPopover, InlineNotice } from "@projective/ui/feedback";
import {
	canPrefillFromTicket,
	createInputForType,
	prefillFromTicket,
	PROJECT_TITLE_REQUIRED,
	PROJECT_TYPE_LABEL,
} from "../types/projects-types.ts";
import type {
	CreatedProject,
	CreateProject,
	LinkSources,
	LinkSourceTicket,
	ProjectTypeChoice,
} from "../types/projects-types.ts";
import { projectMenuHref } from "../core/project-menu.ts";
import { ProjectSidebarService } from "../core/ProjectSidebarService.ts";
import { formFocusEntry, formKeyNav, formPointerDown } from "../core/form-keys.ts";
import { CloseIcon } from "./glyphs.tsx";
import { InvitedFreelancerField, TypeSelect, TypeStepCards } from "./ProjectCreateTypeCards.tsx";
import { ProjectCreatePricingFields } from "./ProjectCreatePricingFields.tsx";
import type { CreateCurrencySource, PricingFieldKey } from "./ProjectCreatePricingFields.tsx";
import { PROJECT_LEVEL, ProjectCreateLinkSection } from "./ProjectCreateLinkSection.tsx";

/**
 * ProjectCreateModal — the ONE surface that mints a project, wherever the client starts from.
 *
 * It replaces two modals that did the same job with different fields: the `/projects` lane's
 * Quick-Init (title · type · currency · baseline price) and the `/[handle]` hero's two-step wizard
 * (a type card step, then title · brief · currency · price). Two implementations of one form is two
 * chances to disagree about what a project needs before it can exist — and they already had: the
 * wizard's Task card minted one structure while the lane's had no Task at all.
 *
 * The fields are PRODUCT_SPEC §Quick-Init's four, each something the client already knows at the
 * moment they press Create — the brief is written in the workspace:
 *
 *  - **Title** — the address bar, the feed card and the channel header;
 *  - an optional **baseline price** ({@link ProjectCreatePricingFields}) — a per-ticket rate on a
 *    pipeline and the escrow budget on a one-off or Task. Its currency is not asked (Decision #778):
 *    the project is created in the viewer's account currency (`UserContext.homeCurrency`), or its
 *    linked pipeline's, and a quiet line under the price says which;
 *  - **Type** — Task · One-off · Pipeline, the three the product offers ({@link ProjectTypeChoice});
 *  - **Invited freelancer** — CONTEXTUAL: rendered only when the modal was opened from a seller's
 *    profile, and SENT — once the draft exists the service invites them through the hire path
 *    (Decision #195). A refused invitation keeps the draft, and the modal stays to say why;
 *  - **Billed to** — CONTEXTUAL: rendered only when a business was named (a business console's create,
 *    Decision #724). It starts on that business and can be changed to the creator (Decision #792);
 *  - **Link to an existing pipeline** — OPTIONAL and progressively disclosed
 *    ({@link ProjectCreateLinkSection}, Decision #678): shown only when the creator reviews a running
 *    pipeline, and open from the start when the modal came from a ticket ({@link
 *    ProjectCreateModalProps.linkPreset}). A ticket link also shows a **Brief**, which the ticket can
 *    pre-fill.
 *
 * # One form, two pacings
 *
 * The `/projects` lane opens it as a single screen, because its create menu has already settled the
 * type on the way in. A client arriving from a seller's profile gets the same fields SPLIT in two —
 * the type on its own screen, then the details ({@link ProjectCreateModalProps.flow}) — because
 * nothing on that page has chosen a type for them, and which of the three kinds of engagement this
 * is changes what every field after it means. The fields, the payload, the keyboard rule and the
 * refusal handling are identical either way; only the pacing differs, which is what keeps a Task
 * minted from a profile the same row as a Task minted from the lane.
 *
 * Assembled by `useAppModal`: its `BodyPortal` root keeps the `position: fixed` chrome from
 * re-basing onto the blurred shell (the glass-blur trap), with a SELF-CLEARING enter transform so
 * any portalled panel a field opens still resolves against the viewport.
 */

// #region Vocabulary
/** The SSOT's own bounds, restated where the controls enforce them. */
const TITLE_MIN = 3;
const TITLE_MAX = 160;

const PERSONAL_HINT_ID = "pjc-personal-hint";
const PERSONAL_HINT = "Private to you, with no members, hiring or payments. It stays personal.";
/** The create schema's bound on the brief. */
const BRIEF_MAX = 2000;
// #endregion

/** The seller a project is being created FOR, when the modal was opened from their profile. */
export interface CreateModalSeller {
	name: string;
	/** The `@handle`, with or without its `@` — rendered as written. */
	handle: string;
	avatar?: string | null;
}

export interface ProjectCreateModalProps {
	open: boolean;
	/** Preset type from the lane's create menu; the selector can still change it. */
	initialType: ProjectTypeChoice;
	/**
	 * The currency the project is created in — the viewer's account currency (`UserContext.homeCurrency`,
	 * from the country they confirmed), threaded from SSR and narrowed to `DISPLAY_CURRENCIES`. Shown as
	 * metadata, never chosen here (Decision #778); a project billed to a business takes the business's
	 * instead ({@link billedTo}), and a ticket-linked one its pipeline's.
	 */
	defaultCurrency: string;
	/** Active workspace id → the created engagement's `scopeId`. */
	scopeId: string;
	/** Present only when opened from a `/[handle]` profile — renders the invited-freelancer row. */
	seller?: CreateModalSeller;
	/**
	 * The business the draft starts out billed to — a business console's Create project (Decision #724).
	 * The draft is created under it (`scopeType: "business"`), and since a billed project is never a
	 * personal one, the Personal toggle is not offered while it is chosen. A field shows the choice, and
	 * the creator can take the project on themselves instead.
	 */
	billedTo?: { id: string; name: string; currency: string };
	/**
	 * The creator is a restricted (13–17) account (Decision #192): the project will be personal, so
	 * the pricing fields are left out and one line says what the project will be.
	 */
	restricted?: boolean;
	/**
	 * How the form is PACED — see the module docblock.
	 *
	 * `"single"` (the default) puts every field on one screen. `"stepped"` asks for the type first and
	 * the details second, and in that mode nothing is pre-selected: {@link initialType} is read only
	 * as the fallback for where focus lands if the reader steps Back before picking anything, because
	 * a first step arriving with an answer already filled in is a default the client never chose.
	 */
	flow?: "single" | "stepped";
	/**
	 * Opened from a ticket's "Create project from ticket…" (Decision #678): the `tkt-` slug the new
	 * project is linked to. The modal reads the ticket's pipeline, presets the link, pre-fills the name
	 * and brief from the ticket and starts in the pipeline's currency.
	 */
	linkPreset?: { ticket: string };
	onClose: () => void;
	/**
	 * Called once, as soon as the draft exists. `finished` is `false` when its invitation was refused:
	 * the modal then stays open to say why, and closes through {@link onClose}.
	 */
	onCreated: (created: ProjectModalCreated, finished: boolean) => void;
}

/** The project the modal created. */
export interface ProjectModalCreated {
	/**
	 * The minted `prj-` slug: the only project address that routes, and the one that survives every
	 * rename (Decision #88). Never the uuid, which 404s.
	 */
	slug: string;
	title: string;
	/** The business it is billed to, or `null`. */
	businessId: string | null;
	/** What the invitation did, in the server's words; `null` when none went out. */
	invitation: string | null;
}

/** Who a project is billed to: the business the modal was opened for, or the creator. */
type Payer = "business" | "self";

/** Which control a server-side field error belongs to. */
type FieldKey = "title" | "format" | "description" | "source" | PricingFieldKey;

/**
 * The refusal paths this surface can render. A Zod issue whose path names anything else (`scopeId`,
 * `inviteeHandle`, `currency`, `form`) has no control to land on, so it stays in the footer message
 * rather than being pinned to an unrelated field.
 */
const FIELD_KEYS: ReadonlySet<string> = new Set<FieldKey>([
	"title",
	"format",
	"baselineAmountCents",
	"description",
	"source",
]);

/** Mount once; drive it with `open`. */
export function ProjectCreateModal(props: ProjectCreateModalProps): JSX.Element | null {
	const {
		open,
		initialType,
		defaultCurrency,
		scopeId,
		seller,
		billedTo,
		flow = "single",
		onClose,
		onCreated,
	} = props;
	const stepped = flow === "stepped";

	const titleFieldRef = useRef<HTMLDivElement>(null);
	const cardsRef = useRef<HTMLDivElement>(null);
	/*
	 * Focus enters on the first thing the reader is being asked for: the type cards in `stepped`, the
	 * name in `single`. The trap treats a non-focusable ref as a SCOPE and focuses its first tabbable
	 * descendant, so pointing at either wrapper is enough — and `stepped` never changes for the life
	 * of a mount, so the ref this resolves to is stable.
	 */
	const modal = useAppModal({
		open,
		onClose,
		label: "New project",
		initialFocus: stepped ? cardsRef : titleFieldRef,
	});
	const { panelRef, state } = modal;

	// #region Form state
	/** Which screen `stepped` is on. Pinned at 2 in `single`, where both halves render at once. */
	const step = useSignal<1 | 2>(stepped ? 1 : 2);
	const title = useSignal("");
	const currency = useSignal(toDisplayCurrency(defaultCurrency));
	/** Where {@link currency} came from, for the line that names it. */
	const currencyFrom = useSignal<CreateCurrencySource>("account");
	/** The baseline in MAJOR units of {@link currency}, converted once at submit. */
	const amount = useSignal<number | null>(null);
	/** Who pays: the business the modal was opened for, or the creator. */
	const payer = useSignal<Payer>(billedTo ? "business" : "self");
	const payingBusiness = billedTo && payer.value === "business" ? billedTo : null;
	/** The creator's own choice of a personal project; a restricted account's is always one. */
	const personalChoice = useSignal(false);
	const personal = !!props.restricted || (personalChoice.value && !payingBusiness);
	/** Set only when the draft exists but its invitation was refused, so the reader sees why first. */
	const created = useSignal<CreatedProject | null>(null);
	/**
	 * Null only on a `stepped` first visit: the type step opens NEUTRAL, so the reader's press is the
	 * answer rather than the confirmation of one already made for them. Non-null everywhere a payload
	 * is built, because step 2 is only reachable by picking.
	 */
	const type = useSignal<ProjectTypeChoice | null>(stepped ? null : initialType);

	/**
	 * Per-field interaction state. A field rests on the neutral border and only shows an error once it
	 * has been BLURRED — an input that turns red before the user has had a turn is scolding them for
	 * not having typed yet — and clears back to neutral the moment it is focused again.
	 */
	const touched = useSignal<Partial<Record<FieldKey, boolean>>>({});
	const focused = useSignal<FieldKey | null>(null);
	/** Field-keyed refusals from the write, cleared per field as soon as that field is edited. */
	const fieldErrors = useSignal<Partial<Record<FieldKey, string>>>({});

	const submitting = useSignal(false);
	const formError = useSignal<string | null>(null);

	// The link (Decision #678). `linkSources` is null until the read answers; an empty answer hides the
	// section. `linkRequest` drops a stale answer when the pipeline changes again mid-read.
	const brief = useSignal("");
	const linkSources = useSignal<LinkSources | null>(null);
	const linkOpen = useSignal(false);
	const linkPipeline = useSignal("");
	const linkTicket = useSignal(PROJECT_LEVEL);
	const linkTickets = useSignal<LinkSourceTicket[]>([]);
	const loadingTickets = useSignal(false);
	const linkRequest = useRef(0);
	// The linked ticket's files ticked to share (Decision #679), and the door's refusal of them. Any change
	// of pipeline or ticket clears both: a tick belongs to the files it was made against.
	const carried = useSignal<string[]>([]);
	const carryError = useSignal<string | null>(null);
	// #endregion

	/** Read what a project may be linked to; `null` when a newer read has started or this one failed. */
	const loadSources = async (
		ask: { pipeline?: string; ticket?: string },
	): Promise<LinkSources | null> => {
		const n = ++linkRequest.current;
		const res = await ProjectSidebarService.linkSources(ask);
		if (n !== linkRequest.current || !res.ok || !res.data) return null;
		return res.data;
	};
	const presetTicket = props.linkPreset?.ticket;
	const businessCurrency = billedTo?.currency;

	// Seed the form whenever the modal (re)opens, so a dismissed half-filled draft never leaks into
	// the next attempt.
	useEffect(() => {
		if (!open) return;
		step.value = stepped ? 1 : 2;
		title.value = "";
		payer.value = businessCurrency ? "business" : "self";
		currency.value = toDisplayCurrency(businessCurrency ?? defaultCurrency);
		currencyFrom.value = businessCurrency ? "business" : "account";
		amount.value = null;
		personalChoice.value = false;
		created.value = null;
		type.value = stepped ? null : initialType;
		touched.value = {};
		focused.value = null;
		fieldErrors.value = {};
		submitting.value = false;
		formError.value = null;
		brief.value = "";
		linkSources.value = null;
		linkOpen.value = false;
		linkPipeline.value = "";
		linkTicket.value = PROJECT_LEVEL;
		linkTickets.value = [];
		loadingTickets.value = false;
		carried.value = [];
		carryError.value = null;
		void loadSources(presetTicket ? { ticket: presetTicket } : {}).then((data) => {
			if (!data) return;
			linkSources.value = data;
			const preset = data.preset;
			if (!preset) return;
			// From a ticket: the link is set, the ticket's name and brief fill the empty fields, and the
			// project starts in its pipeline's currency.
			linkOpen.value = true;
			linkPipeline.value = preset.projectSlug;
			linkTicket.value = preset.ticketSlug ?? PROJECT_LEVEL;
			linkTickets.value = data.tickets;
			const source = data.tickets.find((t) => t.slug === preset.ticketSlug);
			if (source) {
				const filled = prefillFromTicket({ title: title.value, description: brief.value }, source);
				title.value = filled.title;
				brief.value = filled.description;
			}
			const pipeline = data.pipelines.find((p) => p.slug === preset.projectSlug);
			if (pipeline) {
				currency.value = toDisplayCurrency(pipeline.currency);
				currencyFrom.value = "pipeline";
			}
		});
	}, [open, initialType, stepped, defaultCurrency, businessCurrency, presetTicket]);

	/** The title's own verdict, independent of whether it has been shown yet. */
	const titleVerdict = useComputed<FieldStatus>(() => {
		const len = title.value.trim().length;
		if (len === 0) return "required";
		return len < TITLE_MIN ? "invalid" : "default";
	});

	if (!modal.mounted) return null;

	const picked = type.value;
	/** The type screen — `stepped`'s first step, and never rendered at all in `single`. */
	const onTypeStep = stepped && step.value === 1;

	// #region Field plumbing
	const markTouched = (key: FieldKey) => {
		focused.value = null;
		if (!touched.value[key]) touched.value = { ...touched.value, [key]: true };
	};

	const clearFieldError = (key: FieldKey) => {
		if (fieldErrors.value[key] === undefined) return;
		const next = { ...fieldErrors.value };
		delete next[key];
		fieldErrors.value = next;
	};

	/**
	 * Resolve a control's rendered status. A focused field is always neutral — the focus treatment is
	 * the signal the user needs while typing — so an error can only appear on a field they have left.
	 */
	const statusOf = (key: FieldKey, verdict: FieldStatus = "default"): FieldStatus => {
		if (focused.value === key) return "default";
		if (fieldErrors.value[key]) return "invalid";
		return touched.value[key] ? verdict : "default";
	};

	/** Focus/blur tracking lives on a WRAPPER: `blur` does not bubble, but it does capture. */
	const fieldProps = (key: FieldKey) => ({
		class: "pjc__field",
		onFocusCapture: () => (focused.value = key),
		onBlurCapture: () => markTouched(key),
	});
	// #endregion

	const titleStatus = statusOf("title", titleVerdict.value);
	const titleError = fieldErrors.value.title ??
		(titleStatus === "required"
			? PROJECT_TITLE_REQUIRED
			: titleStatus === "invalid"
			? `Use at least ${TITLE_MIN} characters.`
			: null);

	// #region Handlers
	const onTitleChange = (value: string) => {
		title.value = value;
		clearFieldError("title");
	};

	/** Whoever pays sets the currency, unless a linked pipeline already has. */
	const onPayerChange = (value: string) => {
		const next: Payer = value === "business" ? "business" : "self";
		payer.value = next;
		if (currencyFrom.value === "pipeline" || !billedTo) return;
		currency.value = toDisplayCurrency(next === "business" ? billedTo.currency : defaultCurrency);
		currencyFrom.value = next === "business" ? "business" : "account";
	};

	const onAmountChange = (value: number | null) => {
		amount.value = value;
		clearFieldError("baselineAmountCents");
	};

	const onBriefChange = (value: string) => {
		brief.value = value;
		clearFieldError("description");
	};

	const toggleLink = () => {
		linkOpen.value = !linkOpen.value;
		// Closing the section drops the link, so nothing hidden is sent.
		if (!linkOpen.value) {
			linkPipeline.value = "";
			linkTicket.value = PROJECT_LEVEL;
			linkTickets.value = [];
			carried.value = [];
			carryError.value = null;
			clearFieldError("source");
		}
	};

	const onPipelineChange = async (slug: string) => {
		linkPipeline.value = slug;
		linkTicket.value = PROJECT_LEVEL;
		linkTickets.value = [];
		carried.value = [];
		carryError.value = null;
		clearFieldError("source");
		if (!slug) {
			loadingTickets.value = false;
			return;
		}
		loadingTickets.value = true;
		const data = await loadSources({ pipeline: slug });
		if (linkPipeline.value !== slug) return;
		loadingTickets.value = false;
		if (data) linkTickets.value = data.tickets;
	};

	const onTicketChange = (slug: string) => {
		if (slug !== linkTicket.value) {
			carried.value = [];
			carryError.value = null;
		}
		linkTicket.value = slug;
		clearFieldError("source");
	};

	const onCarryChange = (ids: string[]) => {
		carried.value = ids;
		carryError.value = null;
	};

	const linkedTicket = linkTickets.value.find((t) => t.slug === linkTicket.value) ?? null;
	const prefillFields = { title: title.value, description: brief.value };

	/** Fill the still-empty name and brief from the linked ticket; anything typed stays. */
	const prefill = () => {
		if (!linkedTicket) return;
		const filled = prefillFromTicket(prefillFields, linkedTicket);
		if (filled.title !== title.value) onTitleChange(filled.title);
		if (filled.description !== brief.value) onBriefChange(filled.description);
	};

	const focusTitleField = () => {
		titleFieldRef.current?.querySelector<HTMLInputElement>("input")?.focus();
	};

	const pickType = (next: ProjectTypeChoice) => {
		type.value = next;
		clearFieldError("format");
		if (!stepped) return;
		/*
		 * A choice-only step advances on the choice: the press IS the answer, and a Continue button
		 * under three cards asks the reader to confirm something they have already said.
		 *
		 * The focus move is deferred by a macrotask, because the field it moves to does not exist until
		 * this render commits — and a step that advances while focus sits on a card no longer in the
		 * document drops a keyboard reader at the top of the dialog. A frame would be worse still:
		 * `requestAnimationFrame` never fires in a hidden or unpainted tab, and entering a form must
		 * not depend on one that may never arrive.
		 */
		step.value = 2;
		setTimeout(focusTitleField, 0);
	};

	/** Back to the type step, with focus on the card that was chosen (or the first, if none was). */
	const stepBack = () => {
		step.value = 1;
		const chosen = type.value;
		setTimeout(() => {
			const selector = chosen ? `[data-type="${chosen}"]` : "[data-type]";
			panelRef.current?.querySelector<HTMLButtonElement>(selector)?.focus();
		}, 0);
	};

	const buildPayload = (chosen: ProjectTypeChoice): CreateProject => {
		const [format, hasStages] = createInputForType(chosen);
		const ticketSlug = linkTicket.value === PROJECT_LEVEL ? undefined : linkTicket.value;
		return {
			title: title.value.trim(),
			format,
			hasStages,
			description: brief.value.trim().slice(0, BRIEF_MAX),
			source: linkPipeline.value
				? {
					projectSlug: linkPipeline.value,
					...(ticketSlug ? { ticketSlug } : {}),
					...(ticketSlug && carried.value.length > 0 ? { fileIds: [...carried.value] } : {}),
				}
				: undefined,
			currency: currency.value,
			baselineAmountCents: personal ? null : toMinorUnits(amount.value, currency.value),
			inviteeHandle: seller?.handle,
			scopeType: payingBusiness ? "business" : "personal",
			scopeId: payingBusiness?.id ?? scopeId,
			personal,
		};
	};

	const submit = async () => {
		if (submitting.value) return; // a double-press must not post twice
		// Unreachable from the interface — the primary is not rendered on the type step — but a payload
		// cannot be built without it, so the guard states the invariant rather than assuming it.
		const chosen = type.value;
		if (!chosen) return;
		if (titleVerdict.value !== "default") {
			touched.value = { ...touched.value, title: true };
			focusTitleField();
			return;
		}
		submitting.value = true;
		formError.value = null;
		fieldErrors.value = {};
		carryError.value = null;
		const payload = buildPayload(chosen);
		const res = await ProjectSidebarService.create(payload);
		submitting.value = false;
		if (res.ok && res.data) {
			const { slug, invitation } = res.data;
			const refused = invitation?.outcome === "refused";
			if (refused) {
				created.value = res.data;
				setTimeout(() => {
					panelRef.current?.querySelector<HTMLElement>(".pjc__actions a")?.focus();
				}, 0);
			}
			onCreated({
				slug,
				title: payload.title,
				businessId: payingBusiness?.id ?? null,
				invitation: invitation && !refused ? invitation.message : null,
			}, !refused);
			return;
		}
		const next: Partial<Record<FieldKey, string>> = {};
		const seen = new Set<FieldKey>();
		for (const [path, message] of Object.entries(res.errors ?? {})) {
			const key = path.split(".")[0];
			// A refusal of the shared files reads under the files, not under the pipeline.
			if (path === "source.fileIds" || (path === "source" && message === "carry_files")) {
				carryError.value = path === "source" && res.message ? res.message : message;
				continue;
			}
			if (!FIELD_KEYS.has(key)) continue;
			// A link refusal carries a code under `source`; the sentence is the refusal's message.
			next[key as FieldKey] = key === "source" && res.message ? res.message : message;
			seen.add(key as FieldKey);
		}
		fieldErrors.value = next;
		// A refusal a field is already showing must be visible, so mark those fields touched.
		if (seen.size > 0) {
			const marks = { ...touched.value };
			for (const key of seen) marks[key] = true;
			touched.value = marks;
		}
		formError.value = res.message ?? "Couldn't create the project. Try again.";
	};
	// #endregion

	const drafted = created.value;
	const note = drafted
		? `Project created, but ${seller?.name ?? "the freelancer"} wasn't invited.`
		: onTypeStep
		? null
		: formError.value;
	const format = picked ? createInputForType(picked)[0] : null;

	/** The heading names what is being made, once the reader has said what it is. */
	const heading = stepped && !onTypeStep && picked
		? `New ${PROJECT_TYPE_LABEL[picked].toLowerCase()}`
		: "New project";

	return (
		<modal.Portal>
			<div
				class="pjc"
				data-state={state}
				style={styleVars({ "--z-portal": String(modal.stack.zIndex) })}
			>
				<Backdrop {...modal.backdrop} />
				<div
					{...modal.panel}
					class="pjc__panel"
					data-state={state}
					/*
					 * The keyboard rule, delegated once from the panel (`core/form-keys.ts`) exactly as the
					 * Stage-2 workspace delegates it from the form root — so Enter, Ctrl+Enter and the
					 * arrows mean the same thing on the modal that mints a project and on the surface that
					 * finishes configuring it.
					 */
					onKeyDownCapture={formKeyNav}
					onFocusInCapture={formFocusEntry}
					onPointerDownCapture={formPointerDown}
				>
					<header class="pjc__top">
						<div class="pjc__title">
							<h2 class="pjc__heading">{heading}</h2>
							{stepped && (
								<p class="pjc__step" aria-live="polite">
									{onTypeStep ? "Step 1 of 2 · Choose a delivery model" : "Step 2 of 2 · Details"}
								</p>
							)}
						</div>
						<button type="button" class="pjc__close" aria-label="Close" onClick={onClose}>
							{CloseIcon}
						</button>
					</header>

					<div class="pjc__body">
						{drafted?.invitation && (
							<p class="pjc__lead">
								{drafted.invitation.message} You can invite them from the project's roster.
							</p>
						)}

						{!drafted && onTypeStep && (
							<TypeStepCards
								cardsRef={cardsRef}
								picked={picked}
								onPick={pickType}
								error={fieldErrors.value.format}
							/>
						)}

						{!drafted && !onTypeStep && (
							<>
								<div ref={titleFieldRef} {...fieldProps("title")}>
									<FormControl
										label="Project name"
										status={titleStatus}
										error={titleError ?? undefined}
									>
										{({ id, describedBy }) => (
											<InputText
												id={id}
												aria-describedby={describedBy}
												value={title}
												onValueChange={onTitleChange}
												placeholder="e.g. Brand redesign"
												block
												maxLength={TITLE_MAX}
												required
												status={titleStatus}
											/>
										)}
									</FormControl>
								</div>

								{!stepped && (
									<TypeSelect
										picked={picked ?? initialType}
										onPick={pickType}
										error={fieldErrors.value.format}
									/>
								)}

								{format && props.restricted && (
									<InlineNotice align="start" text={PERSONAL_PROJECT_NOTE} />
								)}
								{format && billedTo && (
									<div class="pjc__field">
										<FormControl label="Billed to">
											{({ id, describedBy }) => (
												<Select
													id={id}
													aria-describedby={describedBy}
													options={[
														{ label: billedTo.name, value: "business" },
														{ label: "You", value: "self" },
													]}
													value={payer.value}
													onValueChange={onPayerChange}
													fluid
												/>
											)}
										</FormControl>
									</div>
								)}
								{format && !props.restricted && !seller && !payingBusiness && (
									<div class="pjc__check">
										<Checkbox
											value={personalChoice}
											label="Personal project"
											aria-describedby={PERSONAL_HINT_ID}
										/>
										<HintPopover label="About personal projects">{PERSONAL_HINT}</HintPopover>
										<span id={PERSONAL_HINT_ID} class="ui-visually-hidden">
											{PERSONAL_HINT}
										</span>
									</div>
								)}
								{format && !personal && (
									<ProjectCreatePricingFields
										format={format}
										currency={currency.value}
										currencySource={currencyFrom.value}
										amount={amount.value}
										onAmountChange={onAmountChange}
										field={fieldProps}
										amountStatus={statusOf("baselineAmountCents")}
										amountError={fieldErrors.value.baselineAmountCents}
									/>
								)}

								{linkSources.value && linkSources.value.pipelines.length > 0 && (
									<ProjectCreateLinkSection
										pipelines={linkSources.value.pipelines}
										tickets={linkTickets.value}
										open={linkOpen.value}
										preset={!!linkSources.value.preset}
										pipeline={linkPipeline.value}
										ticket={linkTicket.value}
										loadingTickets={loadingTickets.value}
										canPrefill={!!linkedTicket && canPrefillFromTicket(prefillFields, linkedTicket)}
										error={fieldErrors.value.source}
										files={linkedTicket?.files ?? []}
										carried={carried.value}
										filesError={carryError.value ?? undefined}
										onCarryChange={onCarryChange}
										onToggle={toggleLink}
										onPipelineChange={(slug) => void onPipelineChange(slug)}
										onTicketChange={onTicketChange}
										onPrefill={prefill}
									/>
								)}
								{(linkedTicket || brief.value.trim().length > 0) && (
									<div {...fieldProps("description")}>
										<FormControl
											label="Brief"
											hint="Optional. You can write the full brief in the project."
											status={statusOf("description")}
											error={fieldErrors.value.description}
										>
											{({ id, describedBy }) => (
												<Textarea
													id={id}
													aria-describedby={describedBy}
													value={brief}
													onValueChange={onBriefChange}
													rows={3}
													autoResize
													maxRows={8}
													maxLength={BRIEF_MAX}
													status={statusOf("description")}
												/>
											)}
										</FormControl>
									</div>
								)}

								{seller && (
									<InvitedFreelancerField
										name={seller.name}
										handle={seller.handle}
										avatar={seller.avatar}
									/>
								)}
							</>
						)}
					</div>

					<footer class="pjc__foot">
						<p class="pjc__note" role="status" data-tone={note ? "error" : "muted"}>
							{note}
						</p>
						{drafted
							? (
								<div class="pjc__actions">
									<Button variant="text" label="Close" onClick={onClose} />
									<Button
										variant="filled"
										severity="primary"
										label="Open project"
										href={projectMenuHref(drafted.slug)}
									/>
								</div>
							)
							: (
								<div class="pjc__actions">
									{stepped && !onTypeStep
										? <Button variant="text" label="Back" onClick={stepBack} />
										: <Button variant="text" label="Cancel" onClick={onClose} />}
									{
										/*
										 * Absent on the type step rather than disabled: there is nothing to create yet, and a
										 * control that renders and refuses advertises a capability it does not have. The
										 * cards ARE this step's action.
										 */
									}
									{!onTypeStep && (
										<Button
											variant="filled"
											structural
											label={submitting.value ? "Creating…" : "Create project"}
											loading={submitting.value}
											disabled={submitting.value}
											onClick={submit}
										/>
									)}
								</div>
							)}
					</footer>
				</div>
			</div>
		</modal.Portal>
	);
}
