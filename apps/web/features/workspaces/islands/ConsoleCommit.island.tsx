import type { JSX } from "preact";
import { moduleCommit } from "../core/workspace-state.ts";
import { ModuleCommitButton } from "../components/ModuleCommitButton.tsx";

/**
 * ConsoleCommit — the open module's commit ("Publish team" on a draft's Settings) drawn in the page's
 * own head, for a module whose header band collapses (Decision #715). It reads the same `moduleCommit`
 * signal the band does, published by the module's island through `useModuleCommit`; nothing to commit,
 * nothing drawn.
 */
export default function ConsoleCommit(): JSX.Element | null {
	const commit = moduleCommit.value;
	return commit ? <ModuleCommitButton commit={commit} /> : null;
}
