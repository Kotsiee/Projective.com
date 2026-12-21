/**
 * human-issue — the words a schema check falls back to when its schema has none.
 *
 * A required field states its own sentence in its schema ("Please enter a title for your listing."),
 * and Zod keeps that sentence over this one. This map covers the checks nobody worded, so a form never
 * shows Zod's own text ("Too small: expected string to have >=1 characters"). Pass it to the parse:
 * `schema.safeParse(body, { error: humanIssue })`. It names no field, because the field it sits under
 * already does.
 */

/** The parts of a raw Zod issue the wording reads. */
export interface RawIssue {
	readonly code?: string;
	readonly origin?: string;
	readonly minimum?: number | bigint;
	readonly maximum?: number | bigint;
	readonly inclusive?: boolean;
	readonly input?: unknown;
}

/** `1 item` / `3 items`. */
function count(n: number | bigint | undefined, noun: string): string {
	return `${n} ${noun}${Number(n) === 1 ? "" : "s"}`;
}

/** The sentence for one issue, in plain words. */
export function humanIssue(issue: RawIssue): string {
	switch (issue.code) {
		case "too_small":
			if (issue.origin === "string") {
				return Number(issue.minimum) <= 1
					? "This can't be empty."
					: `Use at least ${count(issue.minimum, "character")}.`;
			}
			if (issue.origin === "array" || issue.origin === "set") {
				return `Add at least ${count(issue.minimum, "item")}.`;
			}
			return issue.inclusive === false
				? `Enter a number above ${issue.minimum}.`
				: `Enter ${issue.minimum} or more.`;
		case "too_big":
			if (issue.origin === "string") {
				return `Keep this to ${count(issue.maximum, "character")} or fewer.`;
			}
			if (issue.origin === "array" || issue.origin === "set") {
				return `Add up to ${count(issue.maximum, "item")}.`;
			}
			return issue.inclusive === false
				? `Enter a number below ${issue.maximum}.`
				: `Enter ${issue.maximum} or less.`;
		case "invalid_type":
			return issue.input === undefined || issue.input === null
				? "This is required."
				: "This isn't a value we can use here.";
		case "invalid_value":
			return "Choose one of the options.";
		case "invalid_format":
			return "This isn't in the right format.";
		default:
			return "This isn't a value we can use here.";
	}
}
