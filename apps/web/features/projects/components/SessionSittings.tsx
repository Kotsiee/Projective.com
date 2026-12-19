import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import "../styles/session-seat.css";
import { Button, DatePicker, type DateValue, InputText, Select } from "@projective/ui/fields";
import {
	type SessionSitting,
	type SessionWorkspace,
	SITTING_TITLE_MAX,
} from "@projective/types/projects";
import { SessionService } from "../core/SessionService.ts";
import { sittingLabel } from "../core/session-model.ts";

/**
 * SessionSittings — the provider's sessions, in the session sidebar (SCH-WP7 step 5; D0; S-05;
 * DESIGN_SYSTEM §C.1).
 *
 * The provider's two doors reach the product here: Rename on any upcoming sitting
 * (`projects.retitle_sitting`), and, on a group session, "Add a session" to an open cohort beyond the
 * ones its opening wrote (`projects.schedule_sitting`), which seats every seat-holder on it so it is on
 * their calendars. The door decides what is allowed (a free time, after enrolment closes, never before
 * a sold cohort's first session); its refusal is shown beside the form in its own words. Each sitting
 * is one unboxed row; the form's "Add session" is the region's one filled button. Times are read and
 * shown in UTC, like every label in this sidebar, so the first byte and the hydrated island agree.
 * Renders nothing for anyone but the host.
 */
export interface SessionSittingsProps {
	/** The viewer's workspace, after any dev preview. */
	workspace: SessionWorkspace;
	/** Surface the server's notice (the sidebar's toast). */
	onNotice: (message: string, severity: "success" | "error") => void;
}

/** Every half hour of the day, in UTC. */
const START_OPTIONS = Array.from({ length: 48 }, (_, i) => {
	const m = i * 30;
	const label = `${String(Math.floor(m / 60)).padStart(2, "0")}:${
		String(m % 60).padStart(2, "0")
	} UTC`;
	return { value: String(m), label };
});

const LENGTH_OPTIONS = [30, 45, 60, 90, 120, 180].map((m) => ({
	value: String(m),
	label: m < 60 || m % 60 !== 0 ? `${m} min` : `${m / 60} h`,
}));

/** One sitting: its title and time, and its Rename. */
function SittingRow(
	{ sitting, onRenamed, onNotice }: {
		sitting: SessionSitting;
		onRenamed: () => void;
		onNotice: SessionSittingsProps["onNotice"];
	},
): JSX.Element {
	const editing = useSignal(false);
	const title = useSignal(sitting.title);
	const busy = useSignal(false);
	const error = useSignal<string | null>(null);

	const save = async () => {
		const next = title.value.trim();
		if (!next || next === sitting.title) {
			editing.value = false;
			return;
		}
		busy.value = true;
		const res = await SessionService.retitleSitting(sitting.id, next);
		busy.value = false;
		if (!res.ok) {
			error.value = res.message ?? "That session couldn't be renamed just now.";
			return;
		}
		editing.value = false;
		error.value = null;
		onNotice("Session renamed.", "success");
		onRenamed();
	};

	return (
		<li class="sess-seat__item">
			{editing.value
				? (
					<div class="sess-seat__form">
						<label class="sess-seat__field">
							<span class="sess-seat__field-label">Session title</span>
							<InputText
								size="sm"
								value={title}
								maxLength={SITTING_TITLE_MAX}
								disabled={busy.value}
							/>
						</label>
						{error.value ? <p class="sess-seat__meta" role="alert">{error.value}</p> : null}
						<div class="sess-seat__actions">
							<Button variant="text" size="sm" label="Save" disabled={busy.value} onClick={save} />
							<Button
								variant="text"
								size="sm"
								label="Keep it"
								disabled={busy.value}
								onClick={() => {
									title.value = sitting.title;
									editing.value = false;
									error.value = null;
								}}
							/>
						</div>
					</div>
				)
				: (
					<>
						<p class="sess-seat__title">{sitting.title}</p>
						<p class="sess-seat__meta">
							{sittingLabel(sitting.startsAt)} · session {sitting.index} of {sitting.total}
						</p>
						<Button
							variant="text"
							size="sm"
							label="Rename"
							aria-label={`Rename ${sitting.title}`}
							onClick={() => {
								editing.value = true;
							}}
						/>
					</>
				)}
		</li>
	);
}

