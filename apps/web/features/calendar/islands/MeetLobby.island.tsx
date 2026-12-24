import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import "../styles/event-modal.css";
import "../styles/meet-lobby.css";
import "@features/projects/styles/file-card.css";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { MetaLine } from "@projective/ui/display";
import { EmptyState } from "@projective/ui/utils";
import type { AssetItem } from "@projective/types/files";
import { hasRichTextProse, sanitizeRichText } from "@projective/types/richtext";
import {
	type MeetLobby as MeetLobbyView,
	type RoomJoinState,
	RSVP_ACTIONS,
	type RsvpResponse,
} from "@projective/types/scheduling";
import { Logo } from "@web/components/Logo.tsx";
import { apiFetch } from "@web/utils/api-client.ts";
import { FileCard } from "@features/projects/components/FileCard.tsx";
import { CopyButton } from "../components/CopyButton.tsx";
import { EventAttendeePanel } from "../components/EventAttendeePanel.tsx";
import { LobbyCopyLink } from "../components/lobby/LobbyCopyLink.tsx";
import { durationLabel } from "../core/event-view.ts";
import { joinGate, lobbyStatus, lobbyWhen, ROOM_WHY_NOT, zoneLabel } from "../core/meet-lobby.ts";
import { ScheduleService } from "../core/ScheduleService.ts";

/** How often a visible lobby asks who has come and where the room stands. */
const POLL_MS = 20_000;

/** Props for {@link MeetLobby}: the lobby a party sees, or the one sentence a refusal says. */
export interface MeetLobbyProps {
	lobby: MeetLobbyView | null;
	refusal: { title: string; body: string } | null;
	/** The server's clock at render, so the first paint and hydration print the same countdown. */
	now: number;
}

interface LobbyAnswer {
	ok: boolean;
	message?: string;
	data?: { state: RoomJoinState; lobby: MeetLobbyView | null; url?: string };
}

// #region The bar
/** The shell-less top bar: brand and back on the leading edge, the zone and the copy on the trailing. */
function LobbyBar(props: { lobby: MeetLobbyView | null }): JSX.Element {
	const { lobby } = props;
	return (
		<header class="meet__bar">
			<div class="meet__bar-lead">
				<a class="meet__brand ui-hit" href="/home" aria-label="Projective — home">
					<Logo class="meet__logo" />
				</a>
				<Button
					variant="text"
					severity="secondary"
					size="sm"
					href="/calendar"
					icon={<Icon name="arrow-left" size="sm" />}
					label="Back to calendar"
				/>
			</div>
			{lobby
				? (
					<div class="meet__bar-trail">
						<span class="meet__zone">
							<Icon name="globe" size="xs" />
							<span class="ui-visually-hidden">Times are shown in</span>
							<span class="meet__zone-text">{zoneLabel(lobby.timezone, lobby.startsAt)}</span>
						</span>
						<LobbyCopyLink text={lobby.address} />
					</div>
				)
				: null}
		</header>
	);
}
// #endregion

/**
 * MeetLobby — the pre-meeting lobby at `/meet/rom-…`, alone on the page with no app shell (Decision
 * #703).
 *
 * Never a blank wall: before the room opens, a party already sees everything the meeting is — its
 * status and a ticking countdown, its title and what it belongs to, when, the room's address and
 * passcode, the agenda and its pack — and who is coming, who has come, and their own answer to give.
 *
 * **Join is a press, not a page load.** It `POST`s `/api/scheduling/rooms/[slug]/join`, which records
 * the attendance and answers the caller's own link; the tab it opens is claimed during the press, so
 * no popup blocker eats it, and it carries no referrer (the page is sent `no-referrer`). The server
 * decides who may join; the clock here only enables the button when the window the server stamped
 * opens, and the press is judged again by the door. The host may open their own room early.
 *
 * Every state renders through this island, a refusal included, so the lobby's stylesheet always has a
 * carrier. While visible it re-reads the lobby every {@link POLL_MS}, and on returning to the tab.
 */
