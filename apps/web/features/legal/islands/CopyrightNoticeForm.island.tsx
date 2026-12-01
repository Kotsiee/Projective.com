import type { ComponentType, JSX } from "preact";
import { useMemo } from "preact/hooks";
import { type Signal, useSignal } from "@preact/signals";
import "../styles/notice.css";
import { Message } from "@projective/ui/feedback";
import {
	Button,
	Checkbox,
	FormControl,
	InputText,
	SelectButton,
	Textarea,
} from "@projective/ui/fields";
import { COPYRIGHT_LIMITS, type CopyrightRole } from "@projective/types/ops";
import {
	type CaptchaController,
	createCaptchaController,
} from "@features/auth/core/captcha-controller.ts";
import type { CaptchaFieldProps } from "@features/auth/components/CaptchaField.tsx";
import { emptyNoticeDraft, type NoticeDraft, sendNotice } from "../notice/core/notice-form.ts";

/** Props for {@link CopyrightNoticeForm}. */
export interface CopyrightNoticeFormProps {
	/** A listing address the page was opened with (`?listing=`), prefilled. */
	listing?: string;
}

type Errors = Partial<Record<keyof NoticeDraft | "form", string>>;

const ROLES: ReadonlyArray<{ label: string; value: CopyrightRole }> = [
	{ label: "I own the work", value: "owner" },
	{ label: "I act for the owner", value: "agent" },
];

/**
 * CopyrightNoticeForm — a rights-holder's copyright notice about one listing on Projective, sent
 * without an account (MARKETPLACE SC8, Decision #496 (A)): the listing's address, who is writing and
 * how to reach them, the work and how the listing uses it, three statements and a typed signature.
 * One filled **Send notice**, then a sent state that says what happens next. The bot check (action
 * `notice`) arms on the first focus, as the newsletter's does. Dumb: `sendNotice` only; the server
 * checks every field again. ⚖️ The fields and their words are counsel's; the page is shut until
 * `copyright_notices_enabled` is on.
 */
