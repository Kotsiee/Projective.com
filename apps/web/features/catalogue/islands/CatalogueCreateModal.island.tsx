import type { JSX } from "preact";
import { useSignal, useSignalEffect } from "@preact/signals";
import "../styles/console.css";
import { Dialog, HintPopover } from "@projective/ui/feedback";
import { Button, InputText, Select, SelectButton } from "@projective/ui/fields";
import { CreateCategory } from "@projective/types/org";
import { formFocusEntry, formKeyNav, formPointerDown } from "@features/projects/core/form-keys.ts";
import { CatalogueService } from "../core/CatalogueService.ts";
import { CREATE_CATEGORY_OPTIONS, MODEL_OPTIONS } from "../core/catalogue-model.ts";
import { closeCreate, consoleReady, consoleUrl } from "../core/console-store.ts";
import { CatalogueKind, ServiceType, workspaceHref } from "@projective/types/catalogue";

/**
 * CatalogueCreateModal — Quick-Init for listings: the only create surface (there is no
 * `/catalogue/new`). It is open exactly while the console URL carries `?create=` — the lane's and
 * footer's New listing, the empty state, and any `?create=product` / `?create=service:<model>` deep
 * link all arrive the same way — and closing it strips the parameter in place.
 *
 * It asks only what the seller knows before the draft exists: the title, product or service (and a
 * service's delivery model) and the CREATE category if they know it. The currency is not asked
 * (Decision #778): the listing is priced in the seller's account currency (`UserContext.homeCurrency`)
 * and one quiet line says so. A created draft opens on its workspace's Basics section.
 *
 * The keyboard is the project forms' rule (`form-keys.ts`, Decision #778): Enter in the title moves to
 * the next field and never creates the draft; only the footer's Create draft does.
 */

// #region Vocabulary
const KIND_OPTIONS = [
	{ label: "Product", value: "product" },
	{ label: "Service", value: "service" },
];

const NOT_YET = "none";

const CATEGORY_OPTIONS = [
	...CREATE_CATEGORY_OPTIONS.map((c) => ({ label: c.label, value: c.value })),
	{ label: "Not yet", value: NOT_YET },
];

const TITLE_ID = "cat-create-title";
const KIND_LABEL_ID = "cat-create-kind-label";
const KIND_HINT_ID = "cat-create-kind-hint";
const MODEL_ID = "cat-create-model";
const CATEGORY_LABEL_ID = "cat-create-category-label";
const CATEGORY_HINT_ID = "cat-create-category-hint";
const TITLE_MAX = 200;
// #endregion

export interface CatalogueCreateModalProps {
	/** The seller's account currency (`UserContext.homeCurrency`): what the listing is priced in. */
	defaultCurrency: string;
}

export default function CatalogueCreateModal(props: CatalogueCreateModalProps): JSX.Element {
	const visible = useSignal(false);
	const title = useSignal("");
	const kind = useSignal<CatalogueKind>("service");
	const model = useSignal<ServiceType>("One-Off");
	const category = useSignal<string>(NOT_YET);
	const touched = useSignal(false);
	const submitting = useSignal(false);
	const error = useSignal<string | null>(null);

	useSignalEffect(() => {
		const url = consoleUrl.value;
		const open = consoleReady.value && url.createOpen;
		if (open && !visible.peek()) {
			title.value = "";
			kind.value = url.createKind ?? "service";
			model.value = url.createModel ?? "One-Off";
			category.value = NOT_YET;
			touched.value = false;
			submitting.value = false;
			error.value = null;
		}
		visible.value = open;
	});

	async function submit(): Promise<void> {
		const name = title.value.trim();
		if (!name) {
			touched.value = true;
			error.value = "Name your listing.";
			return;
		}
		submitting.value = true;
		error.value = null;
		const createCategory = CreateCategory.safeParse(category.value);
		const res = await CatalogueService.create({
			title: name,
			kind: kind.value,
			serviceType: kind.value === "service" ? model.value : undefined,
			createCategory: createCategory.success ? createCategory.data : undefined,
			currency: props.defaultCurrency,
		});
		submitting.value = false;
		if (res.ok && res.data) {
			const team = consoleUrl.peek().team;
			closeCreate();
			globalThis.location.assign(
				workspaceHref(res.data.listing.id, { team, tab: "edit", section: "basics" }),
			);
			return;
		}
		error.value = res.message ?? "Couldn't create the listing. Try again.";
	}

	const isService = kind.value === "service";
	const kindHint = isService
		? "A service is delivered as a pipeline, a one-off, a direct deliverable or a session."
		: "A product is a ready-to-buy digital deliverable.";
	const categoryHint = CREATE_CATEGORY_OPTIONS.find((c) => c.value === category.value)?.hint ??
		"You can choose it later, before you publish.";

	return (
		<Dialog
			visible={visible}
			onVisibleChange={(v) => {
				if (!v) closeCreate();
			}}
			header="Create a listing"
			modal
			width="36rem"
			class="cat-create"
			footer={
				<div class="cat-create__actions">
					<Button variant="text" label="Cancel" onClick={closeCreate} />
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
				<div class="cat-create__field">
					<label class="cat-create__label" for={TITLE_ID}>Title</label>
					<InputText
						id={TITLE_ID}
						value={title}
						placeholder={isService ? "Name your service" : "Name your product"}
						block
						maxLength={TITLE_MAX}
						required
						status={touched.value && !title.value.trim() ? "required" : "default"}
						onBlur={() => (touched.value = true)}
					/>
				</div>

				<div
					class="cat-create__field"
					role="group"
					aria-labelledby={KIND_LABEL_ID}
					aria-describedby={KIND_HINT_ID}
				>
					<div class="cat-create__labelrow">
						<span class="cat-create__label" id={KIND_LABEL_ID}>Type</span>
						<HintPopover label="About type">{kindHint}</HintPopover>
					</div>
					<SelectButton
						options={KIND_OPTIONS}
						value={kind.value}
						onValueChange={(v) => {
							const parsed = CatalogueKind.safeParse(v);
							if (parsed.success) kind.value = parsed.data;
						}}
					/>
					<span class="ui-visually-hidden" id={KIND_HINT_ID}>{kindHint}</span>
				</div>

				{isService && (
					<div class="cat-create__field">
						<label class="cat-create__label" for={MODEL_ID}>Delivery model</label>
						<Select
							id={MODEL_ID}
							options={[...MODEL_OPTIONS]}
							value={model.value}
							onValueChange={(v) => {
								const parsed = ServiceType.safeParse(v);
								if (parsed.success) model.value = parsed.data;
							}}
							fluid
						/>
					</div>
				)}

				<div
					class="cat-create__field"
					role="group"
					aria-labelledby={CATEGORY_LABEL_ID}
					aria-describedby={CATEGORY_HINT_ID}
				>
					<div class="cat-create__labelrow">
						<span class="cat-create__label" id={CATEGORY_LABEL_ID}>CREATE category</span>
						<HintPopover label="About CREATE category">{categoryHint}</HintPopover>
					</div>
					<SelectButton
						class="cat-create__categories"
						options={CATEGORY_OPTIONS}
						value={category.value}
						onValueChange={(v) => {
							if (typeof v === "string") category.value = v;
						}}
					/>
					<span class="ui-visually-hidden" id={CATEGORY_HINT_ID}>{categoryHint}</span>
				</div>

				<p class="cat-create__meta">
					Priced in {props.defaultCurrency}, your account currency.
				</p>

				{error.value && <p class="cat-create__error" role="alert">{error.value}</p>}
			</div>
		</Dialog>
	);
}
