import type { HomeVerificationBadge, HomeViewModel } from "@projective/types/home";
import type { VerificationStamp } from "@projective/types/org";
import { MetaLine, StatusDot, VerificationStampBadge } from "@projective/ui/display";
import { ProfileProgressAvatar } from "@web/features/shell/components/ProfileProgressAvatar.tsx";
import HomeHeaderActions from "../islands/HomeHeaderActions.island.tsx";
import HomeReliabilityRing from "../islands/HomeReliabilityRing.island.tsx";
import HomeStatusAvatar from "../islands/HomeStatusAvatar.island.tsx";
import HomeStatusControl from "../islands/HomeStatusControl.island.tsx";
import { greetingAt, greetingName, OPEN_BRIEFS_HREF } from "../core/home-view.ts";
import { homeStatusSource } from "../core/home-status.ts";

/**
 * HomeBand — the header every `/home` tab shares (Decision #680, refining #633, #676 and #677).
 *
 * The top bar spans the page's whole width (Decision #718): one `1fr auto 1fr` row with the person's
 * status pill at the far inline start, the acting-as pill — `[avatar] Personal · £0.00 ▾`, the live
 * balance — true-centred, and the `···` kebab flush to the inline end (`HomeHeaderActions`). The
 * band's empty space answers a right-click with the kebab's menu. Under them, the identity, centred and
 * held to `--home-band-max` (720px): the avatar inside its setup ring, its pip the person's status
 * (StatusDot's shapes); the greeting in the display register, a link to the principal's profile; and
 * one centred line of facts.
 *
 * The facts are a MetaLine — text, never controls (§B.11), and never the status: on a person's own home
 * the status is the top bar's own control that opens the status picker (Decision #701, amending #676
 * (A)); the avatar and the control are islands so both redraw when it changes. A seller's Reliability
 * Index sits under the facts as a ring and its percentage (`HomeReliabilityRing`, Decision #767): one
 * quiet button that opens the breakdown. Where nobody may change
 * it, the status is still the bar's first cell, as a dot and its word. Settings and the page tabs are
 * not here: they share the docking tab row under the band (`HomeDockTabs`).
 */

/** The identity's badge as the stamp `VerificationStampBadge` draws (the console's hero reads it too). */
export const STAMP_OF: Readonly<Record<HomeVerificationBadge, VerificationStamp>> = {
	none: "none",
	"seal-check": "id_verified",
	"shield-check": "vault_verified",
	"keystone-check": "corporate_verified",
};

/** The band's id: the surface a right-click opens the action menu on. */
export const HOME_BAND_ID = "home-band";

export function HomeBand({ home }: { home: HomeViewModel }) {
	const { identity, links, switcher, wallet, createActions } = home.header;
	const pct = identity.profileCompletenessPct;
	const trust = identity.clientTrustScore;
	const handle = identity.handle ? `@${identity.handle}` : null;
	const person = home.context.kind === "personal" || home.context.kind === "restricted";
	const seller = home.context.persona === "freelancer" && home.context.kind !== "restricted";
	const heading = person
		? `${greetingAt(home.generatedAt, home.viewer.timeZone)}, ${
			greetingName(identity.displayName, true)
		}`
		: identity.displayName;
	const status = identity.availabilityStatus && identity.availabilityLabel
		? { tone: identity.availabilityStatus, label: identity.availabilityLabel }
		: null;
	const statusHref = identity.availabilityHref ?? null;
	// A person's own home carries their status document: there the status is a control, live.
	const own = home.context.kind === "personal" && identity.presence !== undefined;
	const statusSource = own ? homeStatusSource(identity, home.viewer.timeZone) : null;
	const facts = [
		// An account with no display name is addressed by its handle already; the line does not repeat it.
		handle && handle !== identity.displayName ? handle : null,
		identity.standingRung ? `${identity.standingRung.label} standing` : null,
		trust
			? {
				text: `Client trust ${trust.score.toFixed(1)} of 5`,
				tabular: true,
				title: `${trust.reviewCount} ${trust.reviewCount === 1 ? "review" : "reviews"}`,
			}
			: null,
	];

	return (
		<header class="home-band" id={HOME_BAND_ID}>
			<div class="home-acts">
				<div class="home-acts__start">
					{statusSource
						? <HomeStatusControl source={statusSource} hoursHref={statusHref} />
						: status
						? (
							// With nowhere to change it, the status is only a fact: a dot and its word, never a pill.
							<span class="home-band__status">
								<StatusDot status={status.tone} />
								{status.label}
							</span>
						)
						: null}
				</div>
				<HomeHeaderActions
					switcher={switcher}
					wallet={wallet}
					acting={{
						kind: home.context.principal.type,
						name: identity.displayName,
						avatarUrl: identity.avatarUrl,
					}}
					createActions={createActions}
					settingsHref={links.settings}
					availabilityHref={statusHref}
					proposalHref={seller ? OPEN_BRIEFS_HREF : null}
					surfaceId={HOME_BAND_ID}
				/>
			</div>
			<div class="home-band__identity">
				{/* The avatar repeats the heading's link for the pointer; the keyboard reaches it once. */}
				{statusSource
					? (
						<HomeStatusAvatar
							href={links.profile}
							label={identity.displayName}
							image={identity.avatarUrl ?? undefined}
							percent={pct}
							source={statusSource}
						/>
					)
					: (
						<a class="home-band__avatar" href={links.profile} tabIndex={-1} aria-hidden="true">
							<ProfileProgressAvatar
								label={identity.displayName}
								image={identity.avatarUrl ?? undefined}
								size="md"
								percent={pct}
								presence={identity.availabilityStatus}
							/>
						</a>
					)}
				<h1 class="home-band__name">
					<a class="home-band__name-link ui-hit-line" href={links.profile}>
						{heading}
						<span class="ui-visually-hidden">
							{person ? ". Open your profile" : ". Open its profile"}
						</span>
					</a>
					<VerificationStampBadge stamp={STAMP_OF[identity.verificationBadge]} size="sm" />
				</h1>
				<div class="home-band__facts">
					<MetaLine class="home-band__meta" items={facts} />
				</div>
				{identity.reliability ? <HomeReliabilityRing reliability={identity.reliability} /> : null}
			</div>
		</header>
	);
}
