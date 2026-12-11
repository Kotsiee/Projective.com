import type { JSX } from "preact";
import { type Signal, useSignal, useSignalEffect } from "@preact/signals";
import "../styles/blocks.css";
import { Dialog, Message } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { useIsMobile } from "@projective/ui/hooks";
import { setBlocked } from "../core/blocks-store.ts";

/** Who a Block or Unblock control acts on. */
export interface BlockTarget {
	handle: string;
	name: string;
}

/** Props for {@link BlockDialog}. */
export interface BlockDialogProps {
	/** Two-way open state (the Dialog contract: a Signal). */
	open: Signal<boolean>;
	/** The person, or null before an entry point has chosen. */
	target: BlockTarget | null;
	/** What the press asks for: the opener reads the viewer's current block first. */
	action: "block" | "unblock";
	/** Told once the change has landed (the opener may move its own focus or state). */
	onDone?: (blocked: boolean) => void;
}

/**
 * BlockDialog — the one confirm every Block and Unblock entry point opens (Decision #749, PJ-78): the
 * profile rig's overflow menu, the profile foot beside Report, a conversation's menu, and Settings →
 * Privacy. It says plainly, before the press, what a block stops (both ways), what it removes (the
 * files shared between the two and their follows), what carries on (the projects, teams and
 * businesses both are in), and that the other person is never told. Then a done state. A bottom sheet
 * on a phone (a positioned `Dialog` docks under `--bp-md`). Dumb: the store calls `/api/user/blocks`.
 */
export function BlockDialog(props: BlockDialogProps): JSX.Element {
	const { open, target, action } = props;
	const busy = useSignal(false);
	const done = useSignal<{ message: string; blocked: boolean } | null>(null);
	const failure = useSignal<string | null>(null);
	const isMobile = useIsMobile();

	useSignalEffect(() => {
		if (!open.value) return;
		busy.value = false;
		done.value = null;
		failure.value = null;
	});

	async function confirm(): Promise<void> {
		if (!target || busy.value) return;
		busy.value = true;
		failure.value = null;
		const outcome = await setBlocked(target.handle, action === "block");
		busy.value = false;
		if (outcome.kind === "refused") {
			failure.value = outcome.message;
			return;
		}
		// The finished state keeps what landed: the opener re-reads the store and flips its own `action`.
		done.value = {
			message: outcome.message ||
				(outcome.blocked ? `You blocked ${target.name}.` : `You unblocked ${target.name}.`),
			blocked: outcome.blocked,
		};
		props.onDone?.(outcome.blocked);
	}

	const name = target?.name ?? "this person";
	const blocking = action === "block";
	const finished = done.value;
	const header = finished
		? (finished.blocked ? "Blocked" : "Unblocked")
		: (blocking ? `Block ${name}?` : `Unblock ${name}?`);

	return (
		<Dialog
			visible={open}
			header={header}
			class="blk-dlg"
			width="32rem"
			position={isMobile ? "bottom" : "center"}
			footer={
				<div class="blk-dlg__actions">
					{finished ? <Button label="Done" onClick={() => (open.value = false)} /> : (
						<>
							<Button
								label="Cancel"
								severity="secondary"
								variant="text"
								onClick={() => (open.value = false)}
							/>
							<Button
								label={blocking ? "Block" : "Unblock"}
								severity={blocking ? "danger" : "primary"}
								loading={busy.value}
								disabled={!target || busy.value}
								onClick={() => void confirm()}
							/>
						</>
					)}
				</div>
			}
		>
			<div class="blk-dlg__body">
				{finished
					? (
						<div role="status">
							<p class="blk-dlg__lede">{finished.message}</p>
							<p class="blk-dlg__meta">
								{finished.blocked
									? "You can unblock them any time in Settings → Privacy."
									: "Files and follows removed when you blocked them don't come back."}
							</p>
						</div>
					)
					: (
						<>
							{failure.value
								? <Message severity="danger" variant="subtle" size="sm">{failure.value}</Message>
								: null}
							{blocking
								? (
									<>
										<p class="blk-dlg__lede">
											{name}{" "}
											won't be able to message you, share files with you, invite you, apply to your
											projects, ask you for a quote or follow you, and you won't be able to do any
											of that with them.
										</p>
										<p class="blk-dlg__meta">
											Files you've shared with each other stop being shared, and you stop following
											each other. Projects, teams and businesses you're both in carry on as they
											are. We don't tell {name}.
										</p>
									</>
								)
								: (
									<>
										<p class="blk-dlg__lede">
											You'll both be able to message, invite and follow each other again.
										</p>
										<p class="blk-dlg__meta">
											Files and follows removed when you blocked them don't come back. We don't tell
											{" "}
											{name}.
										</p>
									</>
								)}
						</>
					)}
			</div>
		</Dialog>
	);
}