export default function MeetLobby(props: MeetLobbyProps): JSX.Element {
	const lobby = useSignal(props.lobby);
	const refusal = useSignal(props.refusal);
	const now = useSignal(props.now);
	const joining = useSignal(false);
	const joinRefusal = useSignal<string | null>(null);
	const answering = useSignal(false);
	const answerRefusal = useSignal<string | null>(null);
	const slug = props.lobby?.slug ?? null;

	async function refresh(): Promise<void> {
		if (!slug) return;
		try {
			const res = await apiFetch(`/api/scheduling/rooms/${encodeURIComponent(slug)}`, {
				headers: { accept: "application/json" },
			});
			if (!res.ok) return;
			const body = await res.json() as LobbyAnswer;
			if (body.data?.lobby) {
				lobby.value = body.data.lobby;
			} else if (body.data) {
				const state = body.data.state;
				refusal.value = ROOM_WHY_NOT[state === "open" ? "not_party" : state];
				lobby.value = null;
			}
		} catch {
			// A missed refresh leaves the lobby as it was; the next one tries again.
		}
	}

	useEffect(() => {
		if (!slug) return;
		now.value = Date.now();
		const tick = setInterval(() => (now.value = Date.now()), 1_000);
		const poll = setInterval(() => {
			if (document.visibilityState === "visible") void refresh();
		}, POLL_MS);
		const onVisible = () => {
			if (document.visibilityState !== "visible") return;
			now.value = Date.now();
			void refresh();
		};
		document.addEventListener("visibilitychange", onVisible);
		return () => {
			clearInterval(tick);
			clearInterval(poll);
			document.removeEventListener("visibilitychange", onVisible);
		};
	}, [slug]);

	const l = lobby.value;
	if (!l) {
		const why = refusal.value ??
			{ title: "We couldn't open this meeting", body: "Try again in a moment." };
		return (
			<div class="meet">
				<LobbyBar lobby={null} />
				<main class="meet__refusal" id="main-content" tabIndex={-1}>
					<EmptyState
						title={why.title}
						heading={1}
						description={why.body}
						actions={
							<Button
								variant="outlined"
								severity="primary"
								href="/calendar"
								label="Back to your calendar"
							/>
						}
					/>
				</main>
			</div>
		);
	}

	const lobbyNow = l;

	async function join(): Promise<void> {
		if (joining.peek() || !joinGate(lobbyNow, Date.now()).enabled) return;
		joining.value = true;
		joinRefusal.value = null;
		// Claimed inside the press, so the provider's tab is never blocked as a popup.
		const tab = globalThis.open("", "_blank");
		try {
			const res = await apiFetch(
				`/api/scheduling/rooms/${encodeURIComponent(lobbyNow.slug)}/join`,
				{
					method: "POST",
					headers: { accept: "application/json" },
				},
			);
			const body = await res.json().catch(() => null) as LobbyAnswer | null;
			const url = res.ok ? body?.data?.url : undefined;
			if (url) {
				if (tab) {
					tab.opener = null;
					tab.location.replace(url);
				} else {
					globalThis.location.assign(url);
				}
			} else {
				tab?.close();
				joinRefusal.value = body?.message ??
					"We couldn't open this meeting. Try again in a moment.";
			}
		} catch {
			tab?.close();
			joinRefusal.value = "We couldn't reach this meeting. Check your connection and try again.";
		} finally {
			joining.value = false;
			void refresh();
		}
	}

	async function answer(response: RsvpResponse): Promise<void> {
		if (answering.peek() || !lobbyNow.rsvpEventId) return;
		answering.value = true;
		answerRefusal.value = null;
		const res = await ScheduleService.respond({
			scope: "personal",
			eventId: lobbyNow.rsvpEventId,
			response,
		});
		answering.value = false;
		if (!res.ok) {
			answerRefusal.value = res.message ?? "That answer could not be recorded.";
			return;
		}
		// An answer can open the room to them (a seat that said yes), so the lobby is read again.
		await refresh();
	}

	function openFile(file: AssetItem): void {
		if (file.status === "pending_upload" || !file.url || file.url === "#") return;
		globalThis.open(file.url, "_blank", "noopener,noreferrer");
	}

	const status = lobbyStatus(l, now.value);
	const gate = joinGate(l, now.value);
	const when = lobbyWhen(l);
	const duration = durationLabel(l.startsAt, l.endsAt);
	const agenda = sanitizeRichText(l.agenda);
	const written = hasRichTextProse(agenda);
	const files = l.attachments.filter((f) => f.status !== "pending_upload");

	return (
		<div class="meet">
			<LobbyBar lobby={l} />
			<main class="meet__main" id="main-content" tabIndex={-1}>
				<div class="meet__layout">
					<article class="meet__dossier" aria-labelledby="meet-title">
						<div class="meet__lead">
							<p class="meet__status" data-tone={status.tone}>
								<span class="meet__status-mark" aria-hidden="true" />
								<span role="timer">{status.text}</span>
							</p>
							<h1 class="meet__title" id="meet-title">{l.title}</h1>
							{l.context
								? (
									<p class="meet__context">
										{l.context.href
											? (
												<a class="meet__context-link ui-hit-line" href={l.context.href}>
													{l.context.label}
												</a>
											)
											: l.context.label}
									</p>
								)
								: null}
							<MetaLine
								items={[
									when.date,
									{ text: when.time, tabular: true },
									duration ? { text: duration, tabular: true } : null,
									l.providerLabel,
								]}
							/>
							<div class="meet__join">
								<Button
									size="lg"
									icon={<Icon name="video" size="sm" />}
									label={gate.label}
									disabled={!gate.enabled}
									loading={joining.value}
									onClick={() => void join()}
								/>
								{gate.reason ? <p class="meet__reason">{gate.reason}</p> : null}
								{joinRefusal.value
									? <p class="meet__refuse" role="alert">{joinRefusal.value}</p>
									: null}
								<p class="meet__note">
									<Icon name="shield-check" size="xs" />
									Joining records your attendance.
								</p>
							</div>
						</div>

						<section class="meet__sec" aria-labelledby="meet-room">
							<h2 class="meet__h" id="meet-room">Room details</h2>
							<dl class="meet__facts">
								<div class="meet__fact">
									<dt>Meeting link</dt>
									<dd>
										<span class="meet__value" title={l.address}>{l.address}</span>
										<CopyButton
											text={l.address}
											label="Copy the meeting link"
											done="Meeting link copied"
											icon="link"
										/>
									</dd>
								</div>
								{l.passcode
									? (
										<div class="meet__fact">
											<dt>Passcode</dt>
											<dd>
												<span class="meet__value">{l.passcode}</span>
												<CopyButton
													text={l.passcode}
													label="Copy the passcode"
													done="Passcode copied"
													icon="copy"
												/>
											</dd>
										</div>
									)
									: null}
								{l.details
									? (
										<div class="meet__fact">
											<dt>Details</dt>
											<dd class="meet__details">{l.details}</dd>
										</div>
									)
									: null}
							</dl>
						</section>

						<section class="meet__sec" aria-labelledby="meet-agenda">
							<h2 class="meet__h" id="meet-agenda">Agenda</h2>
							{written
								? <div class="evm-rich meet__rich" dangerouslySetInnerHTML={{ __html: agenda }} />
								: <p class="meet__empty">The host hasn't written an agenda yet.</p>}
						</section>

						<section class="meet__sec" aria-labelledby="meet-pack">
							<h2 class="meet__h" id="meet-pack">
								Agenda pack
								{files.length > 0 ? <span class="meet__count">{files.length}</span> : null}
							</h2>
							{files.length > 0
								? (
									<div class="meet__files">
										{files.map((f) => <FileCard key={f.id} file={f} onOpen={openFile} />)}
									</div>
								)
								: <p class="meet__empty">Nothing to read beforehand.</p>}
						</section>
					</article>

					<div class="meet__side">
						{l.rsvpEventId
							? (
								<section class="meet__answer" aria-labelledby="meet-answer">
									<h2 class="meet__h" id="meet-answer">Your answer</h2>
									<div class="meet__answers" role="group" aria-labelledby="meet-answer">
										{RSVP_ACTIONS.map((a) => (
											<Button
												key={a.value}
												variant={l.viewerResponse === a.value ? "filled" : "outlined"}
												severity={a.severity}
												size="sm"
												disabled={answering.value}
												aria-pressed={l.viewerResponse === a.value ? "true" : "false"}
												label={a.label}
												onClick={() => void answer(a.value)}
											/>
										))}
									</div>
									{answerRefusal.value
										? <p class="meet__refuse" role="alert">{answerRefusal.value}</p>
										: null}
								</section>
							)
							: null}
						<EventAttendeePanel
							roster={l.roster}
							title="Host & attendees"
							checkIns={{ list: l.checkIns, timezone: l.timezone }}
						/>
					</div>
				</div>
			</main>
		</div>
	);
}
