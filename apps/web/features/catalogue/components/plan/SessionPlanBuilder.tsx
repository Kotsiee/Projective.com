import type { JSX } from "preact";
import { useSignal, useSignalEffect } from "@preact/signals";
import "../../styles/offer.css";
import "../../styles/session-plan.css";
import { DndContext, DropIndicator, useSortable } from "@projective/ui/dnd";
import {
	Button,
	InputText,
	NumberInput,
	Select,
	SelectButton,
	Textarea,
	TimeTumbler,
	ToggleSwitch,
} from "@projective/ui/fields";
import { InlineNotice } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import {
	type BlueprintSessionPlanEntry,
	SESSION_ATTACHMENTS_MAX,
	SESSION_PLAN_MAX,
	type SessionFileRevealPolicy,
	SittingMinutes,
} from "@projective/types/explore";
import type { FileKind } from "@projective/types/files";
import AssetPicker from "@web/features/files/islands/AssetPicker.island.tsx";
import { openPicker } from "@web/features/files/core/files-state.ts";
import type { AssetItem } from "@web/features/files/types/file-types.ts";
import { PlanFiles } from "./PlanFiles.tsx";
import {
	hasVariableSessionLengths,
	SUB_PAGE_SECTION,
	workspaceHref,
} from "@projective/types/catalogue";
import {
	type GroupScheduleMode,
	GroupScheduleModeSchema,
	type ListingCohorts,
	type WeeklySessionTemplate,
} from "@projective/types/projects";
import type { ListingDetail } from "../../types/catalogue-types.ts";
import { checkOffer, commitOffer } from "../../core/offer-commit.ts";
import { offerEditorFor } from "../../core/offer-model.ts";
import {
	canAddSession,
	hasPlan,
	planFileOf,
	planRows,
	planSummary,
	SESSIONS_MIN,
	templateRows,
	type TimedOffer,
	WEEKDAYS,
	withFilePolicy,
	withFileRemoved,
	withFilesAttached,
	withSessionAdded,
	withSessionEntry,
	withSessionMoved,
	withSessionRemoved,
	withTemplate,
	withTemplateMoved,
	withTemplateRemoved,
	withVariableLengths,
} from "../../core/plan-model.ts";
import { cohorts, loadCohorts, saveSchedule, scheduleError } from "../../core/cohort-store.ts";
import { useGatedDraft } from "../../hooks/useGatedDraft.ts";
import { SubPageHead } from "../subpage/SubPageHead.tsx";
import { FieldHead } from "../edit/FieldHead.tsx";

const HEADING_ID = "cat-plan-h";
const SUMMARY_ID = "cat-plan-summary";
const LENGTHS_HINT_ID = "cat-plan-lengths-hint";
const SITTING_MIN = SittingMinutes.minValue ?? 15;
const SITTING_MAX = SittingMinutes.maxValue ?? 600;
const SITTING_STEP = 5;
const MODE_HINT_ID = "cat-plan-mode-hint";
const FILES_PICKER_ID = "cat-plan-files";
/** What a session hands over: any library file but a link (SC12). */
const PLAN_FILE_KINDS: FileKind[] = [
	"image",
	"video",
	"audio",
	"pdf",
	"doc",
	"code",
	"archive",
	"file",
];

const MODE_OPTIONS: { label: string; value: GroupScheduleMode }[] = [
	{ label: "Fixed cohorts", value: "fixed_cohorts" },
	{ label: "Rolling weekly", value: "rolling_templates" },
];
const WEEKDAY_OPTIONS = WEEKDAYS.map((d) => ({ label: d.label, value: String(d.value) }));

/** "Thu 26 Nov, 18:00" in the viewer's zone. */
const STARTS = new Intl.DateTimeFormat(undefined, {
	weekday: "short",
	day: "numeric",
	month: "short",
	hour: "2-digit",
	minute: "2-digit",
});

const rowDragId = (index: number) => `session:${index}`;
const indexOf = (id: unknown) => Number(String(id).replace("session:", ""));

let keySeq = 0;
const freshKey = () => `s${++keySeq}`;

interface SessionRowProps {
	index: number;
	entry: BlueprintSessionPlanEntry;
	/** The listing's length, shown while the sitting has none of its own; `null` hides the field (SC10). */
	lengthOf: number | null;
	only: boolean;
	onEntry: (patch: Partial<BlueprintSessionPlanEntry>) => void;
	onRemove: () => void;
	/** On rolling weekly templates, this sitting's weekday and start time (SC11). */
	template?: WeeklySessionTemplate;
	onTemplate?: (patch: Partial<WeeklySessionTemplate>) => void;
	/** The files this sitting hands over (SC12): open the picker for it, remove one, change when one opens. */
	onAttach: () => void;
	onRemoveFile: (fileId: string) => void;
	onFilePolicy: (fileId: string, policy: SessionFileRevealPolicy) => void;
}

