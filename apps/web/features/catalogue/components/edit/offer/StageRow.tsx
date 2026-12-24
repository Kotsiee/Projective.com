import type { JSX } from "preact";
import { useSortable } from "@projective/ui/dnd";
import {
	formatMoneyInput,
	InputText,
	NumberInput,
	Select,
	Textarea,
	ToggleSwitch,
} from "@projective/ui/fields";
import { displayLocale } from "@projective/ui/display";
import { Icon } from "@projective/ui/icons";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import { MONEY_FIELD, moneyDigits } from "@web/utils/money-field.ts";
import { toMajorUnits, toMinorUnits } from "@projective/types/finance";
import { StartTrigger } from "@projective/types/catalogue";
import type { Milestone } from "../../../types/catalogue-types.ts";
import {
	STAGE_DAYS_MAX,
	STAGE_LIST_MAX,
	stagePriceLine,
	TRIGGER_OPTIONS,
} from "../../../core/offer-model.ts";
import { ScopeChecklist } from "./ScopeChecklist.tsx";
import { SkillTags } from "./SkillTags.tsx";
import { ToggleHint } from "../FieldHead.tsx";

/** The drag id of stage `index`. */
export const stageDragId = (index: number) => `stage:${index}`;

/** Props for {@link StageRow}. */
export interface StageRowProps {
	index: number;
	stage: Milestone;
	currency: string;
	/** The listing's baseline ticket, in minor units, that an unpriced stage is sold at. */
	baselineMinor: number | null;
	problem: string | null;
	onPatch: (patch: Partial<Milestone>) => void;
	onRemove: () => void;
}

const TRIGGERS = TRIGGER_OPTIONS.map((o) => ({ label: o.label, value: o.value }));

/**
 * StageRow — one Pipeline stage as the seller defines it: its name and description, what it hands
 * over, what one ticket in it costs and how many days one takes, the skills it needs, when it starts,
 * and whether arriving tickets are funded at once (the Chain Reaction, #210). The first stage always
 * starts with the project, so it asks neither when nor whether to fund on arrival.
 */