export default function CopyrightNoticeForm(props: CopyrightNoticeFormProps): JSX.Element {
	const start = emptyNoticeDraft(props.listing ?? "");
	const fields = {
		listing: useSignal(start.listing),
		name: useSignal(""),
		email: useSignal(""),
		role: useSignal<string>("owner"),
		organisation: useSignal(""),
		address: useSignal(""),
		work: useSignal(""),
		workUrl: useSignal(""),
		infringement: useSignal(""),
		goodFaith: useSignal(false),
		accurate: useSignal(false),
		authorised: useSignal(false),
		signature: useSignal(""),
	};
	const errors = useSignal<Errors>({});
	const busy = useSignal(false);
	const sent = useSignal<string | null>(null);
	const captcha = useMemo<CaptchaController>(() => createCaptchaController(), []);
	const Widget = useSignal<ComponentType<CaptchaFieldProps> | null>(null);
	const armed = useSignal(false);

	function arm(): void {
		if (armed.value) return;
		armed.value = true;
		captcha.phase.value = "loading";
		import("@features/auth/components/CaptchaField.tsx")
			.then((module) => {
				Widget.value = module.CaptchaField;
			})
			.catch(() => {
				captcha.phase.value = "failed";
			});
	}

	function draft(): NoticeDraft {
		return {
			listing: fields.listing.value,
			name: fields.name.value,
			email: fields.email.value,
			role: fields.role.value as CopyrightRole,
			organisation: fields.organisation.value,
			address: fields.address.value,
			work: fields.work.value,
			workUrl: fields.workUrl.value,
			infringement: fields.infringement.value,
			goodFaith: fields.goodFaith.value,
			accurate: fields.accurate.value,
			authorised: fields.authorised.value,
			signature: fields.signature.value,
		};
	}

	async function send(e: Event): Promise<void> {
		e.preventDefault();
		if (busy.value) return;
		busy.value = true;
		errors.value = {};
		arm();
		const token = await captcha.take();
		const outcome = await sendNotice(draft(), token ?? undefined);
		busy.value = false;
		captcha.reset();
		if (outcome.kind === "filed") {
			sent.value = outcome.message;
			return;
		}
		errors.value = { ...outcome.errors, form: outcome.message };
	}

	if (sent.value) {
		return (
			<section class="lgl-notice__sent" role="status" aria-live="polite">
				<h2 class="lgl-notice__heading">Notice sent</h2>
				<p class="lgl-notice__lede">{sent.value}</p>
				<p class="lgl-notice__meta">
					If a reviewer takes the listing down, its seller is told the reason, and may answer with a
					counter-notice, which we forward to you.
				</p>
			</section>
		);
	}

	const text = (
		key: keyof NoticeDraft,
		label: string,
		value: Signal<string>,
		opts: { max: number; type?: string; autoComplete?: string; hint?: string; long?: boolean },
	) => (
		<FormControl
			label={label}
			hint={opts.hint}
			hintMode="inline"
			error={errors.value[key]}
			status={errors.value[key] ? "invalid" : "default"}
		>
			{({ id, describedBy, status }) =>
				opts.long
					? (
						<Textarea
							id={id}
							aria-describedby={describedBy}
							status={status}
							value={value}
							rows={4}
							autoResize
							maxRows={12}
							maxLength={opts.max}
							fluid
							disabled={busy.value}
						/>
					)
					: (
						<InputText
							id={id}
							aria-describedby={describedBy}
							status={status}
							value={value}
							type={opts.type}
							autoComplete={opts.autoComplete}
							maxLength={opts.max}
							fluid
							disabled={busy.value}
						/>
					)}
		</FormControl>
	);

	const CaptchaWidget = Widget.value;

	return (
		<form class="lgl-notice" onSubmit={send} onFocusIn={arm} noValidate>
			{errors.value.form
				? <Message severity="danger" variant="subtle" size="sm">{errors.value.form}</Message>
				: null}

			<fieldset class="lgl-notice__group">
				<legend class="lgl-notice__heading">The listing</legend>
				{text("listing", "Listing address", fields.listing, {
					max: COPYRIGHT_LIMITS.url,
					hint: "The address of the listing's page, ending /view/svc-… or /view/prd-….",
				})}
			</fieldset>

			<fieldset class="lgl-notice__group">
				<legend class="lgl-notice__heading">You</legend>
				<SelectButton
					aria-label="Whose work it is"
					options={ROLES as Array<{ label: string; value: string }>}
					value={fields.role}
					disabled={busy.value}
				/>
				{text("name", "Full name", fields.name, {
					max: COPYRIGHT_LIMITS.name,
					autoComplete: "name",
				})}
				{text("organisation", "Organisation (optional)", fields.organisation, {
					max: COPYRIGHT_LIMITS.organisation,
					autoComplete: "organization",
				})}
				{text("email", "Email", fields.email, {
					max: COPYRIGHT_LIMITS.email,
					type: "email",
					autoComplete: "email",
					hint: "We write to you here about this notice, and nowhere else.",
				})}
				{text("address", "Postal address", fields.address, {
					max: COPYRIGHT_LIMITS.address,
					autoComplete: "street-address",
				})}
			</fieldset>

			<fieldset class="lgl-notice__group">
				<legend class="lgl-notice__heading">The work</legend>
				{text("work", "The work you own", fields.work, {
					max: COPYRIGHT_LIMITS.work,
					long: true,
					hint: "What it is, and when and where it was first published.",
				})}
				{text("workUrl", "Where it can be seen (optional)", fields.workUrl, {
					max: COPYRIGHT_LIMITS.url,
					type: "url",
				})}
				{text("infringement", "How the listing uses it", fields.infringement, {
					max: COPYRIGHT_LIMITS.infringement,
					long: true,
				})}
			</fieldset>

			<fieldset class="lgl-notice__group">
				<legend class="lgl-notice__heading">Statements</legend>
				<Checkbox
					value={fields.goodFaith}
					disabled={busy.value}
					label="I believe in good faith that this use of the work isn't authorised by its owner, their agent or the law."
					status={errors.value.goodFaith ? "invalid" : "default"}
				/>
				<Checkbox
					value={fields.accurate}
					disabled={busy.value}
					label="The information in this notice is accurate."
					status={errors.value.accurate ? "invalid" : "default"}
				/>
				<Checkbox
					value={fields.authorised}
					disabled={busy.value}
					label="I own the work, or I'm authorised to act for its owner."
					status={errors.value.authorised ? "invalid" : "default"}
				/>
				{errors.value.goodFaith ?? errors.value.accurate ?? errors.value.authorised
					? (
						<p class="lgl-notice__error">
							{errors.value.goodFaith ?? errors.value.accurate ?? errors.value.authorised}
						</p>
					)
					: null}
				{text("signature", "Signature — type your full name", fields.signature, {
					max: COPYRIGHT_LIMITS.signature,
				})}
			</fieldset>

			{CaptchaWidget ? <CaptchaWidget controller={captcha} action="notice" /> : null}

			<div class="lgl-notice__actions">
				<Button type="submit" label="Send notice" loading={busy.value} disabled={busy.value} />
			</div>
		</form>
	);
}