function SessionRow(props: SessionRowProps): JSX.Element {
	const n = props.index + 1;
	const name = props.entry.title.trim() || `Session ${n}`;
	const sortable = useSortable({
		id: rowDragId(props.index),
		data: { type: "session", accepts: ["session"] },
		roleDescription: "session",
	});
	return (
		<div
			// oxlint-disable-next-line typescript/no-explicit-any
			ref={sortable.setNodeRef as any}
			class="cat-plan__session"
			data-dragging={sortable.isDragging.value || undefined}
		>
			<div class="cat-plan__head">
				<button
					type="button"
					class="cat-offer__grip"
					aria-label={`Reorder ${name}`}
					aria-roledescription={sortable.attributes["aria-roledescription"]}
					tabIndex={sortable.attributes.tabIndex}
					onPointerDown={sortable.listeners.onPointerDown}
					onKeyDown={sortable.listeners.onKeyDown}
				>
					<Icon name="grip" size="xs" />
				</button>
				<span class="cat-offer__step-number" aria-hidden="true">{n}</span>
				<InputText
					value={props.entry.title}
					onValueChange={(title) => props.onEntry({ title })}
					maxLength={80}
					placeholder={n === 1 ? "Title, e.g. Discovery" : `Session ${n} title`}
					aria-label={`Session ${n} title`}
					fluid
				/>
				{props.lengthOf !== null && (
					<NumberInput
						class="cat-plan__minutes"
						value={props.entry.durationMinutes ?? props.lengthOf}
						onValueChange={(raw) => {
							if (raw === null) return;
							const snapped = Math.round(raw / SITTING_STEP) * SITTING_STEP;
							const durationMinutes = Math.min(SITTING_MAX, Math.max(SITTING_MIN, snapped));
							if (durationMinutes !== props.entry.durationMinutes) {
								props.onEntry({ durationMinutes });
							}
						}}
						min={SITTING_MIN}
						max={SITTING_MAX}
						step={SITTING_STEP}
						maxFractionDigits={0}
						icon="clock"
						enableIconScrub
						suffix="min"
						aria-label={`Session ${n} length`}
					/>
				)}
				{!props.only && (
					<Button
						iconOnly
						icon={<Icon name="trash" size="xs" />}
						severity="danger"
						variant="text"
						size="sm"
						aria-label={`Remove ${name}`}
						onClick={props.onRemove}
					/>
				)}
			</div>
			<Textarea
				value={props.entry.description}
				onValueChange={(description) => props.onEntry({ description })}
				maxLength={600}
				rows={2}
				autoResize
				maxRows={8}
				placeholder="What this session covers"
				aria-label={`Session ${n} description`}
				fluid
			/>
			<PlanFiles
				number={n}
				files={props.entry.attachments ?? []}
				onAttach={props.onAttach}
				onRemove={props.onRemoveFile}
				onPolicy={props.onFilePolicy}
			/>
			{props.template && props.onTemplate && (
				<div class="cat-plan__when">
					<Select
						options={WEEKDAY_OPTIONS}
						value={String(props.template.weekday)}
						onValueChange={(v) => props.onTemplate?.({ weekday: Number(v) })}
						aria-label={`Session ${n} weekday`}
					/>
					<TimeTumbler
						value={props.template.startMinute}
						minuteStep={5}
						onValueChange={(m) => props.onTemplate?.({ startMinute: m })}
						aria-label={`Session ${n} start time`}
					/>
				</div>
			)}
		</div>
	);
}

/**
 * How a group session's cohorts open (SC11): Fixed cohorts, each opened by hand in Availability, or
 * Rolling weekly, where every week's session 1 starts a new run on the times set on each row. Rolling
 * runs open the horizon's weeks ahead, each with the listing's cohort size, and one that closes with
 * nobody booked is cancelled for the seller. The schedule is the listing's cohorts' own state
 * (`cohort-store`), saved through `PUT /api/catalogue/cohorts`, not the offer draft.
 */
