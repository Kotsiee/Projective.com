import type { JSX } from "preact";
import type { Signal } from "@preact/signals";
import { batch, useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { AutoComplete, Button, Select } from "@projective/ui/fields";
import { UserAvatar } from "@web/components/UserAvatar.tsx";
import {
	type InviteRecipient,
	type ParsedRecipient,
	recipientAddress,
} from "@projective/types/invites";
import { useContactSearch } from "@features/messaging/hooks/useContactSearch.ts";
import { normaliseHandle } from "@features/share/core/people-picker.ts";
import {
	applyOutcome,
	batchProblem,
	draftBatch,
	type InviteRoleOption,
	type InviteSeats,
	type InviteSendOutcome,
	leftoverDraft,
	type QueuedRecipient,
	seatProblem,
	toRecipients,
	typedFragment,
	withPicked,
} from "../core/invite-queue.ts";

/**
 * InviteBar — the Invite modal's one action row (Decision #405): an address field, the role the
 * invitation offers and Invite. The field takes `@handles` and emails together, a pasted list
 * included; Invite reads it as one batch at that role and sends it. What was refused goes back into
 * the field with the first reason in the message slot under the row — a slot that holds its height,
 * so an answer never moves the rows below it. A lock reason (no grantable role, no free seat, a
 * business's manager cap) is said in the same slot before anything is pressed.
 *
 * The field is the package `AutoComplete` in free-text mode, a combobox over the people the viewer
 * works with (`suggest`): ArrowUp/ArrowDown move, Enter picks, Escape shuts the list, and a pick
 * replaces the fragment being typed; Enter with no row active submits the form. Its rest, hover,
 * focus and invalid states are the §A.7 token layer's, and its invalid contour paints only once focus
 * has left it.
 */

// #region Props
export interface InviteBarProps {
	open: Signal<boolean>;
	targetId: string;
	/** The noun for the field's accessible name ("project", "team"). */
	noun: string;
	availableRoles: readonly InviteRoleOption[];
	defaultRoleId: string | null;
	onSend: (recipients: InviteRecipient[]) => Promise<InviteSendOutcome>;
	seats?: InviteSeats | null;
	refuse?: (r: ParsedRecipient) => string | null;
	queueProblem?: (queue: readonly QueuedRecipient[]) => string | null;
	blocked?: string | null;
	suggest?: boolean;
	excludeHandles?: ReadonlySet<string>;
}
// #endregion

/** At most this many suggestions under the field. */
const SUGGESTION_LIMIT = 5;
/** Characters typed before people are suggested. */
const SUGGEST_MIN = 2;

type Tone = "success" | "danger";

export function InviteBar(props: InviteBarProps): JSX.Element {
	const roles = props.availableRoles;
	const fallbackRole = roles.find((r) => r.id === props.defaultRoleId)?.id ?? roles[0]?.id ?? "";

	const draft = useSignal("");
	const role = useSignal(fallbackRole);
	const sending = useSignal(false);
	const message = useSignal<{ tone: Tone; text: string } | null>(null);

	// The role the surface last proposed: a reopen seeded to another role (a role's own row) re-seeds.
	const seededFor = useRef(props.defaultRoleId);
	if (seededFor.current !== props.defaultRoleId) {
		seededFor.current = props.defaultRoleId;
		role.value = fallbackRole;
	}
	if (!roles.some((r) => r.id === role.value) && fallbackRole) role.value = fallbackRole;

	const isOpen = props.open.value;
	useEffect(() => {
		if (isOpen) return;
		batch(() => {
			draft.value = "";
			sending.value = false;
			message.value = null;
			role.value = fallbackRole;
		});
	}, [isOpen]);

	const contacts = useContactSearch({ loadOnMount: false, limit: SUGGESTION_LIMIT * 2 });
	const pending = draftBatch(draft.value, role.value, props.refuse);
	const inField = new Set(pending.queue.map((r) => r.key));
	const fragment = typedFragment(draft.value);
	const suggestions = props.suggest && fragment.length >= SUGGEST_MIN && !fragment.includes("@") &&
			contacts.query.value === fragment && !contacts.loading.value
		? contacts.contacts.value.flatMap((c) => {
			const handle = normaliseHandle(c.handle);
			return handle !== null && !inField.has(`handle:${handle}`) &&
					!(props.excludeHandles?.has(handle) ?? false)
				? [{ handle, name: c.name, avatar: c.avatar }]
				: [];
		}).slice(0, SUGGESTION_LIMIT)
		: [];
	const avatarOf = new Map(suggestions.map((s) => [s.handle, s.avatar]));

	const lock = props.blocked ?? seatProblem(props.seats, pending.queue.length) ??
		props.queueProblem?.(pending.queue) ?? null;
	const shown = lock ? { tone: "danger" as const, text: lock } : message.value;
	const painted = shown?.tone === "danger" && !lock;
	const inviteBlocked = sending.value || roles.length === 0 || lock !== null || !draft.value.trim();

	// #region Handlers
	/** Ask for the people matching the fragment being typed (the field's text after its last comma). */
	function complete(text: string): void {
		if (!props.suggest) return;
		const q = typedFragment(text);
		if (q.length >= SUGGEST_MIN && !q.includes("@")) contacts.setQuery(q);
	}

	/** A pick replaces the fragment being typed with the chosen @handle. */
	function pick(handle: string): void {
		draft.value = withPicked(draft.peek(), handle);
	}

	async function send(): Promise<void> {
		if (inviteBlocked) return;
		const sendable = draftBatch(draft.peek(), role.peek(), props.refuse);
		if (sendable.queue.length === 0) {
			message.value = {
				tone: "danger",
				text: batchProblem(sendable) ?? "Add an email address or an @handle.",
			};
			return;
		}
		batch(() => {
			sending.value = true;
			message.value = null;
		});
		const outcome = await props.onSend(toRecipients(sendable.queue));
		const refused = applyOutcome(sendable.queue, outcome);
		if (outcome.error) {
			batch(() => {
				sending.value = false;
				message.value = { tone: "danger", text: outcome.error ?? "" };
			});
			return;
		}
		const firstRefusal = refused[0]?.error
			? `${recipientAddress(refused[0])}: ${refused[0].error}`
			: null;
		const problem = firstRefusal ?? batchProblem(sendable);
		batch(() => {
			sending.value = false;
			draft.value = leftoverDraft(refused, sendable);
			message.value = problem
				? { tone: "danger", text: [outcome.message, problem].filter(Boolean).join(" ") }
				: outcome.message
				? { tone: "success", text: outcome.message }
				: null;
		});
	}
	// #endregion

	const messageId = `inv-message-${props.targetId}`;

	return (
		<form
			class="inv-bar"
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				void send();
			}}
		>
			<div class="inv-bar__row">
				<div class="inv-bar__field">
					<AutoComplete
						freeText
						fluid
						value={draft}
						suggestions={suggestions.map((c) => ({
							value: c.handle,
							label: c.name,
							description: `@${c.handle}`,
						}))}
						minLength={SUGGEST_MIN}
						delay={0}
						emptyMessage={null}
						onComplete={complete}
						onValueChange={() => (message.value = null)}
						onSelect={(item) => pick(item.value)}
						itemTemplate={(item) => (
							<span class="inv-suggest__item">
								<UserAvatar image={avatarOf.get(item.value) ?? null} label={item.label} size="sm" />
								<span class="inv-suggest__name">{item.label}</span>
								<span class="inv-suggest__handle">{item.description}</span>
							</span>
						)}
						placeholder="Email or @handle…"
						aria-label={`Invite people to this ${props.noun} by email or @handle`}
						aria-describedby={shown ? messageId : undefined}
						status={painted ? "invalid" : "default"}
						disabled={sending.value}
					/>
				</div>
				<Select
					class="inv-bar__role"
					options={roles.map((r) => ({ label: r.name, value: r.id }))}
					value={role}
					panelWidth="auto"
					disabled={roles.length === 0 || sending.value}
					aria-label="Role they are invited as"
				/>
				<Button
					type="submit"
					variant="filled"
					severity="primary"
					class="inv-bar__invite"
					label="Invite"
					disabled={inviteBlocked}
					loading={sending.value}
				/>
			</div>
			<p
				class="inv-bar__message"
				id={messageId}
				role="status"
				aria-live="polite"
				data-tone={shown?.tone}
			>
				{shown?.text}
			</p>
		</form>
	);
}
