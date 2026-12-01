import type { JSX } from "preact";
import { type Signal, useSignal, useSignalEffect } from "@preact/signals";
import { Dialog, Message } from "@projective/ui/feedback";
import { Button, Checkbox, FormControl, InputText, Textarea } from "@projective/ui/fields";
import { useIsMobile } from "@projective/ui/hooks";
import { COPYRIGHT_LIMITS } from "@projective/types/ops";
import { WorkspaceService } from "../../core/WorkspaceService.ts";

/** Props for {@link CounterNoticeDialog}. */
export interface CounterNoticeDialogProps {
	/** Two-way open state (the Dialog contract: a Signal). */
	open: Signal<boolean>;
	/** The held listing's slug. */
	slug: string;
	/** Called with the time the counter-notice was recorded. */
	onSent: (at: string) => void;
}

type Field = "name" | "address" | "explanation" | "statements" | "signature" | "form";

/** The server's keys (`counter.name`, a door's `name`) folded onto the form's own. */
function fieldOf(key: string): Field {
	const last = key.split(".").pop() ?? "";
	if (key.includes("statements") || last === "mistake" || last === "consent") return "statements";
	return (["name", "address", "explanation", "signature"] as const).find((f) => f === last) ??
		"form";
}

/**
 * CounterNoticeDialog — the seller's answer to a takedown on a copyright claim (MARKETPLACE SC8,
 * Decision #496): their name and address, why the listing was taken down by mistake, two statements
 * and a typed signature, sent once. It says what happens: the claimant is sent a copy, and the listing
 * stays off sale while a reviewer decides. A bottom sheet on a phone. ⚖️ The fields and their words are
 * counsel's; the server checks each again (`CounterNoticeSchema`, `ops.file_counter_notice`).
 */
export function CounterNoticeDialog(props: CounterNoticeDialogProps): JSX.Element {
	const { open } = props;
	const name = useSignal("");
	const address = useSignal("");
	const explanation = useSignal("");
	const mistake = useSignal(false);
	const consent = useSignal(false);
	const signature = useSignal("");
	const busy = useSignal(false);
	const errors = useSignal<Partial<Record<Field, string>>>({});
	const isMobile = useIsMobile();

	useSignalEffect(() => {
		if (!open.value) return;
		busy.value = false;
		errors.value = {};
	});

	async function send(): Promise<void> {
		if (busy.value) return;
		busy.value = true;
		errors.value = {};
		const res = await WorkspaceService.counterNotice({
			id: props.slug,
			counter: {
				name: name.value.trim(),
				address: address.value.trim(),
				explanation: explanation.value.trim(),
				statements: { mistake: mistake.value as true, consent: consent.value as true },
				signature: signature.value.trim(),
			},
		});
		busy.value = false;
		if (res.ok && res.data) {
			props.onSent(res.data.counterNoticedAt);
			open.value = false;
			return;
		}
		const next: Partial<Record<Field, string>> = {};
		for (const [key, message] of Object.entries(res.errors ?? {})) next[fieldOf(key)] ??= message;
		next.form = res.message ?? "Your counter-notice couldn't be sent. Try again in a moment.";
		errors.value = next;
	}

	const line = (
		field: "name" | "address" | "signature",
		label: string,
		value: Signal<string>,
		max: number,
		autoComplete?: string,
	) => (
		<FormControl
			label={label}
			error={errors.value[field]}
			status={errors.value[field] ? "invalid" : "default"}
		>
			{({ id, describedBy, status }) => (
				<InputText
					id={id}
					aria-describedby={describedBy}
					status={status}
					value={value}
					maxLength={max}
					autoComplete={autoComplete}
					fluid
					disabled={busy.value}
				/>
			)}
		</FormControl>
	);

	return (
		<Dialog
			visible={open}
			header="Send a counter-notice"
			class="cat-counter"
			width="36rem"
			position={isMobile ? "bottom" : "center"}
			footer={
				<div class="cat-counter__actions">
					<Button
						label="Cancel"
						severity="secondary"
						variant="text"
						onClick={() => (open.value = false)}
					/>
					<Button
						label="Send counter-notice"
						loading={busy.value}
						disabled={busy.value}
						onClick={() => void send()}
					/>
				</div>
			}
		>
			<div class="cat-counter__body">
				<p class="cat-counter__lede">
					If you believe the listing was taken down by mistake, tell us why. We send the claimant a
					copy, with your name and address, and a reviewer decides. The listing stays off sale
					meanwhile.
				</p>
				{errors.value.form
					? <Message severity="danger" variant="subtle" size="sm">{errors.value.form}</Message>
					: null}
				{line("name", "Full name", name, COPYRIGHT_LIMITS.name, "name")}
				{line("address", "Postal address", address, COPYRIGHT_LIMITS.address, "street-address")}
				<FormControl
					label="Why it was taken down by mistake"
					error={errors.value.explanation}
					status={errors.value.explanation ? "invalid" : "default"}
				>
					{({ id, describedBy, status }) => (
						<Textarea
							id={id}
							aria-describedby={describedBy}
							status={status}
							value={explanation}
							rows={4}
							autoResize
							maxRows={10}
							maxLength={COPYRIGHT_LIMITS.explanation}
							fluid
							disabled={busy.value}
						/>
					)}
				</FormControl>
				<Checkbox
					value={mistake}
					disabled={busy.value}
					label="I believe in good faith that the listing was taken down by mistake or misidentification."
					status={errors.value.statements ? "invalid" : "default"}
				/>
				<Checkbox
					value={consent}
					disabled={busy.value}
					label="I accept that the claimant may take the matter up with me directly."
					status={errors.value.statements ? "invalid" : "default"}
				/>
				{errors.value.statements
					? <p class="cat-counter__error">{errors.value.statements}</p>
					: null}
				{line(
					"signature",
					"Signature — type your full name",
					signature,
					COPYRIGHT_LIMITS.signature,
				)}
			</div>
		</Dialog>
	);
}