export function SessionSittings(props: SessionSittingsProps): JSX.Element | null {
	const { workspace: ws, onNotice } = props;
	const adding = useSignal(false);
	const cohortId = useSignal<string>("");
	const title = useSignal("");
	const day = useSignal<DateValue>(null);
	const start = useSignal<string>("");
	const length = useSignal<string>("60");
	const busy = useSignal(false);
	const error = useSignal<string | null>(null);

	if (ws.role !== "host") return null;
	const upcoming = ws.sittings.filter((s) => s.phase === "upcoming" || s.phase === "live").slice(
		0,
		12,
	);
	const open = ws.kind === "group"
		? ws.cohorts.filter((c) => c.status === "enrolling" || c.status === "active")
		: [];
	if (upcoming.length === 0 && open.length === 0) return null;

	const reload = () => globalThis.setTimeout(() => globalThis.location.reload(), 1200);
	const target = cohortId.value || open[0]?.id || "";

	const pickedStart = (): number | null => {
		const picked = Array.isArray(day.value) ? day.value[0] ?? null : day.value;
		if (!picked || Number.isNaN(picked.getTime()) || start.value === "") return null;
		const mins = Number(start.value);
		return Date.UTC(
			picked.getFullYear(),
			picked.getMonth(),
			picked.getDate(),
			Math.floor(mins / 60),
			mins % 60,
		);
	};

	const add = async () => {
		const at = pickedStart();
		const name = title.value.trim();
		if (!target || at === null || !name) {
			error.value = "Give the session a title, a day and a start time.";
			return;
		}
		busy.value = true;
		const res = await SessionService.scheduleSitting(target, {
			title: name,
			startsAt: new Date(at).toISOString(),
			endsAt: new Date(at + Number(length.value) * 60_000).toISOString(),
		});
		busy.value = false;
		if (!res.ok) {
			error.value = res.message ?? "That session couldn't be added just now.";
			return;
		}
		error.value = null;
		adding.value = false;
		onNotice("Session added. Everyone with a seat has it on their calendar.", "success");
		reload();
	};

	return (
		<section class="sess-seat" aria-labelledby="sess-sittings-head">
			<h3 class="sess-seat__label" id="sess-sittings-head">Sessions</h3>
			{upcoming.length > 0
				? (
					<ul class="sess-seat__list">
						{upcoming.map((s) => (
							<SittingRow key={s.id} sitting={s} onRenamed={reload} onNotice={onNotice} />
						))}
					</ul>
				)
				: <p class="sess-seat__meta">Nothing is scheduled yet.</p>}
			<p class="sess-seat__meta">
				After each session its payment sits in a {ws.terms.payoutHours}-hour review window, then
				{" "}
				{ws.terms.pendingReleaseDays} days pending, before it's yours to withdraw.
			</p>

			{open.length > 0 && !adding.value
				? (
					<Button
						severity="neutral"
						variant="outlined"
						size="sm"
						label="Add a session"
						onClick={() => {
							adding.value = true;
						}}
					/>
				)
				: null}

			{open.length > 0 && adding.value
				? (
					<div class="sess-seat__form" role="group" aria-label="Add a session">
						{open.length > 1
							? (
								<label class="sess-seat__field">
									<span class="sess-seat__field-label">Cohort</span>
									<Select
										size="sm"
										value={cohortId}
										placeholder={open[0].name}
										options={open.map((c) => ({ value: c.id, label: c.name }))}
										disabled={busy.value}
									/>
								</label>
							)
							: null}
						<label class="sess-seat__field">
							<span class="sess-seat__field-label">Title</span>
							<InputText
								size="sm"
								value={title}
								maxLength={SITTING_TITLE_MAX}
								placeholder="Week 5: review"
								disabled={busy.value}
							/>
						</label>
						<label class="sess-seat__field">
							<span class="sess-seat__field-label">Day</span>
							<DatePicker
								size="sm"
								value={day}
								placeholder="Pick a day"
								aria-label="Day of the session"
								dateFormat="M d, yy"
								disabled={busy.value}
							/>
						</label>
						<div class="sess-seat__row">
							<label class="sess-seat__field">
								<span class="sess-seat__field-label">Start</span>
								<Select
									size="sm"
									value={start}
									placeholder="Pick a time"
									aria-label="Start time, in UTC"
									options={START_OPTIONS}
									disabled={busy.value}
								/>
							</label>
							<label class="sess-seat__field">
								<span class="sess-seat__field-label">Length</span>
								<Select
									size="sm"
									value={length}
									aria-label="Length of the session"
									options={LENGTH_OPTIONS}
									disabled={busy.value}
								/>
							</label>
						</div>
						<p class="sess-seat__meta">
							Everyone with a seat gets it on their calendar. Once a seat is sold, a new session
							goes after the cohort's first one.
						</p>
						{error.value ? <p class="sess-seat__meta" role="alert">{error.value}</p> : null}
						<div class="sess-seat__actions">
							<Button
								variant="filled"
								size="sm"
								label="Add session"
								disabled={busy.value}
								onClick={add}
							/>
							<Button
								variant="text"
								size="sm"
								label="Not now"
								disabled={busy.value}
								onClick={() => {
									adding.value = false;
									error.value = null;
								}}
							/>
						</div>
					</div>
				)
				: null}
		</section>
	);
}
