import type { JSX } from "preact";
import type { WorkspaceKind } from "@projective/types/workspace";
import type { WorkspaceModule } from "../core/module-registry.tsx";

/**
 * ModulePlaceholder — the honest surface for a module that has nothing of its own to draw right now:
 * a state it is in, or a read that failed, and the way on where one exists.
 *
 * Two situations wear this shape:
 *
 *   - **A module that HANDS OFF.** Its whole surface lives at another address (the public profile
 *     while its editor can't be read here; the wallet while the Finance read failed; a module whose
 *     static route wins over `[module]`). The placeholder says so and links there, rather than
 *     drawing a second implementation to keep in step.
 *   - **A module in a STATE.** "This entity has no payout policy.", or "Billing couldn't be read
 *     just now. Try again in a moment." — a fact about this entity, said in one line.
 *
 * It never announces a module as "next" or "not built yet" (PRD-A3): every module in the registry has
 * a real body (`ModuleScreen`'s switch is exhaustive) — Analytics with Standing (Decision #713), and a
 * team's Verification as a section of Settings. So a `note` is always required: the placeholder must
 * say something true and specific, never a shrug. There is no in-body title or subtitle: the header
 * band already names the module (Decision #308).
 */

export interface ModulePlaceholderProps {
	module: WorkspaceModule;
	/**
	 * The entity kind, so the placeholder carries the same `.wsp[data-kind]` token scope as every other
	 * screen. Without it the `--wsp-kind` tints silently fall back and a delegating module would be the
	 * one page on the surface that is not tinted like its entity.
	 */
	kind?: WorkspaceKind;
	/** Where the module's surface lives, when it hands off. */
	href?: string | null;
	/** Call-to-action label for {@link href}. */
	linkLabel?: string;
	/** The state this instance is in, said plainly ("This entity has no payout policy."). Required. */
	note: string;
}

/** The shared body for a module that hands off, or is in a state it can only name. */
export function ModulePlaceholder(props: ModulePlaceholderProps): JSX.Element {
	const { module } = props;

	return (
		<div class="wsp" data-kind={props.kind}>
			<div class="wsp__stack">
				<section class="wsp-band wsp-band--head wsp-band--tail" aria-label={module.label}>
					<div class="wsp-band__inner">
						<p class="wsp-pagehead__note">{props.note}</p>
						{props.href
							? (
								<p class="wsp-moneyhead">
									<a class="wsp-moneyhead__link ui-hit" href={props.href}>
										{props.linkLabel ?? `Open ${module.label.toLowerCase()}`}
									</a>
								</p>
							)
							: null}
					</div>
				</section>
			</div>
		</div>
	);
}
