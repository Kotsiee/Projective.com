import type { JSX } from "preact";
import { useSignal, useSignalEffect } from "@preact/signals";
import "../styles/blocks.css";
import { Avatar } from "@projective/ui/display";
import { Message } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { BlockDialog, type BlockTarget } from "./BlockDialog.tsx";
import { blockList, blockListError, ensureBlockList } from "../core/blocks-store.ts";

/** "3 Dec 2026" in the reader's own locale; the list renders in the browser only, after its read. */
function blockedOn(iso: string): string {
	const at = new Date(iso);
	if (Number.isNaN(at.getTime())) return "";
	return at.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/**
 * BlockedPeopleList — Settings → Privacy's Blocked people (Decision #749 (D), (E)): everyone the viewer
 * has blocked, newest first, each with **Unblock** (through the shared {@link BlockDialog}). Only the
 * viewer's own blocks are listed; who blocked the viewer is never shown anywhere. Read from
 * `/api/user/blocks` when the list first renders, and again after a block made elsewhere on the page
 * made it stale; a refused read offers a retry and is never cached.
 */
export function BlockedPeopleList(): JSX.Element {
	const open = useSignal(false);
	const target = useSignal<BlockTarget | null>(null);

	// Loads on first render and after a new block made the list stale; a refusal waits for Try again.
	useSignalEffect(() => {
		if (blockList.value === null && blockListError.value === null) void ensureBlockList();
	});

	const people = blockList.value;
	const error = blockListError.value;

	let body: JSX.Element;
	if (people === null && error) {
		body = (
			<div class="blk-list__retry">
				<Message severity="danger" variant="subtle" size="sm">{error}</Message>
				<Button
					label="Try again"
					severity="secondary"
					variant="text"
					size="sm"
					onClick={() => {
						blockListError.value = null;
					}}
				/>
			</div>
		);
	} else if (people === null) {
		body = <p class="blk-list__empty" aria-busy="true">Loading the people you've blocked…</p>;
	} else if (people.length === 0) {
		body = <p class="blk-list__empty">You haven't blocked anyone.</p>;
	} else {
		body = (
			<ul class="blk-list" aria-label="Blocked people">
				{people.map((person) => (
					<li key={person.userId} class="blk-list__row">
						<Avatar image={person.avatar} label={person.name} size="sm" />
						<span class="blk-list__who">
							<a class="blk-list__name ui-hit-line" href={`/${person.handle}`}>{person.name}</a>
							<span class="blk-list__meta">
								@{person.handle} · Blocked {blockedOn(person.blockedAt)}
							</span>
						</span>
						<Button
							label="Unblock"
							severity="neutral"
							variant="outlined"
							size="sm"
							rounded
							aria-label={`Unblock ${person.name}`}
							onClick={() => {
								target.value = { handle: person.handle, name: person.name };
								open.value = true;
							}}
						/>
					</li>
				))}
			</ul>
		);
	}

	return (
		<>
			{body}
			<BlockDialog open={open} target={target.value} action="unblock" />
		</>
	);
}