function ScheduleMode(
	props: { listing: string; count: number; minutes: number; schedule: ListingCohorts },
) {
	const { schedule } = props;
	const rolling = schedule.scheduleMode === "rolling_templates";
	const next = schedule.cohorts
		.filter((c) => c.generated && c.phase === "enrolling" && c.firstStartsAt)
		.slice(0, 4)
		.map((c) => STARTS.format(new Date(c.firstStartsAt as string)));
	const hint = rolling
		? `Every week, session 1 starts a new run with its own ${schedule.cohortSize} seats. Runs open ${schedule.horizonWeeks} weeks ahead, buyers pick the start that suits them, and a run that closes with nobody booked is cancelled for you. Times are in ${schedule.timezone}.`
		: "You open each cohort yourself, with its dates, in the Availability section.";
	const choose = (value: unknown) => {
		const mode = GroupScheduleModeSchema.safeParse(value);
		if (!mode.success || mode.data === schedule.scheduleMode) return;
		saveSchedule(
			props.listing,
			mode.data,
			templateRows(schedule.weeklyTemplates, props.count),
			props.minutes,
		);
	};
	return (
		<div class="cat-plan__mode">
			<SelectButton
				options={MODE_OPTIONS}
				value={schedule.scheduleMode}
				onValueChange={choose}
				aria-label="How cohorts open"
				aria-describedby={MODE_HINT_ID}
			/>
			<p class="cat-sec__hint" id={MODE_HINT_ID}>{hint}</p>
			{rolling && next.length > 0 && (
				<p class="cat-sec__value">Next runs start {next.join(" · ")}</p>
			)}
			{scheduleError.value && <p class="cat-offer__problem" role="status">{scheduleError.value}</p>}
		</div>
	);
}

/**
 * SessionPlanBuilder — the listing's session plan (`/catalogue/[id]/plan`, Decision #525): how many
 * sessions one booking holds and what each covers, as ordered rows a seller adds, removes, writes and
 * drags into order (a title and a description travel with their session). Every change reaches the
 * draft only once the offer would save. An ongoing one-to-one listing is booked a session at a time,
 * so it has no plan, and the page says how to make it a series.
 */
export function SessionPlanBuilder(props: { listing: ListingDetail; team?: string }): JSX.Element {
	const { listing } = props;
	const back = workspaceHref(listing.id, { team: props.team, section: SUB_PAGE_SECTION.plan });
	const editor = offerEditorFor(listing.kind, listing.serviceType, listing.offer);
	const offer = listing.offer.archetype === "session" || listing.offer.archetype === "cohort"
		? listing.offer
		: null;

	const head = (
		<SubPageHead
			title="Session plan"
			intro="How many sessions one booking holds, in order, and what each one covers. Buyers see the breakdown on your listing and when they book."
			backHref={back}
			headingId={HEADING_ID}
		/>
	);

	if (!editor || !offer) {
		return (
			<div class="cat-sub">
				{head}
				<InlineNotice text="Saving the new delivery model. The plan opens here once it's saved." />
			</div>
		);
	}
	if (!hasPlan(offer)) {
		return (
			<div class="cat-sub">
				{head}
				<InlineNotice text="Buyers book this listing one session at a time, so it has no plan. To sell a series, choose Fixed number under How buyers book in the Offer section." />
			</div>
		);
	}
	return (
		<div class="cat-sub">
			{head}
			{offer.archetype === "cohort" && <CohortSchedule listing={listing.id} offer={offer} />}
			{offer.archetype !== "cohort" && <PlanRows listing={listing.id} offer={offer} />}
		</div>
	);
}

/** A group session's plan: its cohort schedule, read with the listing's cohorts, then the rows. */
function CohortSchedule(props: { listing: string; offer: TimedOffer }): JSX.Element {
	const slug = useSignal(props.listing);
	if (slug.peek() !== props.listing) slug.value = props.listing;
	useSignalEffect(() => {
		void loadCohorts(slug.value);
	});
	const schedule = cohorts.value;
	return (
		<>
			{schedule && (
				<ScheduleMode
					listing={props.listing}
					count={props.offer.count}
					minutes={props.offer.minutes}
					schedule={schedule}
				/>
			)}
			<PlanRows listing={props.listing} offer={props.offer} schedule={schedule} />
		</>
	);
}

