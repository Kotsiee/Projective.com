import type {
	CertificationEntry,
	EducationEntry,
	ExperienceEntry,
} from "@projective/types/profile";

/**
 * role-dates — how a ledger row's dates read on a profile. A role: "Mar 2019 – Present",
 * "Mar 2019 – Jun 2023", or, where the owner gave only years, "2019 – 2023" (Decision #692). A
 * qualification and a certification read the same way (Decision #695): "Sep 2018 – Jun 2021",
 * "Mar 2022 – Mar 2025", or a certification with no expiry as its issue date alone. Each side carries
 * its month only when it has one, so "2019 – Jun 2023" is a valid reading. Pure and locale-free (the
 * short English month names the rest of the app prints), so the server render and an island agree to
 * the character.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Mar 2019" for a month 1–12, else the year alone; a month outside 1–12 is ignored, not guessed. */
export function yearMonth(year: string, month?: number | null): string {
	const name = month != null && Number.isInteger(month) ? MONTHS[month - 1] : undefined;
	return name ? `${name} ${year}` : year;
}

/**
 * The key a ledger row sorts by, newest first (`newestFirst`): "2019-03", or "2019-00" for a
 * year-only date, so rows in the same year order by month and a year-only one falls below them.
 */
export function monthSortKey(year: string, month?: number | null): string {
	const m = month != null && Number.isInteger(month) && month >= 1 && month <= 12 ? month : 0;
	return `${year}-${String(m).padStart(2, "0")}`;
}

/** The key a role sorts by: its start (`monthSortKey`). */
export function roleSortKey(e: Pick<ExperienceEntry, "start" | "startMonth">): string {
	return monthSortKey(e.start, e.startMonth);
}

/** A role's date range as a visitor reads it; a current role, or one with no end year, ends "Present". */
export function roleDates(
	e: Pick<ExperienceEntry, "start" | "startMonth" | "end" | "endMonth" | "current">,
): string {
	const end = e.current || !e.end ? "Present" : yearMonth(e.end, e.endMonth);
	return `${yearMonth(e.start, e.startMonth)} – ${end}`;
}

/** A qualification's dates: "Sep 2018 – Jun 2021"; one with no end year is still in progress. */
export function educationDates(
	e: Pick<EducationEntry, "start" | "startMonth" | "end" | "endMonth">,
): string {
	return `${yearMonth(e.start, e.startMonth)} – ${
		e.end ? yearMonth(e.end, e.endMonth) : "Present"
	}`;
}

/** A certification's dates: "Mar 2022 – Mar 2025", or the issue date alone when it never lapses. */
export function certificationDates(
	c: Pick<CertificationEntry, "issued" | "issuedMonth" | "expires" | "expiresMonth">,
): string {
	const issued = yearMonth(c.issued, c.issuedMonth);
	return c.expires ? `${issued} – ${yearMonth(c.expires, c.expiresMonth)}` : issued;
}
