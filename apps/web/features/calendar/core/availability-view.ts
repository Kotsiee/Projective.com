import { isSlug } from "@projective/types/slugs";
import type { PresetUser } from "@projective/types/scheduling";

/**
 * availability-view — the `/calendar` address for its two modes. `?view=availability` turns the hub
 * from the agenda into the full-page availability manager, and `?preset=<avp- slug>` names the
 * template open in it, so the server renders the right lane, bands and body in the first byte and a
 * reload, a shared link or Back lands on the same template. Anything else reads as the agenda, and an
 * unknown slug as the default template.
 */

/** Which of the hub's two pages a URL addresses. */
export type CalendarMode = "agenda" | "availability";

export const VIEW_PARAM = "view";
export const PRESET_PARAM = "preset";

/** The mode a `/calendar` URL addresses. */
export function calendarModeOf(url: URL): CalendarMode {
	return url.searchParams.get(VIEW_PARAM) === "availability" ? "availability" : "agenda";
}

/** The template slug a URL names, when it is shaped like one. */
export function presetSlugOf(url: URL): string | null {
	const slug = url.searchParams.get(PRESET_PARAM);
	return slug && isSlug(slug, "preset") ? slug : null;
}

/** The address of a mode, and in the availability mode optionally of one template. */
export function calendarModeHref(mode: CalendarMode, presetSlug?: string | null): string {
	if (mode === "agenda") return "/calendar";
	const query = new URLSearchParams({ [VIEW_PARAM]: "availability" });
	if (presetSlug) query.set(PRESET_PARAM, presetSlug);
	return `/calendar?${query}`;
}

// #region Template usage
/**
 * What a template's row says about who uses it (Decision #698), as one muted middot line: "Default",
 * the owners whose weekly hours mirror it (Profile · Team · Business, by name, since there is one of
 * each), then the services that book against it as a count ("2 services"), since their titles would
 * not fit a lane row. A template nothing follows says "Not in use", so an unused one reads as such
 * rather than as a blank.
 */
export function templateUsageMeta(isDefault: boolean, users: readonly PresetUser[]): string {
	const owners = users.flatMap((u) =>
		u.kind === "profile"
			? "Profile"
			: u.kind === "team"
			? "Team"
			: u.kind === "business"
			? "Business"
			: []
	);
	const services = users.filter((u) => u.kind === "service").length;
	const parts = [
		...(isDefault ? ["Default"] : []),
		...owners,
		...(services ? [`${services} service${services === 1 ? "" : "s"}`] : []),
	];
	return parts.length ? parts.join(" · ") : "Not in use";
}
// #endregion