function PlanRows(
	props: { listing: string; offer: TimedOffer; schedule?: ListingCohorts | null },
): JSX.Element {
	const gated = useGatedDraft<TimedOffer, ReturnType<typeof checkOffer>>(
		props.offer,
		checkOffer,
		commitOffer,
	);
	const offer = gated.value.value;
	const keys = useSignal<string[]>(Array.from({ length: offer.count }, freshKey));
	const dragIndex = useSignal<number | null>(null);
	const overIndex = useSignal<number | null>(null);
	const rows = planRows(offer);
	const problem = gated.problem.value;
	const varied = hasVariableSessionLengths(offer);
	const rolling = props.schedule?.scheduleMode === "rolling_templates" ? props.schedule : null;
	const templates = rolling ? templateRows(rolling.weeklyTemplates, offer.count) : null;
	const keepTemplates = (next: WeeklySessionTemplate[]) => {
		if (rolling) saveSchedule(props.listing, "rolling_templates", next, offer.minutes);
	};

	const move = (from: number, to: number) => {
		const next = [...keys.peek()];
		const [key] = next.splice(from, 1);
		next.splice(to, 0, key);
		keys.value = next;
		gated.set(withSessionMoved(offer, from, to));
		if (templates) keepTemplates(withTemplateMoved(templates, offer.count, from, to));
	};
	const add = () => {
		keys.value = [...keys.peek(), freshKey()];
		gated.set(withSessionAdded(offer));
		if (templates) keepTemplates(templateRows(templates, offer.count + 1));
	};
	const remove = (index: number) => {
		keys.value = keys.peek().filter((_, i) => i !== index);
		gated.set(withSessionRemoved(offer, index));
		if (templates) keepTemplates(withTemplateRemoved(templates, offer.count, index));
	};
	// One picker for the page (SC12): a row's Attach files names the sitting it fills.
	const attachTo = useSignal<number | null>(null);
	const attach = (index: number) => {
		attachTo.value = index;
		const room = SESSION_ATTACHMENTS_MAX - (rows[index]?.attachments?.length ?? 0);
		openPicker({
			requesterId: FILES_PICKER_ID,
			title: `Attach files to session ${index + 1}`,
			kinds: PLAN_FILE_KINDS,
			multiple: true,
			max: Math.max(1, room),
		});
	};
	const take = (assets: AssetItem[]) => {
		const index = attachTo.peek();
		attachTo.value = null;
		if (index === null) return;
		const files = assets.flatMap((a) => {
			const file = planFileOf({ id: a.id, assetId: a.assetId, name: a.name, ext: a.ext });
			return file ? [file] : [];
		});
		if (files.length > 0) gated.set(withFilesAttached(offer, index, files));
	};

	const from = dragIndex.value;
	const over = overIndex.value;
	const seamBefore = from !== null && over !== null && from > over ? over : null;
	const seamAfter = from !== null && over !== null && from < over ? over : null;

	return (
		<>
			<p class="cat-sec__value cat-offer__summary-line" id={SUMMARY_ID}>
				{planSummary(offer).join(" · ")}
			</p>
			<p class="cat-sec__hint">
				Files you attach open to each buyer by the rule beside them. A buyer gets them as they stood
				when the listing was last published before they booked, so on a live listing, file changes
				reach later bookings once you pause and resume it.
			</p>
			<AssetPicker requesterId={FILES_PICKER_ID} onPick={take} />
			<div class="cat-plan__switchrow">
				<FieldHead
					label="Variable session lengths"
					decorative
					hint="Give each session its own length. Sessions of different lengths are priced per hour, so your price becomes an hourly rate."
					hintId={LENGTHS_HINT_ID}
				>
					<ToggleSwitch
						value={varied}
						onValueChange={(on) => gated.set(withVariableLengths(offer, on))}
						aria-label="Variable session lengths"
						aria-describedby={LENGTHS_HINT_ID}
					/>
				</FieldHead>
			</div>
			<DndContext
				onDragStart={(e) => (dragIndex.value = indexOf(e.active.id))}
				onDragOver={(e) => (overIndex.value = e.over === null ? null : indexOf(e.over))}
				onDragEnd={(e) => {
					const start = dragIndex.value;
					const target = e.over === null ? null : indexOf(e.over);
					dragIndex.value = null;
					overIndex.value = null;
					if (e.canceled || start === null || target === null) return;
					move(start, target);
				}}
			>
				<ol class="cat-plan__sessions" aria-labelledby={HEADING_ID} aria-describedby={SUMMARY_ID}>
					{rows.map((entry, i) => (
						<li key={keys.value[i] ?? `row-${i}`} class="cat-plan__slot">
							<DropIndicator active={seamBefore === i} />
							<SessionRow
								index={i}
								entry={entry}
								lengthOf={varied ? Math.max(SITTING_MIN, offer.minutes) : null}
								only={offer.count <= SESSIONS_MIN}
								onEntry={(patch) => gated.set(withSessionEntry(offer, i, patch))}
								onRemove={() => remove(i)}
								onAttach={() => attach(i)}
								onRemoveFile={(fileId) => gated.set(withFileRemoved(offer, i, fileId))}
								onFilePolicy={(fileId, policy) =>
									gated.set(withFilePolicy(offer, i, fileId, policy))}
								template={templates?.[i]}
								onTemplate={templates
									? (patch) => keepTemplates(withTemplate(templates, offer.count, i, patch))
									: undefined}
							/>
							<DropIndicator active={seamAfter === i} />
						</li>
					))}
				</ol>
			</DndContext>
			{problem && <p class="cat-offer__problem" role="status">{problem.message}</p>}
			{canAddSession(offer)
				? (
					<div class="cat-offer__add">
						<Button
							label="Add session"
							icon={<Icon name="plus" size="xs" />}
							severity="neutral"
							variant="outlined"
							size="sm"
							onClick={add}
						/>
					</div>
				)
				: <p class="cat-sec__hint">A booking holds at most {SESSION_PLAN_MAX} sessions.</p>}
		</>
	);
}