export function StageRow(props: StageRowProps): JSX.Element {
	const { index, stage, currency } = props;
	const mask = useMaskFigures();
	const sortable = useSortable({
		id: stageDragId(index),
		data: { type: "stage", accepts: ["stage"] },
		roleDescription: "stage",
	});
	const base = `cat-offer-stage-${index}`;
	const label = stage.name.trim() || `Stage ${index + 1}`;
	const first = index === 0;

	return (
		<div
			// oxlint-disable-next-line typescript/no-explicit-any
			ref={sortable.setNodeRef as any}
			class="cat-offer__step"
			data-dragging={sortable.isDragging.value || undefined}
		>
			<div class="cat-offer__step-head">
				<button
					type="button"
					class="cat-offer__grip"
					aria-label={`Reorder ${label}`}
					aria-roledescription={sortable.attributes["aria-roledescription"]}
					tabIndex={sortable.attributes.tabIndex}
					onPointerDown={sortable.listeners.onPointerDown}
					onKeyDown={sortable.listeners.onKeyDown}
				>
					<Icon name="grip" size="xs" />
				</button>
				<InputText
					id={`${base}-name`}
					value={stage.name}
					onValueChange={(name) => props.onPatch({ name })}
					maxLength={80}
					placeholder="Name this stage"
					aria-label={`Stage ${index + 1} name`}
					aria-describedby={props.problem ? `${base}-problem` : undefined}
					status={props.problem ? "invalid" : "default"}
					fluid
				/>
				<button
					type="button"
					class="cat-offer__remove"
					aria-label={`Remove ${label}`}
					onClick={props.onRemove}
				>
					<Icon name="close" size="2xs" />
				</button>
			</div>
			{props.problem && <p class="cat-offer__problem" id={`${base}-problem`}>{props.problem}</p>}

			<Textarea
				value={stage.description}
				onValueChange={(description) => props.onPatch({ description })}
				maxLength={600}
				rows={2}
				autoResize
				maxRows={6}
				placeholder="What happens in this stage"
				aria-label={`${label} description`}
				fluid
			/>

			<div class="cat-sec__field">
				<span class="cat-sec__label">Deliverables</span>
				<ScopeChecklist
					label={`${label} deliverables`}
					itemLabel="deliverable"
					lines={stage.deliverables}
					onChange={(deliverables) => props.onPatch({ deliverables: [...deliverables] })}
					max={STAGE_LIST_MAX}
					maxLength={160}
					placeholder="Add a deliverable…"
				/>
			</div>

			<div class="cat-offer__row">
				<div class="cat-sec__field">
					<label class="cat-sec__label" for={`${base}-price`}>Ticket price</label>
					<NumberInput
						{...MONEY_FIELD}
						{...moneyDigits(currency)}
						id={`${base}-price`}
						value={toMajorUnits(stage.priceCents ?? null, currency)}
						onValueChange={(next: number | null) =>
							props.onPatch({ priceCents: toMinorUnits(next, currency) ?? undefined })}
						placeholder={props.baselineMinor === null
							? undefined
							: formatMoneyInput(props.baselineMinor, currency, displayLocale.value)}
						aria-describedby={`${base}-price-hint`}
					/>
					<p class="cat-sec__hint" id={`${base}-price-hint`}>
						{mask(stagePriceLine(stage, props.baselineMinor, currency))}
					</p>
				</div>
				<div class="cat-sec__field">
					<label class="cat-sec__label" for={`${base}-turnaround`}>Delivery time</label>
					<NumberInput
						id={`${base}-turnaround`}
						value={stage.turnaroundDays ?? null}
						onValueChange={(days: number | null) =>
							props.onPatch({ turnaroundDays: days === null ? null : Math.round(days) })}
						min={1}
						max={STAGE_DAYS_MAX}
						maxFractionDigits={0}
						suffix={stage.turnaroundDays === 1 ? "day" : "days"}
						aria-describedby={`${base}-turnaround-hint`}
					/>
					<p class="cat-sec__hint" id={`${base}-turnaround-hint`}>
						How long one ticket takes. Helps clients with a deadline find you.
					</p>
				</div>
			</div>

			<div class="cat-sec__field">
				<label class="cat-sec__label" for={`${base}-skills`}>Skills</label>
				<SkillTags
					id={`${base}-skills`}
					value={stage.skills}
					onChange={(skills) => props.onPatch({ skills })}
				/>
			</div>

			<div class="cat-sec__field">
				{first
					? <span class="cat-sec__label">Starts</span>
					: <label class="cat-sec__label" for={`${base}-start`}>Starts</label>}
				{first ? <p class="cat-sec__value">When the project starts</p> : (
					<>
						<Select
							id={`${base}-start`}
							options={TRIGGERS}
							value={stage.startTrigger}
							onValueChange={(v) => {
								const parsed = StartTrigger.safeParse(v);
								if (parsed.success) props.onPatch({ startTrigger: parsed.data });
							}}
						/>
						{stage.startTrigger === "fixed_offset" && (
							<NumberInput
								class="cat-offer__count"
								value={stage.lagDays}
								onValueChange={(n) => props.onPatch({ lagDays: Math.round(n ?? 0) })}
								min={0}
								max={90}
								maxFractionDigits={0}
								icon="calendar"
								enableIconScrub
								suffix={stage.lagDays === 1 ? "day" : "days"}
								aria-label={`Days after the previous stage that ${label} starts`}
							/>
						)}
					</>
				)}
			</div>

			{!first && (
				<div class="cat-sec__field">
					<ToggleHint
						label="Fund on arrival"
						hint="On: the buyer's escrow for this stage is held as soon as the previous one is approved. Off: the ticket waits here until the buyer funds it."
						hintId={`${base}-chain-hint`}
					>
						<ToggleSwitch
							value={stage.chainReaction}
							onValueChange={(chainReaction) => props.onPatch({ chainReaction })}
							label="Fund on arrival"
							aria-describedby={`${base}-chain-hint`}
						/>
					</ToggleHint>
				</div>
			)}
		</div>
	);
}
