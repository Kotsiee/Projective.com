import type { JSX } from "preact";
import { Button } from "@projective/ui/fields";
import type { ModuleCommit } from "../core/header-model.ts";

/**
 * ModuleCommitButton — a module's one commit at its own filled tier (§B.8.1): 1 amber money movement,
 * 2 the monochrome structural tone, 3 the primary workflow commit. Drawn by the header band where a
 * module has one, and by Settings' own page head now that Settings has no band (Decision #715).
 */
export function ModuleCommitButton({ commit }: { commit: ModuleCommit }): JSX.Element {
	const shared = {
		size: "sm" as const,
		label: commit.label,
		loading: commit.busy,
		disabled: commit.disabled,
		onClick: commit.run,
	};
	if (commit.tier === 1) return <Button {...shared} severity="accent" rounded />;
	if (commit.tier === 2) return <Button {...shared} structural />;
	return <Button {...shared} />;
}
