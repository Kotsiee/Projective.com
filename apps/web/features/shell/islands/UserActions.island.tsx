import type { JSX } from "preact";
import { useComputed, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { ContextType, UserContext } from "@projective/types/auth";
import { PERSONAL_MEMBER_CONTEXT } from "@projective/types/auth";
import type { AccountSetup, ShellAccount, ShellIdentity } from "@projective/types/user";
import {
	DEFAULT_AVATAR_URL,
	discoveryScoreSubjectOf,
	profileRingPercent,
	resolveAccountRole,
	shellContextKey,
	shellIdentityOf,
} from "@projective/types/user";
import { VERIFICATION_STAMP_META } from "@projective/types/org";
// The shell header CSS lives in a server component (UserShell) whose import never reaches a client
// bundle; riding it on this always-present header island injects it (same pattern as ShellSidebar).
import "@web/features/shell/styles/user-shell.css";
import { Drawer, Popover } from "@projective/ui/feedback";
import { VerificationStampBadge } from "@projective/ui/display";
import { Button } from "@projective/ui/fields";
import { ActionMenu, composeMenu, linkOpenItem, type MenuItem } from "@projective/ui/navigation";
import { cycleThemePreference, type ThemePreference, themePreference } from "@projective/ui/system";
import { type IconName, NavIcon } from "@web/features/shell/core/nav-icons.tsx";
import { createMenuOptions, profileLinks } from "@web/features/shell/core/actions-model.ts";
import { canUseTeams } from "@web/features/shell/core/restricted-surfaces.ts";
import { accountFacts } from "@web/features/shell/core/account-facts.ts";
import { copyNote, noteCopied } from "@web/features/shell/core/copy-note.ts";
import {
	type ActingEnterprise,
	roleLabel as workspaceRoleLabel,
	workspaceHref,
	type WorkspaceKind,
	type WorkspaceSummary,
} from "@projective/types/workspace";
import { WorkspaceService } from "@web/features/workspaces/core/WorkspaceService.ts";
import { useContextSwitch } from "@web/features/workspaces/core/useContextSwitch.ts";
import BasketDrawer from "@web/features/checkout/islands/BasketDrawer.island.tsx";
import NotificationDrawer from "@web/features/notifications/islands/NotificationDrawer.island.tsx";
import {
	inboxSummary,
	startInboxPolling,
} from "@web/features/notifications/core/notification-state.ts";
import { preloadNotificationDrawer } from "@web/features/notifications/core/notification-drawer-lazy.ts";
import { preloadBasketDrawer } from "@web/features/checkout/core/basket-drawer-lazy.ts";
import {
	basketCount,
	basketDrawerOpen,
	registerBasketDrawerHost,
} from "@web/features/checkout/core/basket-state.ts";
import { defaultOwnerParam, isCheckoutPath } from "@web/features/checkout/core/basket-model.ts";
import { AccountService } from "@web/features/shell/core/AccountService.ts";
import { setupStepHref, simulatedSetup, statusAt } from "@web/features/shell/core/account-setup.ts";
import { myPresence, seedPresence } from "@web/features/shell/core/presence-state.ts";
import {
	statusSentence,
	UserStatusPicker,
	UserStatusTrigger,
} from "@web/features/shell/components/UserStatusPicker.tsx";
import { simulateWorkload } from "@web/features/projects/core/workload-copy.ts";
import { accountSetupSnapshot, celebrating } from "@web/features/shell/core/milestones.ts";
import { AccountSetupNudge } from "@web/features/shell/components/AccountSetupNudge.tsx";
import { DiscoveryScoreMenuRow } from "@web/features/shell/components/DiscoveryScoreMenuRow.tsx";
import { DiscoveryScoreHost } from "@features/discovery/components/DiscoveryScoreHost.tsx";
import { DISCOVERY_SCORE_MAX, discoveryScoreSummaryOf } from "@projective/types/explore";
import { simulatedScore } from "@features/discovery/core/score-model.ts";
import { useEffectiveContext } from "@web/features/shell/core/effective-context.ts";
import { AuthService } from "@web/features/auth/core/AuthService.ts";
import { installLinkIntentPrefetch } from "@web/utils/link-prefetch.ts";
import { onAvatarChanged } from "@web/utils/avatar-sync.ts";
import { openFeedback } from "@web/features/feedback/core/feedback-bridge.ts";
import { ProfileProgressAvatar } from "@web/features/shell/components/ProfileProgressAvatar.tsx";
import { ContextSwitcherView } from "@web/features/shell/components/ContextSwitcherView.tsx";
import { ScreenShareIndicator } from "@web/features/shell/components/ScreenShareIndicator.tsx";
import { setScreenShareMode } from "@web/features/shell/core/screen-share-request.ts";
import { screenShareChordOff } from "@web/features/shell/core/screen-share-state.ts";
import { isAppleDevice, screenShareShortcutLabel } from "@web/features/shell/core/shortcuts.ts";
import { screenShareActive } from "@projective/ui/utils/screen-share";
import { ToggleSwitch } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { AllowanceMeter } from "@features/proposals/components/AllowanceMeter.tsx";
import {
	readShellSnapshot,
	shellSnapshotIsStale,
	writeShellSnapshot,
} from "@web/features/shell/core/shell-identity-snapshot.ts";
import { effectiveAllowance, ensureAllowance } from "@features/proposals/core/allowance-state.ts";

/** What in the header bar keeps the browser's own right-click menu: its links, buttons and fields. */
const HEADER_CONTROLS =
	"a[href], button, input, select, textarea, label, [role='button'], [role='link'], [role='combobox']";

// #region Popover sub-views + vocabulary
/** The states the account popover's `ui-popover__content` can render. */
type AccountView = "main" | "context" | "status";

/** How an acting context's kind is named on the "Acting as" row and in the switcher. */
const CONTEXT_KIND_LABEL: Record<ContextType, string> = {
	personal: "Personal",
	team: "Team",
	business: "Business",
	enterprise: "Enterprise",
};

/** The theme control's glyph + spoken name per preference, and the one a press moves to. */
const THEME_CONTROL: Record<ThemePreference, { icon: IconName; label: string; next: string }> = {
	light: { icon: "sun", label: "Light", next: "Dark" },
	dark: { icon: "moon", label: "Dark", next: "System" },
	system: { icon: "monitor", label: "System", next: "Light" },
};

/** How often the presence pip re-derives from the clock — a band edge is never more than a minute late. */
const PRESENCE_TICK_MS = 60_000;
// #endregion

export interface UserActionsProps {
	/**
	 * The hydrated user context — gates the Create menu (seller-only Business/Service/Product; Team
	 * hidden in an enterprise), the "Become a Freelancer" action (shown only for a client context), and
	 * seeds the profile links + the account popover's fallback identity. Chrome only; access is
	 * re-checked server-side + under RLS. Defaults to a personal member so the tray is never empty.
	 */
	context?: UserContext;
	/**
	 * The reader's shell identity as the server resolved it for this page (`resolveShellIdentity`), so
	 * the trigger's photo, ring, stamp and pip are in the first byte; `null` when the server could not
	 * include it in time — the island then paints the tab's `SessionKeys.SHELL_USER` snapshot in its
	 * first render, and only with neither does it start from the context placeholders.
	 */
	identity?: ShellIdentity | null;
	/**
	 * Whether this shell renders a PROTECTED route (a `(dashboard)` surface). Drives the smart-logout
	 * redirect: on a protected route, signing out leaves the private area for the public landing (`/`);
	 * on a public route it reloads in place so the user simply continues as a guest. Set by the layout
	 * that owns the route group (the reliable public/protected source of truth). Defaults to public.
	 */
	protectedRoute?: boolean;
	/**
	 * Current pathname — the only thing the tray needs it for is the **Basket** control's active
	 * state across the basket ⁄ checkout flow, which is now that control's alone: the global rail no
	 * longer carries a Basket entry, so this is the surface's single wayfinding cue for it.
	 *
	 * Optional, and `undefined` reads as "no active state" rather than as a path — a caller that has
	 * not threaded it must leave the control unmarked, never mark it wrongly.
	 */
	path?: string;
}

/**
 * UserActions — the unified header's trailing action tray (DESIGN_SYSTEM.md Part D.1, "Right Block"),
 * left→right: **Create** · **Notifications** · **Basket** · **Profile**. The Profile control is the
 * person's avatar inside a **profile-completion ring** with a **presence pip**, and opens the account
 * popover, a state-driven view container with two sub-views:
 *  - **main** — top to bottom: the identity block (ringed avatar · name · the acting context ·
 *    `@handle` · Standing · the derived presence line, whose tooltip is the working-hours schedule),
 *    which opens the context switcher when pressed; the **proposal allowance meter** directly beneath
 *    it, for anyone who can send proposals (a freelancer, or a team) — a compact weekly bar, a pacing
 *    bar only while tokens block a spend, and an upgrade link when low (Decisions #154, #520); the
 *    destinations (View profile · Become a Freelancer · Availability & hours · Saved · Wallet &
 *    payouts · Settings · Feedback); the **profile-setup nudge** while setup is under 100%; and a
 *    footer with a light ⁄ dark ⁄ system theme control and Log out.
 *  - **context** — {@link ContextSwitcherView}: the person themself, then their Teams and Businesses
 *    as two tabs, then Enterprises; choosing one re-stamps the session through `useContextSwitch`.
 *
 * Presence is DERIVED from the person's published working hours and the clock (the same rule a
 * visitor's "Available now ⁄ Away" badge reads), never chosen — there is no presence service, and a
 * pip the viewer sets by hand would say something the calendar contradicts. Display currency is not
 * here: it is switched from the wallet and at checkout (Decision #149).
 *
 * Identity binds **live account data** fetched once on hydration from the thin {@link AccountService}
 * (one `/api/user/me` read: the identity, and the progress · stamp · hours · Standing beside it),
 * falling back to the SSR {@link UserContext} until it resolves. **Responsive (Part D.3):** below `--bp-md` the avatar opens
 * a right-side account `Drawer` that shares the very same view-driven body.
 *
 * A right-click on the header bar's empty space (Decision #370) opens Create (the `+` rows) ·
 * Notifications · Saved · Basket · Profile (a context switcher when there is one) · Settings ·
 * Submit feedback · Refresh page; its links and buttons keep the browser's own menu.
 */
export default function UserActions(
	{
		context = PERSONAL_MEMBER_CONTEXT,
		protectedRoute = false,
		path,
		identity: serverIdentity = null,
	}: UserActionsProps,
): JSX.Element {
	const profileOpen = useSignal(false);
	const notifOpen = useSignal(false);
	// Shared, so a ticket's In basket control elsewhere on the page opens this same drawer.
	const basketOpen = basketDrawerOpen;
	// Mobile-only account side-sheet (the avatar's tap target below --bp-md, replacing the desktop
	// Popover — see Part D.3 "Mobile User").
	const accountOpen = useSignal(false);
	const createBtn = useRef<HTMLButtonElement>(null);
	const profileBtn = useRef<HTMLButtonElement>(null);
	// The desktop popover's first focus: the identity block's switcher button, so the presence link
	// (whose tooltip opens on focus) is never focused programmatically on every open.
	const actingRef = useRef<HTMLButtonElement>(null);
	useEffect(() => startInboxPolling(), []);
	// The account menu's links (Saved, Wallet, …) prefetch on intent, as the rail's do. Delegated on
	// `body` because the menu opens in a popover (desktop) or a drawer (mobile) outside this island.
	useEffect(() => installLinkIntentPrefetch(document.body, { within: ".shell-menu__item" }), []);

	// The account popover's active sub-view, and whether the setup checklist is unfolded.
	const view = useSignal<AccountView>("main");
	const checklistOpen = useSignal(false);
	/**
	 * The viewer's real teams and businesses, read through the live roster the first time the switcher
	 * is shown — `null` until then. Read lazily because most opens of the popover never visit it, and a
	 * membership list that paid for itself on every page load would be the header's slowest part.
	 */
	const memberships = useSignal<Record<WorkspaceKind, readonly WorkspaceSummary[] | null>>({
		team: null,
		business: null,
	});
	const enterprises = useSignal<readonly ActingEnterprise[] | null>(null);
	const membershipsError = useSignal<string | null>(null);
	// The acting-context switch: POST /api/context/switch → re-mint the token → hard navigation.
	const contextSwitch = useContextSwitch();

	// Reset to the main view (checklist folded) whenever both account surfaces are closed, so reopening
	// always starts on the identity screen. Reads only the open signals, so it can't loop.
	useSignalEffect(() => {
		if (!profileOpen.value && !accountOpen.value) {
			view.value = "main";
			checklistOpen.value = false;
		}
	});

	// The acting user's account projection (name/avatar/role/workspace) and their profile setup. Seeded
	// SYNCHRONOUSLY — from the server's identity for this page, else from the tab's snapshot for this
	// user in this context — so the first render already draws the photo, the ring, the stamp and the
	// pip; only with neither does it start from the context placeholders (no ring rather than a ring
	// that claims a percentage nobody measured). Chrome only; a failed load is never an access failure.
	const contextKey = shellContextKey(context);
	const seedRef = useRef<ShellIdentity | null | undefined>(undefined);
	if (seedRef.current === undefined) {
		seedRef.current = serverIdentity ?? readShellSnapshot(context.userId, contextKey);
	}
	const account = useSignal<ShellAccount | null>(seedRef.current?.account ?? null);
	const setup = useSignal<AccountSetup | null>(seedRef.current?.setup ?? null);
	const loggingOut = useSignal(false);
	// The clock the presence pip derives from; ticks once a minute so a band edge flips the pip.
	const now = useSignal(Date.now());

	/** Store what the header now draws as the tab's snapshot, for the next page's first render. */
	const persistSnapshot = (readAt: number) => {
		const acct = account.peek();
		if (!acct) return;
		const next = shellIdentityOf({
			account: acct,
			setup: setup.peek(),
			contextType: context.contextType,
			contextId: context.contextId,
			isFreelancer: context.isFreelancer,
			readAt,
		});
		if (next) writeShellSnapshot(next);
	};

	/** Re-read the chrome in one request behind the paint, then refresh the snapshot. */
	const revalidate = () =>
		AccountService.chrome().then((chrome) => {
			if (chrome?.user) account.value = chrome.user;
			if (chrome?.setup) setup.value = chrome.setup;
			persistSnapshot(Date.now());
		});

	useEffect(() => {
		const seed = seedRef.current;
		// A fresh seed is painted and kept; a missing or stale one is re-read without blanking anything.
		if (seed && !shellSnapshotIsStale(seed)) {
			if (serverIdentity) writeShellSnapshot(serverIdentity);
		} else {
			void revalidate();
		}
		const tick = setInterval(() => (now.value = Date.now()), PRESENCE_TICK_MS);
		return () => clearInterval(tick);
	}, []);

	// The person's status (Decision #701): the setup read seeds the page's one store, and a change made
	// anywhere on the page (this menu, /home, Settings) is folded back into the setup and the tab's
	// snapshot, so the next page's first paint draws the new dot.
	useSignalEffect(() => {
		seedPresence(setup.value?.presence);
	});
	useSignalEffect(() => {
		const doc = myPresence.value;
		const current = setup.peek();
		if (!doc || !current || current.presence === doc) return;
		setup.value = { ...current, presence: doc };
		persistSnapshot(Date.now());
	});

	// A profile photo changed on THIS page (the owner's editor broadcasts it): show the new face now,
	// then re-read both halves — the setup so the photo step lands as the database scores it, the
	// account so the server's remembered identity (write-through) paints the new face on the next page.
	useEffect(() =>
		onAvatarChanged(({ userId, url }) => {
			const current = account.peek();
			if (current && current.userId === userId) {
				account.value = { ...current, avatar: url };
				void revalidate();
			}
		}), []);

	// Live effective context (SSR base → DEV Context Switcher override). Every capability-gated surface
	// below — the Create menu, the Acting-as row, the Become-a-Freelancer action, the switcher's active
	// row, and the simulated profile setup — reads this, so flipping the simulated persona re-gates the
	// popover with no reload. Inert in production (the seam degrades to the base context).
	const effective = useEffectiveContext(context);
	const effCtx = effective.value.context;
	const devOverride = effective.value.overridden;
	const devSetup = effective.value.profileSetup;
	const devStamp = effective.value.verificationStamp;
	const devScore = effective.value.discoveryScore;
	const devWorkload = effective.value.workload;

	const createOptions = createMenuOptions(effCtx);
	const links = profileLinks(effCtx);
	// The real inbox's unseen count, published by the drawer's `/summary` poller. Drives the dot and the
	// accessible name only — DESIGN_SYSTEM §D.1: a dot, never a count.
	const hasUnseen = (inboxSummary.value?.unseen ?? 0) > 0;

	// The REAL basket line count, read by the drawer through the thin `BasketService` and published on
	// the shared store. Drives the Basket control's state dot and its accessible name only — the figure
	// itself never renders (see the control below).
	const basketLines = basketCount.value;
	// Whose basket the drawer opens. Follows the effective context, so a simulated persona flip
	// re-scopes the drawer with the rest of the header rather than leaving it on the real session's.
	const basketOwner = defaultOwnerParam(effCtx);
	// Whether the reader is INSIDE the basket flow, which is what makes this control the current
	// destination. Answered by `isCheckoutPath` — the same guard every checkout slot resolver opens
	// with — so the control and the lane, header and footer bands the flow mounts cannot disagree
	// about where the flow begins and ends.
	const onBasketFlow = path !== undefined && isCheckoutPath(path);

	// #region Resolved account display
	// The live projection when present, else the context-derived fallback. A dev persona override wins
	// over the fetched account for the role display, so the Context Switcher visibly re-personas the
	// popover (the live fetch reflects the real, unswitched session and would otherwise mask it).
	const acct = account.value;
	const fallbackBadge = resolveAccountRole(effCtx);
	const displayName = acct?.name ?? links.displayName;
	// Always a picture: the person's photo, else the platform's default one — painted as an eager
	// `<img>` from the first byte rather than as initials that a stand-in later covers.
	const avatarUrl = acct?.avatar || DEFAULT_AVATAR_URL;
	const roleKey = devOverride ? fallbackBadge.role : (acct?.role ?? fallbackBadge.role);
	// A client context gets the "Become a Freelancer" action.
	const isClient = roleKey === "client";
	// A restricted (13–17) account sees no money, selling or workspace surface (Decision #192).
	const restricted = effCtx.restricted;
	useEffect(() => (restricted ? undefined : registerBasketDrawerHost()), [restricted]);

	// The PERSON's handle. In an entity context `UserContext.handle` is the entity's slug, so only the
	// setup read (or a personal context) can name the person.
	const personalHandle = setup.value?.handle ??
		(effCtx.contextType === "personal" ? (acct?.handle ?? effCtx.handle) : null);

	// The setup the ring and nudge run on: the real read, or — under a Dev Context Switcher position —
	// the answer the SQL rule would give there. A persona override also decides seller vs buyer.
	const realSetup = setup.value;
	const sellerNow = devOverride ? effCtx.isFreelancer : (realSetup?.seller ?? effCtx.isFreelancer);
	const activeSetup = simulatedSetup(realSetup, devSetup, devStamp, {
		handle: personalHandle ?? "you",
		seller: sellerNow,
		standing: realSetup?.standing ?? null,
	});
	// A seller's one setup-and-discovery figure is the acting principal's Discovery Score (Decision
	// #675): the real read, or the dev axis's position for the acting kind of seller.
	const scoreSubject = discoveryScoreSubjectOf(effCtx.contextType, sellerNow);
	const simulatedDiscovery = scoreSubject
		? simulatedScore(devScore, scoreSubject, effCtx.handle ?? personalHandle ?? "you")
		: null;
	const discovery = simulatedDiscovery
		? discoveryScoreSummaryOf(simulatedDiscovery)
		: scoreSubject
		? realSetup?.discovery ?? null
		: null;
	// The ring: a seller's runs to Phase 1's 40 points and is complete from then on; a buyer's is
	// the profile-setup percentage (Decision #155) — the one rule the server snapshot also uses.
	const percent = profileRingPercent(discovery, activeSetup?.progress.score ?? null);
	const stamp = activeSetup?.verificationStamp ?? "none";
	// The held load the pip reads Busy from (Decision #680 ruling (B)): the setup read's, or the
	// `workload` axis's position over it — a seller's only, as the read itself is.
	const realLoad = realSetup?.workload ?? null;
	const load = sellerNow
		? simulateWorkload(
			devWorkload,
			realLoad ? { ...realLoad, ticketCount: 0, stages: [] } : null,
		)
		: null;
	// The status (Decision #701): hand-set until it lapses, else the calendar, else the hours. A status
	// its owner hides draws no dot at all, here too; the menu's status row still shows it to them.
	const presenceDoc = myPresence.value ?? activeSetup?.presence ?? null;
	const presence = activeSetup ? statusAt(activeSetup.hours, presenceDoc, now.value, load) : null;
	const statusShown = presenceDoc?.showAvailabilityStatus ?? true;
	const dot = presence && statusShown ? presence.tone : null;
	const dotLabel = presence && statusShown ? statusSentence(presence) : undefined;
	const setupHandle = activeSetup?.handle ?? personalHandle;
	const standing = sellerNow ? activeSetup?.standing ?? null : null;
	const celebratingNow = celebrating.value !== null;

	// Publish what the ring draws, so the milestone celebration compares the same state — keyed on
	// what a milestone is made of, not on every render.
	const snapshotKey = activeSetup ? `${activeSetup.handle}|${stamp}|${percent}` : "";
	useEffect(() => {
		accountSetupSnapshot.value = activeSetup;
	}, [snapshotKey]);

	// The proposal allowance is a SELLER's meter: a freelancer's own, or the acting team's pool. A buyer
	// sends no proposals, so their popover neither reads nor shows one (reading also opens a metering
	// week, which a buyer has no use for).
	const sendsProposals = sellerNow || effCtx.contextType === "team";
	useEffect(() => {
		if (sendsProposals) ensureAllowance();
	}, [sendsProposals]);
	const allowance = sendsProposals ? effectiveAllowance.value : null;

	// "Acting as" — the persona in a personal context, the entity's display name otherwise. Under a
	// simulated entity persona the real session has no such entity, so only its kind is named.
	const workspace = acct?.workspace ?? null;
	const actingName = effCtx.contextType === "personal"
		? `Personal · ${roleKey === "freelancer" ? "Freelancer" : "Client"}`
		: workspace && workspace.kind === effCtx.contextType
		? `${CONTEXT_KIND_LABEL[effCtx.contextType]} · ${workspace.name}`
		: CONTEXT_KIND_LABEL[effCtx.contextType];

	// The trigger's spoken name carries what its ring and pip draw, so neither is sight-only.
	const triggerLabel = [
		"Your account",
		discovery
			? `Discovery Score ${discovery.score} of ${DISCOVERY_SCORE_MAX}`
			: percent !== null && percent < 100
			? `profile ${percent}% set up`
			: null,
		stamp !== "none" ? VERIFICATION_STAMP_META[stamp].label.toLowerCase() : null,
		presence ? `status ${statusSentence(presence).toLowerCase()}` : null,
	].filter(Boolean).join(", ");

	const theme = THEME_CONTROL[themePreference.value];

	// Screen sharing mode's row (Decision #297): the switch reads the store and asks the bridge to
	// change it, so cookie, sweep and announcement run once wherever the change starts. The chord hint
	// is read once hydrated (the server cannot tell an Apple device) and drops when the chord is off.
	const shareOn = useComputed(() => screenShareActive.value);
	const shareChord = useSignal<string | null>(null);
	useEffect(() => {
		if (screenShareChordOff()) return;
		const nav = globalThis.navigator;
		const apple = isAppleDevice(nav.platform || nav.userAgent);
		shareChord.value = screenShareShortcutLabel(apple);
	}, []);

	// #region Header right-click menu (Decision #370)
	// Who the viewer may act as besides who they are acting as now. The token says whether they hold a
	// team or business seat; the lists themselves are read only when the menu opens.
	const facts = accountFacts(effCtx);
	const switchTeams = canUseTeams(effCtx) && (facts.belongsToTeam || effCtx.contextType === "team");
	const switchBusinesses = !restricted &&
		(facts.belongsToBusiness || effCtx.contextType === "business");
	const enterpriseList = enterprises.value ?? [];
	const hasContexts = effCtx.contextType !== "personal" || switchTeams || switchBusinesses ||
		enterpriseList.length > 0;

	const loadSwitchLists = () => {
		if (!hasContexts) return;
		membershipsError.value = null;
		if (switchTeams) void loadMemberships("team");
		if (switchBusinesses) void loadMemberships("business");
		void loadEnterprises();
	};

	/** The Profile row's submenu: every context the viewer may switch to, the current one inert. */
	const switchRows = (): MenuItem[] => {
		const busy = contextSwitch.switching.value;
		const row = (
			key: string,
			label: string,
			image: string | null,
			hint: string,
			current: boolean,
			run: () => void,
		): MenuItem => ({
			key,
			label,
			image,
			hint: current ? `${hint} · Acting now` : hint,
			disabled: current || busy,
			disabledReason: current ? "You're acting as this now." : busy ? "Switching…" : undefined,
			command: run,
		});
		const acting = (kind: ContextType, id: string) =>
			effCtx.contextType === kind && effCtx.contextId === id;
		const kindRows = (kind: WorkspaceKind): MenuItem[] => {
			const list = memberships.value[kind];
			const noun = kind === "team" ? "teams" : "businesses";
			if (list === null) {
				return [{
					key: `${kind}-loading`,
					label: membershipsError.value ?? `Loading your ${noun}…`,
					disabled: true,
				}];
			}
			return list.map((m) =>
				row(
					m.id,
					m.name,
					m.avatar || null,
					`${kind === "team" ? "Team" : "Business"} · ${workspaceRoleLabel(m.role)}`,
					acting(kind, m.id),
					() => switchTo(kind, m.id, m.handle),
				)
			);
		};
		return composeMenu(
			effCtx.contextType === "personal" ? [] : [
				row(
					"personal",
					displayName,
					avatarUrl ?? null,
					"Personal",
					false,
					() => void contextSwitch.exitToPersonal(),
				),
			],
			switchTeams ? kindRows("team") : [],
			switchBusinesses ? kindRows("business") : [],
			enterpriseList.map((o) =>
				row(
					o.id,
					o.name,
					null,
					`Enterprise · ${o.owner ? "Owner" : "Member"}`,
					acting("enterprise", o.id),
					() => switchTo("enterprise", o.id, o.handle),
				)
			),
		);
	};

	// Grouped by how often they are reached for: make something; what needs looking at (alerts, saved
	// things, the basket); who you are and how it is set up; then the page itself. Links run on a click
	// and open a new tab on a middle-click; Create's and Settings' and Saved's own Open · new tab ·
	// new window · Copy link rows unfold only on a right-click, so moving down the menu never opens
	// flyouts. Profile opens the person's own profile and, when there is anyone else to be, unfolds
	// the context switcher on hover.
	const headerMenu: MenuItem[] = composeMenu(
		[{
			key: "create",
			label: "Create",
			icon: "plus",
			items: createOptions.map((opt) =>
				linkOpenItem({
					key: opt.key,
					href: opt.href,
					label: opt.label,
					icon: "plus",
					submenuOn: "contextmenu",
					onCopied: noteCopied,
				})
			),
		}],
		[
			{
				key: "notifications",
				label: "Notifications",
				icon: "bell",
				command: () => (notifOpen.value = true),
			},
			linkOpenItem({
				key: "saved",
				href: "/saved",
				label: "Saved",
				icon: "bookmark",
				submenuOn: "contextmenu",
				onCopied: noteCopied,
			}),
			...(restricted ? [] : [{
				key: "basket",
				label: "Basket",
				icon: "basket",
				command: () => (basketOpen.value = true),
			}]),
		],
		[
			{
				key: "profile",
				label: "Profile",
				icon: "user",
				url: personalHandle ? `/${personalHandle}` : links.viewProfile,
				items: hasContexts ? switchRows() : undefined,
			},
			linkOpenItem({
				key: "settings",
				href: links.settings,
				label: "Settings",
				icon: "settings",
				submenuOn: "contextmenu",
				onCopied: noteCopied,
			}),
		],
		[
			{ key: "feedback", label: "Submit feedback", icon: "message", command: () => openFeedback() },
			{
				key: "refresh",
				label: "Refresh page",
				icon: "refresh",
				command: () => globalThis.location.reload(),
			},
		],
	);
	// #endregion

	/**
	 * Smart logout — revoke + clear the session, then route-aware redirect: leave a protected route for
	 * the public landing; reload a public route in place so the user continues as a guest. The fetch
	 * resolves even on a network error (the cookies are cleared server-side), so the redirect always runs.
	 */
	async function handleLogout(): Promise<void> {
		if (loggingOut.value) return;
		loggingOut.value = true;
		await AuthService.logout();
		if (protectedRoute) {
			globalThis.location.href = "/";
		} else {
			globalThis.location.reload();
		}
	}

	/**
	 * Move between sub-views and land focus on the new view's entry control — the old one unmounts with
	 * the view, and a keyboard user must not be dropped onto `<body>`. Resolved inside the surface the
	 * press came from, because the popover and the mobile sheet render the same body twice.
	 */
	function goTo(next: AccountView, event: JSX.TargetedMouseEvent<HTMLElement>): void {
		const surface = event.currentTarget.closest(".shell-account");
		view.value = next;
		const selector = next !== "main"
			? ".shell-subview__back"
			: view.peek() === "status"
			? ".shell-status-trigger"
			: ".shell-account__identity-hit";
		setTimeout(() => surface?.querySelector<HTMLElement>(selector)?.focus(), 0);
	}

	/** Read the viewer's memberships of one kind, once, through the live roster route. */
	async function loadMemberships(kind: WorkspaceKind): Promise<void> {
		if (memberships.peek()[kind] !== null) return;
		const res = await WorkspaceService.roster(kind);
		if (!res.ok || !res.data) {
			membershipsError.value = res.message ??
				`Couldn't load your ${kind === "team" ? "teams" : "businesses"} just now.`;
			return;
		}
		// Archived entities are restorable from the roster, but nobody acts as one.
		const live = res.data.items.filter((item) => item.status !== "archived");
		memberships.value = { ...memberships.peek(), [kind]: live };
	}

	/** Read the enterprises the viewer may act as, once. */
	async function loadEnterprises(): Promise<void> {
		if (enterprises.peek() !== null) return;
		const res = await WorkspaceService.actingEnterprises();
		enterprises.value = res.ok && res.data ? res.data.enterprises : [];
	}

	// Load every list the first time the switcher shows.
	useSignalEffect(() => {
		if (view.value !== "context") return;
		membershipsError.value = null;
		void loadMemberships("team");
		void loadMemberships("business");
		void loadEnterprises();
	});

	/**
	 * Switch the acting context through the shared hook: the session is re-stamped server-side, the
	 * token re-minted, then a hard navigation lands on the entity's console (an enterprise, which has
	 * no console of its own, lands on its profile). The popover stays open while that runs so the busy
	 * state is visible rather than a menu that simply vanished.
	 */
	function switchTo(kind: Exclude<ContextType, "personal">, id: string, handle: string): void {
		void contextSwitch.switchTo(kind, id, {
			destination: kind === "enterprise" ? `/${handle}` : workspaceHref(kind, handle),
			handle,
		});
	}

	// #region Sub-view renderers
	/**
	 * The identity block — ringed avatar, name, `@handle` · Standing and the acting context beneath.
	 * The whole block opens the context switcher (one stretched button under it); the crest sits above
	 * that button and keeps its own behaviour. The status is its own row under the block (Decision #701).
	 */
	const identity = (focusRef?: { current: HTMLButtonElement | null }): JSX.Element => {
		const meta = [
			setupHandle ? `@${setupHandle}` : null,
			standing ? `${standing.label} standing` : null,
		].filter(Boolean).join(" · ");
		return (
			<div class="shell-account__identity">
				<button
					ref={focusRef}
					type="button"
					class="shell-account__identity-hit"
					aria-label={`${displayName}, acting as ${actingName}. Switch context`}
					onClick={(e) => goTo("context", e)}
				/>
				<ProfileProgressAvatar
					label={displayName}
					image={avatarUrl}
					size="md"
					percent={percent}
					presence={dot}
					celebrate={celebratingNow}
				/>
				<div class="shell-account__ident">
					<span class="shell-account__nameline">
						<span class="shell-account__name">{displayName}</span>
						<VerificationStampBadge
							stamp={stamp}
							size="xs"
							placement="bottom"
							celebrate={celebratingNow}
							class="shell-account__crest"
						/>
					</span>
					<span class="shell-account__acting-name">{actingName}</span>
					{meta ? <span class="shell-account__meta">{meta}</span> : null}
				</div>
				<NavIcon name="chevron" class="shell-account__identity-chevron" />
			</div>
		);
	};

	/** The identity view — the default popover body. */
	const mainView = (
		onNavigate: () => void,
		focusRef?: { current: HTMLButtonElement | null },
	): JSX.Element => (
		<>
			{identity(focusRef)}

			{allowance ? <AllowanceMeter snapshot={allowance} onNavigate={onNavigate} /> : null}

			{
				/* The status, changed in one press from any page (Decision #701): the row opens the Status view. */
			}
			{activeSetup
				? (
					<UserStatusTrigger
						reading={presence}
						shown={statusShown}
						class="shell-account__status"
						onClick={(e) => goTo("status", e)}
					/>
				)
				: null}

			<div class="ui-menu-separator" role="separator" />

			<a class="ui-menu-item shell-menu__item" href={links.viewProfile} onClick={onNavigate}>
				<span class="ui-menu-item__icon shell-menu__icon">
					<NavIcon name="user" />
				</span>
				<span class="shell-menu__label">View profile</span>
			</a>
			{isClient && !restricted
				? (
					<a
						class="ui-menu-item shell-menu__item shell-menu__item--accent"
						href="/become-partner"
						onClick={onNavigate}
					>
						<span class="ui-menu-item__icon shell-menu__icon">
							<NavIcon name="services" />
						</span>
						<span class="shell-menu__label">Become a Freelancer</span>
					</a>
				)
				: null}
			{setupHandle && !restricted
				? (
					<a
						class="ui-menu-item shell-menu__item"
						href={setupStepHref("working_hours", setupHandle)}
						onClick={onNavigate}
					>
						<span class="ui-menu-item__icon shell-menu__icon">
							<NavIcon name="clock" />
						</span>
						<span class="shell-menu__label">Availability &amp; hours</span>
					</a>
				)
				: null}
			<a class="ui-menu-item shell-menu__item" href="/saved" onClick={onNavigate}>
				<span class="ui-menu-item__icon shell-menu__icon">
					<NavIcon name="saved" />
				</span>
				<span class="shell-menu__label">Saved</span>
			</a>
			{restricted ? null : (
				<a class="ui-menu-item shell-menu__item" href="/wallet" onClick={onNavigate}>
					<span class="ui-menu-item__icon shell-menu__icon">
						<NavIcon name="wallet" />
					</span>
					<span class="shell-menu__label">Wallet &amp; payouts</span>
				</a>
			)}
			<a class="ui-menu-item shell-menu__item" href={links.settings} onClick={onNavigate}>
				<span class="ui-menu-item__icon shell-menu__icon">
					<NavIcon name="settings" />
				</span>
				<span class="shell-menu__label">Settings</span>
			</a>
			{/* The feedback board opens over the page in its drawer; a modified click opens /feedback. */}
			<a
				class="ui-menu-item shell-menu__item"
				href="/feedback"
				onClick={(event) => {
					if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
					event.preventDefault();
					onNavigate();
					openFeedback();
				}}
			>
				<span class="ui-menu-item__icon shell-menu__icon">
					<NavIcon name="feedback" />
				</span>
				<span class="shell-menu__label">Feedback &amp; roadmap</span>
			</a>

			{discovery
				? (
					<>
						<div class="ui-menu-separator" role="separator" />
						<DiscoveryScoreMenuRow summary={discovery} onNavigate={onNavigate} />
					</>
				)
				: activeSetup && setupHandle
				? (
					<>
						<div class="ui-menu-separator" role="separator" />
						<AccountSetupNudge
							setup={activeSetup}
							handle={setupHandle}
							open={checklistOpen.value}
							onToggle={() => (checklistOpen.value = !checklistOpen.value)}
							onNavigate={onNavigate}
							celebrate={celebratingNow}
						/>
					</>
				)
				: null}

			<div class="ui-menu-separator" role="separator" />

			{
				/* Screen sharing mode (Decision #297): a switch, not a menuitemcheckbox, because this panel
				   is a labelled dialog rather than a menu. Its text is its label, so a press anywhere on the
				   words flips it; the chord is its description. */
			}
			<div class="shell-account__share">
				<span class="ui-menu-item__icon shell-menu__icon" aria-hidden="true">
					<Icon name={shareOn.value ? "eye-off" : "eye"} />
				</span>
				<label
					class="shell-account__share-text"
					for={focusRef ? "acct-share" : "acct-share-sheet"}
				>
					<span class="shell-menu__label">Screen sharing mode</span>
					{shareChord.value
						? (
							<span
								class="shell-account__share-chord"
								id={focusRef ? "acct-share-keys" : "acct-share-keys-sheet"}
							>
								{shareChord.value}
							</span>
						)
						: null}
				</label>
				<ToggleSwitch
					id={focusRef ? "acct-share" : "acct-share-sheet"}
					size="sm"
					value={shareOn}
					onValueChange={(on) => setScreenShareMode(on)}
					aria-label="Screen sharing mode"
					aria-describedby={shareChord.value
						? (focusRef ? "acct-share-keys" : "acct-share-keys-sheet")
						: undefined}
				/>
			</div>

			{/* Footer rig — the theme preference (light → dark → system) and Log out. */}
			<div class="shell-account__foot">
				<Button
					variant="text"
					severity="secondary"
					size="sm"
					iconOnly
					class="shell-account__theme"
					icon={<NavIcon name={theme.icon} />}
					aria-label={`Theme: ${theme.label}. Switch to ${theme.next}`}
					title={`Theme: ${theme.label}`}
					onClick={() => cycleThemePreference()}
				/>
				<Button
					variant="text"
					severity="danger"
					size="sm"
					class="shell-account__logout"
					icon={<NavIcon name="logout" />}
					label={loggingOut.value ? "Signing out…" : "Log out"}
					disabled={loggingOut.value}
					onClick={() => {
						onNavigate();
						void handleLogout();
					}}
				/>
			</div>
		</>
	);

	/** The view-driven account body — shared by the desktop Popover and the mobile side-sheet Drawer. */
	const accountBody = (
		onNavigate: () => void,
		focusRef?: { current: HTMLButtonElement | null },
	): JSX.Element =>
		view.value === "status"
			? (
				<div class="shell-subview">
					<div class="shell-subview__head">
						<button
							type="button"
							class="shell-subview__back"
							aria-label="Back"
							onClick={(e) => goTo("main", e)}
						>
							<NavIcon name="arrowLeft" />
						</button>
						<span class="shell-subview__title">Status</span>
					</div>
					<UserStatusPicker
						hours={activeSetup?.hours ?? null}
						load={load}
						now={now.value}
						idPrefix={focusRef ? "acct-status" : "acct-status-sheet"}
					/>
					{setupHandle && !restricted
						? (
							<a
								class="ui-menu-item shell-menu__item"
								href={setupStepHref("working_hours", setupHandle)}
								onClick={onNavigate}
							>
								<span class="ui-menu-item__icon shell-menu__icon">
									<NavIcon name="clock" />
								</span>
								<span class="shell-menu__label">Working hours</span>
							</a>
						)
						: null}
				</div>
			)
			: view.value === "context"
			? (
				<ContextSwitcherView
					effCtx={effCtx}
					displayName={displayName}
					avatarUrl={avatarUrl}
					memberships={memberships.value}
					membershipsError={membershipsError.value}
					enterprises={enterprises.value}
					switching={contextSwitch.switching.value}
					switchError={contextSwitch.error.value}
					onBack={(e) => goTo("main", e)}
					onPersonal={() => void contextSwitch.exitToPersonal()}
					onSwitch={switchTo}
					onNavigate={onNavigate}
				/>
			)
			: mainView(onNavigate, focusRef);
	// #endregion

	return (
		<div class="shell-util">
			{/* Screen sharing mode's reminder (Decision #297): drawn only while it is on; a press turns it off. */}
			<ScreenShareIndicator class="shell-util__btn shell-util__btn--share" />

			{/* Create — context-aware quick-create menu (desktop; Create is a bottom-nav primary on mobile) */}
			<ActionMenu
				model={createOptions.map((opt) => ({
					key: opt.key,
					label: opt.label,
					url: opt.href,
					glyph: <NavIcon name={opt.icon} />,
					// The link-intent prefetch reads this class (installLinkIntentPrefetch above).
					class: "shell-menu__item",
				}))}
				aria-label="Create"
				placement="bottom-end"
				trigger={(api) => (
					<button
						ref={(el) => {
							(api.ref as { current: HTMLElement | null }).current = el;
							createBtn.current = el;
						}}
						type="button"
						class="shell-util__btn shell-util__slot--desktop"
						aria-label="Create"
						aria-haspopup="menu"
						aria-expanded={api.expanded}
						aria-controls={api.panelId}
						onClick={api.toggle}
					>
						<NavIcon name="create" />
					</button>
				)}
			/>

			{/* Messages — mobile-only header action (a top-level destination in the mobile shell) */}
			<a
				class="shell-util__btn shell-util__slot--mobile"
				href="/messages"
				aria-label="Messages — new updates"
			>
				<NavIcon name="messages" />
				<span class="shell-util__dot" aria-hidden="true" />
			</a>

			{/* Notifications — right-side blurring drawer (both breakpoints) */}
			<button
				type="button"
				class="shell-util__btn"
				aria-label={hasUnseen ? "Notifications — new updates" : "Notifications"}
				aria-haspopup="dialog"
				onPointerEnter={preloadNotificationDrawer}
				onFocus={preloadNotificationDrawer}
				onClick={() => (notifOpen.value = true)}
			>
				<NavIcon name="notifications" />
				{hasUnseen ? <span class="shell-util__dot" aria-hidden="true" /> : null}
			</button>

			{
				/*
			  Basket — right-side blurring drawer (desktop; not a mobile header action).

			  **A pulsing dot, never a count.** DESIGN_SYSTEM Part D.1 is explicit for this exact control
			  ("Notifications and Basket … unseen state shows as a pulsing dot, never a count"), and the
			  same section's Update-indicators rule folds the state a sighted reader loses into the
			  `aria-label`. So the tally is announced and never printed — which is also the honest choice
			  for a figure this control cannot keep live between reads.
			*/
			}
			{restricted ? null : (
				<button
					type="button"
					class={`shell-util__btn shell-util__slot--desktop${
						onBasketFlow ? " shell-util__btn--active" : ""
					}`}
					aria-label={basketLines > 0
						? `Basket — ${basketLines} ${basketLines === 1 ? "item" : "items"}`
						: "Basket"}
					aria-current={onBasketFlow ? "page" : undefined}
					aria-haspopup="dialog"
					onPointerEnter={preloadBasketDrawer}
					onFocus={preloadBasketDrawer}
					onClick={() => (basketOpen.value = true)}
				>
					<NavIcon name="basket" />
					{basketLines > 0 ? <span class="shell-util__dot" aria-hidden="true" /> : null}
				</button>
			)}

			{/* Profile (desktop) — the ringed avatar opening the account Popover */}
			<button
				ref={profileBtn}
				type="button"
				class="shell-util__profile shell-util__slot--desktop"
				aria-label={triggerLabel}
			>
				<ProfileProgressAvatar
					label={displayName}
					image={avatarUrl}
					size="sm"
					percent={percent}
					presence={dot}
					presenceLabel={dotLabel}
					celebrate={celebratingNow}
				/>
			</button>
			<Popover
				open={profileOpen}
				targetRef={profileBtn}
				placement="bottom-end"
				label="Account"
				initialFocusRef={actingRef}
				class="shell-pop shell-pop--account"
			>
				<div class="shell-account">
					{accountBody(() => (profileOpen.value = false), actingRef)}
				</div>
			</Popover>

			{/* Profile (mobile) — the avatar toggles the account side-sheet instead of the Popover */}
			<button
				type="button"
				class="shell-util__profile shell-util__slot--mobile"
				aria-label={triggerLabel}
				aria-haspopup="dialog"
				onClick={() => (accountOpen.value = true)}
			>
				<ProfileProgressAvatar
					label={displayName}
					image={avatarUrl}
					size="sm"
					percent={percent}
					presence={dot}
					celebrate={celebratingNow}
				/>
			</button>
			<Drawer
				visible={accountOpen}
				position="right"
				header="Account"
				class="shell-drawer shell-drawer--account"
			>
				<div class="shell-account shell-account--sheet">
					{accountBody(() => (accountOpen.value = false))}
				</div>
			</Drawer>

			{/* The real inbox (DESIGN_SYSTEM §D.9); a light host whose feed UI loads on intent or open. */}
			<NotificationDrawer open={notifOpen} />

			{
				/*
			  The real basket, through the thin `BasketService`. It replaces the `nav-fixtures` list that
			  used to sit inline here and drew three hard-coded rows with hard-coded prices that belonged
			  to nothing anyone could pay for. Mounted unconditionally (not behind `basketOpen`) because
			  it is what reads the count the control above indicates, and because its stylesheet reaches
			  the page only through this island's client bundle. Its panel loads on intent or open.
			*/
			}
			<BasketDrawer open={basketOpen} owner={basketOwner} />

			{/* Right-click on the header bar's empty space; its links, buttons and search keep the browser's menu. */}
			<ActionMenu
				aria-label="Header menu"
				surface={() => createBtn.current?.closest("header") ?? null}
				surfaceExclude={HEADER_CONTROLS}
				model={headerMenu}
				onOpenChange={(open) => open && loadSwitchLists()}
			/>
			<span class="ui-visually-hidden" role="status" aria-live="polite">
				{copyNote.value || (contextSwitch.error.value ?? "")}
			</span>

			{
				/* A seller's Discovery Score modal, celebration toast and sparks (Decision #687): the popover's
			   score row opens it in place, and the score's strips open the same one. */
			}
			{scoreSubject
				? (
					<DiscoveryScoreHost
						subject={scoreSubject === "team" && effCtx.contextId
							? { type: "team", teamId: effCtx.contextId }
							: { type: "freelancer" }}
						simulated={simulatedDiscovery}
						fallbackFocusRef={profileBtn}
						restricted={restricted}
					/>
				)
				: null}
		</div>
	);
}
