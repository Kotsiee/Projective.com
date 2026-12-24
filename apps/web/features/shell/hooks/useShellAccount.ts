import { useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { ContextType, UserContext } from "@projective/types/auth";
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
import { DISCOVERY_SCORE_MAX, discoveryScoreSummaryOf } from "@projective/types/explore";
import { profileLinks } from "@web/features/shell/core/actions-model.ts";
import { AccountService } from "@web/features/shell/core/AccountService.ts";
import { simulatedSetup, statusSentence } from "@web/features/shell/core/account-setup.ts";
import { useEffectiveContext } from "@web/features/shell/core/effective-context.ts";
import { accountSetupSnapshot, celebrating } from "@web/features/shell/core/milestones.ts";
import { presenceBadge } from "@web/features/shell/core/nav-badges.ts";
import { myPresence, seedPresence } from "@web/features/shell/core/presence-state.ts";
import {
	readShellSnapshot,
	shellSnapshotIsStale,
	writeShellSnapshot,
} from "@web/features/shell/core/shell-identity-snapshot.ts";
import { simulatedScore } from "@features/discovery/core/score-model.ts";
import { effectiveAllowance, ensureAllowance } from "@features/proposals/core/allowance-state.ts";
import { onAvatarChanged } from "@web/utils/avatar-sync.ts";

// #region Vocabulary
/** How an acting context's kind is named on the identity block and in the switcher. */
const CONTEXT_KIND_LABEL: Record<ContextType, string> = {
	personal: "Personal",
	team: "Team",
	business: "Business",
	enterprise: "Enterprise",
};

/** How often the presence pip re-derives from the clock: a band edge is never more than a minute late. */
const PRESENCE_TICK_MS = 60_000;
// #endregion

/**
 * useShellAccount — who the header draws: the person, who they are acting as, and their profile setup,
 * read once and shared by the avatar trigger, the {@link AccountPanel} and the header's right-click
 * menu.
 *
 * Identity binds **live account data** from the thin {@link AccountService} (one `/api/user/me` read:
 * the identity, and the progress · stamp · hours · Standing beside it), falling back to the SSR
 * {@link UserContext} until it resolves. It is seeded SYNCHRONOUSLY, from the server's identity for
 * this page, else from the tab's snapshot for this user in this context, so the first render already
 * draws the photo, the ring, the stamp and the pip. Only with neither does it start from the context
 * placeholders (no ring rather than a ring that claims a percentage nobody measured). Chrome only; a
 * failed load is never an access failure.
 *
 * Presence is DERIVED: hand-set until it lapses, else the calendar, else the published hours
 * (Decision #701).
 */
export function useShellAccount(context: UserContext, serverIdentity: ShellIdentity | null) {
	// #region Identity store
	const contextKey = shellContextKey(context);
	const seedRef = useRef<ShellIdentity | null | undefined>(undefined);
	if (seedRef.current === undefined) {
		seedRef.current = serverIdentity ?? readShellSnapshot(context.userId, contextKey);
	}
	const account = useSignal<ShellAccount | null>(seedRef.current?.account ?? null);
	const setup = useSignal<AccountSetup | null>(seedRef.current?.setup ?? null);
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

	// The setup read seeds the page's one status store, and a change made anywhere on the page (the
	// account panel, /home, Settings) is folded back into the setup and the tab's snapshot, so the next
	// page's first paint draws the new dot.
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
	// #endregion

	// #region Resolved identity
	// Live effective context (SSR base → DEV Context Switcher override), so flipping the simulated
	// persona re-gates every surface below with no reload. Inert in production.
	const effective = useEffectiveContext(context).value;
	const effCtx = effective.context;
	const links = profileLinks(effCtx);

	// The live projection when present, else the context-derived fallback. A dev persona override wins
	// over the fetched account for the role display: the live fetch reflects the real, unswitched
	// session and would otherwise mask it.
	const acct = account.value;
	const fallbackBadge = resolveAccountRole(effCtx);
	const displayName = acct?.name ?? links.displayName;
	// Always a picture: the person's photo, else the platform's default one — painted as an eager
	// `<img>` from the first byte rather than as initials that a stand-in later covers.
	const avatarUrl = acct?.avatar || DEFAULT_AVATAR_URL;
	const roleKey = effective.overridden ? fallbackBadge.role : (acct?.role ?? fallbackBadge.role);
	// A restricted (13–17) account sees no money, selling or workspace surface (Decision #192).
	const restricted = effCtx.restricted;

	// The PERSON's handle. In an entity context `UserContext.handle` is the entity's slug, so only the
	// setup read (or a personal context) can name the person.
	const personalHandle = setup.value?.handle ??
		(effCtx.contextType === "personal" ? (acct?.handle ?? effCtx.handle) : null);

	// "Acting as" — the persona in a personal context, the entity's display name otherwise. Under a
	// simulated entity persona the real session has no such entity, so only its kind is named.
	const workspace = acct?.workspace ?? null;
	const actingName = effCtx.contextType === "personal"
		? `Personal · ${roleKey === "freelancer" ? "Freelancer" : "Client"}`
		: workspace && workspace.kind === effCtx.contextType
		? `${CONTEXT_KIND_LABEL[effCtx.contextType]} · ${workspace.name}`
		: CONTEXT_KIND_LABEL[effCtx.contextType];
	// #endregion

	// #region Setup, score and ring
	// The setup the ring and nudge run on: the real read, or — under a Dev Context Switcher position —
	// the answer the SQL rule would give there. A persona override also decides seller vs buyer.
	const realSetup = setup.value;
	const sellerNow = effective.overridden
		? effCtx.isFreelancer
		: (realSetup?.seller ?? effCtx.isFreelancer);
	const activeSetup = simulatedSetup(
		realSetup,
		effective.profileSetup,
		effective.verificationStamp,
		{
			handle: personalHandle ?? "you",
			seller: sellerNow,
			standing: realSetup?.standing ?? null,
		},
	);
	// A seller's one setup-and-discovery figure is the acting principal's Discovery Score (Decision
	// #675): the real read, or the dev axis's position for the acting kind of seller.
	const scoreSubject = discoveryScoreSubjectOf(effCtx.contextType, sellerNow);
	const simulatedDiscovery = scoreSubject
		? simulatedScore(
			effective.discoveryScore,
			scoreSubject,
			effCtx.handle ?? personalHandle ?? "you",
		)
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
	const presence = presenceBadge(activeSetup, now.value);

	// Publish what the ring draws, so the milestone celebration compares the same state — keyed on
	// what a milestone is made of, not on every render.
	const snapshotKey = activeSetup ? `${activeSetup.handle}|${stamp}|${percent}` : "";
	useEffect(() => {
		accountSetupSnapshot.value = activeSetup;
	}, [snapshotKey]);
	// #endregion

	// #region Proposal allowance
	// A SELLER's meter: a freelancer's own, or the acting team's pool. A buyer sends no proposals, so
	// their panel neither reads nor shows one (reading also opens a metering week, which a buyer has no
	// use for).
	const sendsProposals = sellerNow || effCtx.contextType === "team";
	useEffect(() => {
		if (sendsProposals) ensureAllowance();
	}, [sendsProposals]);
	// #endregion

	// The trigger's spoken name carries what its ring and pip draw, so neither is sight-only.
	const triggerLabel = [
		"Your account",
		discovery
			? `Discovery Score ${discovery.score} of ${DISCOVERY_SCORE_MAX}`
			: percent !== null && percent < 100
			? `profile ${percent}% set up`
			: null,
		stamp !== "none" ? VERIFICATION_STAMP_META[stamp].label.toLowerCase() : null,
		presence.reading ? `status ${statusSentence(presence.reading).toLowerCase()}` : null,
	].filter(Boolean).join(", ");

	return {
		/** The context every gated surface reads: the session's, or the simulated one in dev. */
		effCtx,
		/** `effCtx` is a simulated persona, so nothing read for the real session belongs beside it. */
		simulated: effective.overridden,
		links,
		displayName,
		avatarUrl,
		/** A client is offered "Become a Freelancer". */
		isClient: roleKey === "client",
		restricted,
		/** The person's own handle, or `null` while acting as an entity whose person is not read yet. */
		personalHandle,
		actingName,
		/** The setup the nudge and the hours links run on; `null` until read. */
		setup: activeSetup,
		setupHandle: activeSetup?.handle ?? personalHandle,
		standing: sellerNow ? activeSetup?.standing ?? null : null,
		scoreSubject,
		simulatedDiscovery,
		discovery,
		percent,
		stamp,
		presence,
		/** The clock the status picker reads. */
		now: now.value,
		celebrate: celebrating.value !== null,
		allowance: sendsProposals ? effectiveAllowance.value : null,
		triggerLabel,
	};
}

/** What {@link useShellAccount} answers: one reading of the account, passed down whole. */
export type ShellAccountView = ReturnType<typeof useShellAccount>;
