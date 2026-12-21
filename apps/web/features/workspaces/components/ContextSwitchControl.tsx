import type { JSX } from "preact";
import { Button } from "@projective/ui/fields";
import type { WorkspaceRoster } from "@projective/types/workspace";
import { type ActingSwitchTarget, useActingSwitch } from "../hooks/useActingSwitch.ts";
import { cloneGlyph, ExitGlyph, SwitchGlyph } from "../core/workspace-glyphs.tsx";

/**
 * ContextSwitchControl — the one control that changes **who the session is acting as**, and the one
 * place the acting marker is decided.
 *
 * Entering an entity's console is not the same as *acting as* it: a member can read their team's
 * console while every action they take is still attributed to them personally. Conflating the two is
 * how a shared account ends up publishing a listing under the wrong identity, so the switch is an
 * explicit, deliberate control rather than a side-effect of navigation.
 *
 * It is a **tier-4 utility** of the Button matrix (§B.8.1): `<Button severity="neutral"
 * variant="outlined">` reading "Act as team" or "Stop acting" — never a fill, because the lane's one
 * filled control is its create action, and acting is a mode rather than a commitment. Its words and its
 * behaviour are {@link useActingSwitch}'s, which the console lane's footer circle also reads, so the two
 * say and do the same thing.
 *
 * ## Why the transition state replaces the label instead of covering it
 * A switch is a full document load and takes real time. A spinner beside a label that still reads
 * "Act as team" would be a UI insisting on the old context while the session has already moved — and
 * on a surface where the acting identity decides who gets paid, that is the most expensive kind of lie
 * available. So while `switching` is true the button carries **the destination instead of the origin**
 * ("Switching to Northwind…") in its `loading` state (disabled, `aria-busy`), inside an `aria-live`
 * region. A second press cannot race the navigation (the hook refuses re-entry too — belt and braces).
 *
 * ## Failure is shown, never navigated past
 * If the token could not be re-minted the hook deliberately does not navigate, and the message it
 * sets is rendered here as a live `role="alert"`. A half-switched session that silently loads the
 * next page would be wrong in a way the reader cannot see.
 */

// #region The single-acting invariant
/**
 * Resolve the ONE entity id the session is acting as, from a roster projection.
 *
 * This function exists so that "two entities cannot both show the acting marker" is a property of the
 * **model** rather than a hope about the data. Callers must never read `WorkspaceSummary.isActing`
 * directly; they compare an id against this single resolved answer via {@link isActingEntity}. Two
 * markers then cannot appear on one screen no matter what the projection says, because there is only
 * one value to match against.
 *
 * Resolution order, and why:
 *
 *   1. `roster.actingId`, when it names a listed entity — the scalar is the server's own authoritative
 *      answer and is structurally single-valued.
 *   2. Otherwise, the sole row flagged `isActing` — covers a projection whose scalar is stale but
 *      whose rows agree, which is still an unambiguous reading.
 *   3. Otherwise `null` — including the contradictory case where **several** rows claim it. Rendering
 *      nothing says "acting personally", which is coherent and safe; rendering several would assert
 *      something structurally impossible and would undermine every other marker on the surface. When
 *      the data cannot be trusted, the honest move is to withhold the claim, not to multiply it.
 */
export function resolveActingId(
	roster: Pick<WorkspaceRoster, "items" | "actingId">,
): string | null {
	const listed = roster.actingId && roster.items.some((i) => i.id === roster.actingId)
		? roster.actingId
		: null;
	if (listed) return listed;

	const flagged = roster.items.filter((i) => i.isActing);
	return flagged.length === 1 ? flagged[0].id : null;
}

/**
 * Whether an entity is THE acting one. The only sanctioned way to decide an acting marker on a list
 * — pass the id and the single value {@link resolveActingId} returned.
 */
export function isActingEntity(id: string, actingId: string | null): boolean {
	return actingId !== null && actingId === id;
}
// #endregion

// #region Component
/** The acting-context switch. See the module header for the transition and failure contracts. */
export function ContextSwitchControl(props: ActingSwitchTarget): JSX.Element {
	const acting = useActingSwitch(props);
	return (
		<div class="wsp-ctxswitch" data-kind={props.kind} aria-live="polite">
			<Button
				severity="neutral"
				variant="outlined"
				size="sm"
				icon={cloneGlyph(acting.copy.action === "exit" ? ExitGlyph : SwitchGlyph)}
				loading={acting.busy}
				label={acting.busy ? acting.copy.busyLabel : acting.copy.label}
				aria-label={acting.name}
				onClick={acting.press}
			/>
			{acting.error && <p class="wsp-ctxswitch__error" role="alert">{acting.error}</p>}
		</div>
	);
}
// #endregion
