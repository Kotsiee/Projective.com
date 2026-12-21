import type { JSX } from "preact";
import { type Signal, useSignal, useSignalEffect } from "@preact/signals";
import { useRef } from "preact/hooks";
import "../styles/listing-create.css";
import { Dialog } from "@projective/ui/feedback";
import {
	Button,
	FormControl,
	InputText,
	SelectButton,
	useFieldValidation,
} from "@projective/ui/fields";
import {
	CatalogueKind,
	LISTING_TITLE_MAX,
	LISTING_TITLE_REQUIRED,
	type ServiceType,
} from "@projective/types/catalogue";
import type { CreateCategory } from "@projective/types/org";
import { DeliveryModelField } from "@web/components/DeliveryModelField.tsx";
import { LISTING_DELIVERY_MODELS, LISTING_MODEL_HELP } from "@web/utils/delivery-models.ts";
import { formFocusEntry, formKeyNav, formPointerDown } from "@features/projects/core/form-keys.ts";
import { CreateCategoryField } from "../components/CreateCategoryField.tsx";
import { CatalogueService } from "../core/CatalogueService.ts";

/**
 * CatalogueCreateModal — Quick-Init for listings: the only create surface (there is no
 * `/catalogue/new`). Mounted once, by the global `CreateHost` (Decision #788), which opens it over any
 * page: the header's "+", the console's New listing, the empty state and a `?create=product` ⁄
 * `?create=service:<model>` deep link all arrive the same way.
 *
 * It asks only what the seller knows before the draft exists: the title, product or service (and a
 * service's delivery model) and the CREATE category if they know it. The delivery model and the
 * category are the Edit page's own controls. The currency is not asked (Decision #778): the listing is
 * priced in the seller's account currency (`UserContext.homeCurrency`) and one quiet line says so. A
 * created draft opens on its workspace's Basics section.
 *
 * The keyboard is the project forms' rule (`form-keys.ts`, Decision #778): Enter in the title moves to
 * the next field and never creates the draft; only the footer's Create draft does.
 */

// #region Vocabulary
const KIND_OPTIONS = [
	{ label: "Product", value: "product" },
	{ label: "Service", value: "service" },
];

const KIND_HINT =
	"A product is a digital file a buyer downloads as it is. A service is work you do for them.";

/** The model a new service opens on when nothing named one. */
const DEFAULT_MODEL: ServiceType = "One-Off";
// #endregion

export interface CatalogueCreateModalProps {
	/** Whether it is open. A `Signal`, because `Dialog` writes its own dismissal into it. */
	open: Signal<boolean>;
	/** The kind and delivery model it opens on. */
	kind?: CatalogueKind;
	model?: ServiceType;
	/** The team whose catalogue the listing joins; absent, the viewer's own. */
	team?: string;
	/** The seller's account currency (`UserContext.homeCurrency`): what the listing is priced in. */
	defaultCurrency: string;
	onClose: () => void;
	/** The new draft's slug. */
	onCreated: (slug: string) => void;
}

export default function CatalogueCreateModal(props: CatalogueCreateModalProps): JSX.Element {
	const title = useSignal("");
	const kind = useSignal<CatalogueKind>("service");
	const model = useSignal<ServiceType>(DEFAULT_MODEL);
	const category = useSignal<CreateCategory | null>(null);
	const submitting = useSignal(false);
	const error = useSignal<string | null>(null);
	const titleScope = useRef<HTMLDivElement>(null);
	const titleField = useFieldValidation({
		problem: () => title.value.trim() ? null : LISTING_TITLE_REQUIRED,
		problemStatus: "required",
	});
	const wasOpen = useRef(false);
	const seed = useRef(props);
	seed.current = props;

	// Every opening starts from the request, so a dismissed draft never reappears half-filled.
	useSignalEffect(() => {
		const open = props.open.value;
		if (open && !wasOpen.current) {
			title.value = "";
			kind.value = seed.current.kind ?? "service";
			model.value = seed.current.model ?? DEFAULT_MODEL;
			category.value = null;
			submitting.value = false;
			error.value = null;
			titleField.reset();
		}
		wasOpen.current = open;
	});

	const isService = kind.value === "service";

	async function submit(): Promise<void> {
		if (submitting.peek()) return;
		const name = title.value.trim();
		if (!name) {
			titleField.touched.value = true;
			return;
		}
		submitting.value = true;
		error.value = null;
		const res = await CatalogueService.create({
			title: name,
			kind: kind.value,
			serviceType: isService ? model.value : undefined,
			createCategory: category.value ?? undefined,
			currency: props.defaultCurrency,
		}, props.team ?? null);
		submitting.value = false;
		if (res.ok && res.data) props.onCreated(res.data.listing.id);
		else error.value = res.message ?? "Couldn't create the listing. Try again.";
	}

	return (
		<Dialog
			visible={props.open}
			onVisibleChange={(visible) => {
				if (!visible) props.onClose();
			}}
			header="Create a listing"
			modal
			width="40rem"
			class="cat-create"
			initialFocusRef={titleScope}
			footer={
				<div class="cat-create__actions">
					<Button variant="text" label="Cancel" onClick={props.onClose} />
					<Button
						variant="filled"
						structural
						label={submitting.value ? "Creating…" : "Create draft"}
						loading={submitting.value}
						disabled={!title.value.trim()}
						onClick={submit}
					/>
				</div>
			}
		>
			<div
				class="cat-create__body"
				onKeyDownCapture={formKeyNav}
				onFocusInCapture={formFocusEntry}
				onPointerDownCapture={formPointerDown}
			>
				<div ref={titleScope}>
					<FormControl
						label="Title"
						status={titleField.hintStatus.value}
						error={titleField.message.value ?? undefined}
					>
						{({ id, describedBy }) => (
							<InputText
								id={id}
								aria-describedby={describedBy}
								value={title}
								placeholder={isService ? "Name your service" : "Name your product"}
								block
								maxLength={LISTING_TITLE_MAX}
								required
								status={titleField.status.value}
								onFocus={titleField.handlers.onFocus}
								onBlur={titleField.handlers.onBlur}
							/>
						)}
					</FormControl>
				</div>

				<FormControl label="Type" hint={KIND_HINT} collapseHint>
					{({ id, describedBy }) => (
						<SelectButton
							id={id}
							aria-label="Type"
							aria-describedby={describedBy}
							options={KIND_OPTIONS}
							value={kind}
							onValueChange={(v) => {
								const parsed = CatalogueKind.safeParse(v);
								if (parsed.success) kind.value = parsed.data;
							}}
						/>
					)}
				</FormControl>

				{isService && (
					<DeliveryModelField
						models={LISTING_DELIVERY_MODELS}
						help={LISTING_MODEL_HELP}
						value={model.value}
						onChange={(next) => (model.value = next)}
					/>
				)}

				<CreateCategoryField
					value={category.value}
					onChange={(next) => (category.value = next)}
				/>

				<p class="cat-create__meta">
					Priced in {props.defaultCurrency}, your account currency.
				</p>

				{error.value && <p class="cat-create__error" role="alert">{error.value}</p>}
			</div>
		</Dialog>
	);
}
