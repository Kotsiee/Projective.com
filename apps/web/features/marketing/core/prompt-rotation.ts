/**
 * prompt-rotation — the order the hero search's "Try" prompts cycle in (`SearchBar`), pure so it is
 * unit-tested apart from the island that animates it.
 *
 * The first batch is the head of the pool (the most-listed terms), so the server renders it and
 * hydration agrees. After that, every batch is drawn from a shuffled queue of the terms not yet
 * shown in the current pass, so each term appears once before any repeats. When the queue runs out
 * mid-batch it refills with the whole pool, minus what the batch already holds, and with the batch
 * on screen moved to the back. So a batch never repeats a term, and never repeats the one before it
 * when the pool holds at least two batches' worth.
 */

/** A rotation over one pool. */
export interface PromptRotation {
	/** The batch the server renders. */
	first: string[];
	/** Whether there is anything to rotate to (the pool is larger than one batch). */
	rotates: boolean;
	/** The batch after `current`. */
	next(current: readonly string[]): string[];
}

/** The pool without blank or case-insensitively repeated labels, in first-seen order. */
export function uniquePrompts(pool: readonly string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const raw of pool) {
		const label = raw.trim();
		const key = label.toLowerCase();
		if (!label || seen.has(key)) continue;
		seen.add(key);
		out.push(label);
	}
	return out;
}

/** Fisher–Yates over a copy; `random` is injectable so the tests are deterministic. */
function shuffled<T>(items: readonly T[], random: () => number): T[] {
	const out = [...items];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

/** Build the rotation for `pool` in batches of `size`. */
export function createPromptRotation(
	pool: readonly string[],
	size: number,
	random: () => number = Math.random,
): PromptRotation {
	const unique = uniquePrompts(pool);
	const first = unique.slice(0, size);
	let queue = shuffled(unique.slice(size), random);

	const next = (current: readonly string[]): string[] => {
		if (unique.length <= size) return [...first];
		const onScreen = new Set(current);
		const batch: string[] = [];
		while (batch.length < size) {
			if (queue.length === 0) {
				const pending = shuffled(unique.filter((t) => !batch.includes(t)), random);
				// Stable partition: the terms not on screen first, so they are drawn before a repeat.
				queue = [
					...pending.filter((t) => !onScreen.has(t)),
					...pending.filter((t) => onScreen.has(t)),
				];
			}
			const term = queue.shift();
			if (term === undefined) break;
			if (!batch.includes(term)) batch.push(term);
		}
		return batch;
	};

	return { first, rotates: unique.length > size, next };
}
