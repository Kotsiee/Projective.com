import type { JSX } from "preact";
import type { ProjectSetup } from "../../types/projects-types.ts";
import { protectionsOf } from "../../core/contract-terms.ts";

/**
 * SetupProtections — the agreement in force, what protects the owner under it, and the way to read its
 * terms (Decision #781). The Contract section states it and the Publish dialog confirms it, so the two
 * can never promise different things. Plain sentences, never boxed (§B.4).
 */
export function SetupProtections(
	{ setup, onViewTerms }: { setup: ProjectSetup; onViewTerms: () => void },
): JSX.Element {
	const { agreement, lines } = protectionsOf(setup);
	return (
		<div class="psu-protect">
			<p class="psu-protect__agreement">
				{agreement}.{" "}
				<button type="button" class="psu-inline-action ui-hit" onClick={onViewTerms}>View terms</button>
			</p>
			<ul class="psu-protect__lines">
				{lines.map((line) => <li key={line}>{line}</li>)}
			</ul>
		</div>
	);
}
