import type { ComponentChildren, JSX } from "preact";
import { Avatar, MetaLine } from "@projective/ui/display";
import { Tooltip } from "@projective/ui/feedback";
import { Icon, type IconName } from "@projective/ui/icons";
import { newestFirst } from "./tab-shared.tsx";
import {
	certificationDates as credentialDates,
	educationDates as qualificationDates,
	monthSortKey,
	roleDates,
	roleSortKey,
} from "../../core/role-dates.ts";
import type {
	CertificationEntry,
	EducationEntry,
	ExperienceEntry,
	ProfileTabPayload,
} from "../../types/profile-types.ts";

/**
 * ExperienceTab — the Experience section: career history, education and certifications as three
 * hairline-separated lists in one column, newest first. A SERVER component; the only hydration root
 * it mounts is the verified crest's Tooltip.
 */
export interface ExperienceTabProps {
	payload: ProfileTabPayload;
}

// #region Row
/** One ledger row as a visitor reads it; `actions` is the owner's per-row controls (Decision #439). */
export interface LedgerRowProps {
	logo?: string;
	/** What stands in for a missing logo: the ledger's own mark (Decision #694). */
	icon?: IconName;
	org: string;
	title: ComponentChildren;
	dates: string;
	summary?: string;
	link?: string;
	/** The issuer's credential ID, read beside the issuer. */
	credentialId?: string;
	actions?: ComponentChildren;
	/** The owner's handle on the row, for focus to return to its controls. */
	rowKey?: string;
}

/** The mark each ledger shows when a row has no logo. */
export const LEDGER_ICON = {
	experience: "building",
	education: "graduation-cap",
	certifications: "award",
} as const satisfies Record<string, IconName>;

/**
 * A ledger row: the logo, what and where, the dates — and, for the owner, its controls. The logo is
 * decorative (the name sits beside it), so it carries no accessible name of its own.
 */
export function LedgerRow(
	{ logo, icon = "building", org, title, dates, summary, link, credentialId, actions, rowKey }:
		LedgerRowProps,
): JSX.Element {
	return (
		<li class={actions ? "pf-tl pf-ownerblock" : "pf-tl"} data-row={rowKey}>
			<Avatar
				image={logo}
				icon={<Icon name={icon} />}
				size={28}
				shape="square"
				loading="lazy"
				class="pf-tl__logo"
			/>
			<div class="pf-tl__body">
				<span class="pf-tl__title">{title}</span>
				<MetaLine
					as="span"
					class="pf-tl__org"
					items={[org, credentialId && `Credential ID ${credentialId}`]}
				/>
				{summary ? <p class="pf-tl__summary">{summary}</p> : null}
				{link
					? (
						<a class="pf-tl__link" href={link} target="_blank" rel="noopener">
							View credential <Icon name="external-link" size="2xs" />
						</a>
					)
					: null}
			</div>
			<span class="pf-tl__dates">{dates}</span>
			{actions ? <div class="pf-tl__actions">{actions}</div> : null}
		</li>
	);
}

function Section(
	{ title, children }: { title: string; children: ComponentChildren },
): JSX.Element {
	return (
		<section class="pf-exp__section">
			<h2 class="pf-h">{title}</h2>
			<ul class="pf-exp__list" role="list">{children}</ul>
		</section>
	);
}
// #endregion

// #region Entry shapes
/** "Mar 2019 – Present", or "2019 – 2023" for a year-only role (`roleDates`). */
export function experienceDates(e: ExperienceEntry): string {
	return roleDates(e);
}

/** "Sep 2018 – Jun 2021", or "2014 – 2018" for a year-only qualification (`qualificationDates`). */
export function educationDates(e: EducationEntry): string {
	return qualificationDates(e);
}

/** "Mar 2022 – Mar 2025", or the issue date alone (`credentialDates`). */
export function certificationDates(c: CertificationEntry): string {
	return credentialDates(c);
}

/** A qualification's title: "BSc · Computer Science", or the credential alone when no field is given. */
export function educationTitle(e: Pick<EducationEntry, "credential" | "field">): string {
	return [e.credential, e.field].filter(Boolean).join(" · ");
}

/** A certification's name, with the platform's verified crest where it holds. */
export function certificationTitle(c: CertificationEntry): ComponentChildren {
	if (!c.verified) return c.name;
	return (
		<>
			{c.name}
			<Tooltip content="Verified by Projective">
				<span class="pf-tl__crest" tabIndex={0} role="img" aria-label="Verified by Projective">
					<Icon name="seal-check" filled size="xs" />
				</span>
			</Tooltip>
		</>
	);
}
// #endregion

export function ExperienceTab({ payload }: ExperienceTabProps): JSX.Element {
	const experience = newestFirst(payload.experience, roleSortKey);
	const education = newestFirst(payload.education, (e) => monthSortKey(e.start, e.startMonth));
	const certifications = newestFirst(
		payload.certifications,
		(c) => monthSortKey(c.issued, c.issuedMonth),
	);

	return (
		<div class="pf-exp">
			{experience.length
				? (
					<Section title="Experience">
						{experience.map((e) => (
							<LedgerRow
								key={e.id}
								logo={e.logo}
								org={e.org}
								title={e.role}
								dates={experienceDates(e)}
								summary={e.summary}
							/>
						))}
					</Section>
				)
				: null}
			{education.length
				? (
					<Section title="Education">
						{education.map((e) => (
							<LedgerRow
								key={e.id}
								logo={e.logo}
								icon={LEDGER_ICON.education}
								org={e.school}
								title={educationTitle(e)}
								dates={educationDates(e)}
							/>
						))}
					</Section>
				)
				: null}
			{certifications.length
				? (
					<Section title="Certifications">
						{certifications.map((c) => (
							<LedgerRow
								key={c.id}
								logo={c.logo}
								icon={LEDGER_ICON.certifications}
								org={c.issuer}
								title={certificationTitle(c)}
								dates={certificationDates(c)}
								link={c.credentialUrl}
								credentialId={c.credentialId}
							/>
						))}
					</Section>
				)
				: null}
		</div>
	);
}
