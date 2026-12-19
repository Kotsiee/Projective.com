import type { JSX } from "preact";
import { type Signal, useSignal, useSignalEffect } from "@preact/signals";
import { useRef } from "preact/hooks";
import "../styles/delete-project.css";
import { Dialog, Message } from "@projective/ui/feedback";
import { Button, FormControl, InputText } from "@projective/ui/fields";
import type { ProjectDeletability } from "../types/projects-types.ts";
import { ProjectSidebarService } from "../core/ProjectSidebarService.ts";
import {
	blockerSentence,
	confirmsTitle,
	type DeleteFallback,
	fallbackFor,
} from "../core/project-delete-model.ts";

/**
 * DeleteProjectDialog — the permanent delete behind a project kebab's "Delete project" (Decision #779).
 *
 * Opening it asks the server whether the project may go outright (`GET /api/projects/:slug/delete`).
 * Where it may, the owner types the project's name and "Delete permanently" removes it with its stages,
 * tickets, messages and history; files stay in their owners' libraries. Where something outside the
 * owner's side depends on it, the dialog says what and hands over to Cancel or Archive instead, so
 * their history survives (root CLAUDE.md §5). The island decides nothing: the verdict is the server's
 * and the wording is `project-delete-model.ts`'s. Initial focus lands on "Keep project", never on the
 * destructive button.
 */
export interface DeleteProjectDialogProps {
	/** Visibility, owned by the caller (the shared overlay contract is signal-first). */
	open: Signal<boolean>;
	/** The project's route address (`prj-…`), or `null` while nothing is targeted. */
	slug: string | null;
	/** The project's name: what the owner types to confirm. */
	title: string | null;
	/** Whether this viewer may cancel the engagement, so a blocked delete may offer it. */
	canCancel: boolean;
	/** The project is gone; `message` is the server's notice. */
	onDeleted: (slug: string, message: string | null) => void;
	/** A blocked delete handed over to the soft door that fits. */
	onFallback: (action: DeleteFallback) => void;
}

export function DeleteProjectDialog(props: DeleteProjectDialogProps): JSX.Element {
	const { open, onDeleted, onFallback } = props;
	const verdict = useSignal<ProjectDeletability | null>(null);
	const loading = useSignal(false);
	const loadError = useSignal<string | null>(null);
	const typed = useSignal("");
	const busy = useSignal(false);
	const submitError = useSignal<string | null>(null);
	const target = useRef({ slug: props.slug, title: props.title });
	target.current = { slug: props.slug, title: props.title };
	const request = useRef(0);
	const actionsRef = useRef<HTMLDivElement>(null);

	async function load(): Promise<void> {
		const { slug } = target.current;
		const my = ++request.current;
		verdict.value = null;
		loadError.value = null;
		submitError.value = null;
		typed.value = "";
		if (!slug) return;
		loading.value = true;
		const res = await ProjectSidebarService.deletability(slug);
		if (my !== request.current) return;
		loading.value = false;
		if (!res.ok || !res.data) {
			loadError.value = res.message ??
				"Whether this project can be deleted could not be read. Please try again.";
			return;
		}
		verdict.value = res.data;
	}

	useSignalEffect(() => {
		if (open.value) void load();
		else request.current++;
	});

	async function confirm(): Promise<void> {
		const { slug, title } = target.current;
		if (!slug || !title || busy.value || !confirmsTitle(typed.value, title)) return;
		busy.value = true;
		submitError.value = null;
		const res = await ProjectSidebarService.deletePermanently(slug, typed.value);
		busy.value = false;
		if (!res.ok) {
			submitError.value = res.message ?? "The project could not be deleted. Please try again.";
			return;
		}
		open.value = false;
		onDeleted(slug, res.message ?? null);
	}

	const name = props.title || "this project";
	const current = verdict.value;
	const blocked = current && !current.deletable ? current.reason : null;
	const fallback = blocked ? fallbackFor(blocked, props.canCancel) : null;
	const ready = current?.deletable === true && confirmsTitle(typed.value, props.title ?? "");

	return (
		<Dialog
			visible={open}
			header={blocked ? "This project stays on record" : "Delete this project?"}
			role="alertdialog"
			class="pdel"
			width="32rem"
			initialFocusRef={actionsRef}
			footer={
				<div ref={actionsRef} class="pdel__actions">
					<Button
						label="Keep project"
						severity="secondary"
						variant="text"
						onClick={() => (open.value = false)}
					/>
					{fallback
						? (
							<Button
								label={fallback === "cancel" ? "Cancel project instead" : "Archive project instead"}
								severity="danger"
								onClick={() => {
									open.value = false;
									onFallback(fallback);
								}}
							/>
						)
						: (
							<Button
								label="Delete permanently"
								severity="danger"
								loading={busy.value}
								disabled={!ready || busy.value}
								onClick={() => void confirm()}
							/>
						)}
				</div>
			}
		>
			<div class="pdel__body">
				{loading.value
					? <p class="pdel__meta" role="status">Checking what depends on this project…</p>
					: null}

				{loadError.value
					? (
						<div class="pdel__notice">
							<Message severity="danger" variant="subtle" size="sm">{loadError.value}</Message>
							<Button
								label="Try again"
								severity="secondary"
								variant="text"
								size="sm"
								onClick={() => void load()}
							/>
						</div>
					)
					: null}

				{blocked ? <p class="pdel__lede">{blockerSentence(blocked)}</p> : null}

				{current?.deletable
					? (
						<>
							<p class="pdel__lede">
								Deleting <strong>{name}</strong>{" "}
								removes it for good, with its stages, tickets, messages and history. Its files stay
								in your Files library.
							</p>
							<FormControl label={`Type "${name}" to confirm`} collapseHint>
								{({ id, describedBy }) => (
									<InputText
										id={id}
										aria-describedby={describedBy}
										value={typed}
										autoComplete="off"
										spellcheck={false}
										block
										disabled={busy.value}
										onValueChange={(v: string) => (typed.value = v)}
										onKeyDown={(event) => {
											if (event.key === "Enter") {
												event.preventDefault();
												void confirm();
											}
										}}
									/>
								)}
							</FormControl>
							<p class="pdel__meta">This cannot be undone</p>
						</>
					)
					: null}

				{submitError.value
					? (
						<Message
							severity="danger"
							variant="subtle"
							size="sm"
							closable
							onClose={() => (submitError.value = null)}
						>
							{submitError.value}
						</Message>
					)
					: null}
			</div>
		</Dialog>
	);
}
