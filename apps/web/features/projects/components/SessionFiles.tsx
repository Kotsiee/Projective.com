import type { JSX } from "preact";
import { useSignal, useSignalEffect } from "@preact/signals";
import "../styles/session-files.css";
import { Button } from "@projective/ui/fields";
import { CommitReview } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import {
	sessionFileHref,
	type SessionFiles as SessionFilesData,
	type SessionRevealSitting,
	type SessionWorkspace,
} from "@projective/types/projects";
import { downloadRisk, downloadRiskAttributes } from "@projective/types/files";
import { SessionService } from "../core/SessionService.ts";
import {
	fileMetaLine,
	fileOpensLine,
	listedFiles,
	previewSessionFiles,
	revealMetaLine,
	type SessionFilesPreview,
} from "../core/session-files-view.ts";
import { sittingLabel } from "../core/session-model.ts";

/** Props for {@link SessionFiles}. */
export interface SessionFilesProps {
	/** The viewer's workspace, after any dev preview. */
	workspace: SessionWorkspace;
	/** The Dev Context Switcher's `sessionFiles` preview, if any. */
	preview?: SessionFilesPreview;
	/** Surface the server's notice (the sidebar's toast). */
	onNotice: (message: string, severity: "success" | "error") => void;
}

/**
 * SessionFiles — a session plan's files in the session sidebar (MARKETPLACE SC12, Decision #638;
 * DESIGN_SYSTEM §C.1).
 *
 * For an attendee: each file of the version they booked, the open ones as links that download through
 * `/api/sessions/[slug]/files/[fileId]` (the door judges the policy again on every read), the shut ones
 * as plain text with when they open, all in the meta register; a file whose sitting was refunded is
 * not listed. For the host: each sitting holding a Manual file, with a quiet Reveal now (tier 5) that
 * opens the package {@link CommitReview}: what opens and who is told, then "Reveal now", its one commit.
 * A revealed sitting says when. Renders nothing when there is nothing to list. The list is read on
 * mount and again after a reveal, so the section follows the act (§3 gate 11).
 */
export function SessionFiles(props: SessionFilesProps): JSX.Element | null {
	const { workspace: ws, onNotice } = props;
	const slug = useSignal(ws.slug);
	if (slug.peek() !== ws.slug) slug.value = ws.slug;
	const data = useSignal<SessionFilesData | null>(null);
	const target = useSignal<SessionRevealSitting | null>(null);
	const open = useSignal(false);

	useSignalEffect(() => {
		const current = slug.value;
		void SessionService.files(current).then((res) => {
			if (slug.peek() === current) data.value = res.ok ? res.data?.files ?? null : null;
		});
	});

	const files = previewSessionFiles(data.value, props.preview, Date.now());
	if (!files) return null;

	if (files.role === "attendee") {
		const listed = listedFiles(files.files);
		if (listed.length === 0) return null;
		return (
			<section class="sess-files" aria-labelledby="sess-files-head">
				<h3 class="sess-files__label" id="sess-files-head">Session files</h3>
				<ul class="sess-files__list">
					{listed.map((f) => {
						const opens = fileOpensLine(f, sittingLabel);
						return (
							<li key={`${f.position}-${f.fileId}`} class="sess-files__item">
								{f.open
									? (
										<a
											class="sess-files__link"
											href={sessionFileHref(ws.slug, f.fileId)}
											download={f.name}
											{...downloadRiskAttributes(downloadRisk({ name: f.name }))}
										>
											<Icon name="download" size="xs" class="sess-files__mark" />
											<span class="sess-files__name">{f.name}</span>
										</a>
									)
									: (
										<span class="sess-files__shut">
											<Icon name="lock" size="xs" class="sess-files__mark" />
											<span class="sess-files__name">{f.name}</span>
										</span>
									)}
								<p class="sess-files__meta">
									{opens ? `${fileMetaLine(f)} · ${opens}` : fileMetaLine(f)}
								</p>
							</li>
						);
					})}
				</ul>
			</section>
		);
	}

	if (files.sittings.length === 0) return null;

	const confirm = async (): Promise<string | null> => {
		const sitting = target.value;
		if (!sitting) return null;
		const res = await SessionService.revealFiles(sitting.eventId);
		if (!res.ok) return res.message ?? "Those files couldn't be revealed just now.";
		onNotice(res.message ?? "Revealed.", "success");
		const again = await SessionService.files(ws.slug);
		if (again.ok) data.value = again.data?.files ?? null;
		return null;
	};

	return (
		<section class="sess-files" aria-labelledby="sess-files-head">
			<h3 class="sess-files__label" id="sess-files-head">Files to reveal</h3>
			<p class="sess-files__meta">
				These sessions hold files set to Manual reveal. Each opens to the people booked on that
				session when you reveal it, and they're told.
			</p>
			<ul class="sess-files__list">
				{files.sittings.map((s) => (
					<li key={s.eventId} class="sess-files__item">
						<span class="sess-files__line">{s.title}</span>
						<p class="sess-files__meta">
							{s.revealedAt
								? `${revealMetaLine(s, sittingLabel)} · Revealed ${sittingLabel(s.revealedAt)}`
								: revealMetaLine(s, sittingLabel)}
						</p>
						{!s.revealedAt && (
							<Button
								variant="text"
								label="Reveal now"
								aria-label={`Reveal now — ${s.title}`}
								onClick={() => {
									target.value = s;
									open.value = true;
								}}
							/>
						)}
					</li>
				))}
			</ul>

			{target.value
				? (
					<CommitReview
						visible={open}
						title="Reveal these files?"
						rows={[
							{ label: "Session", value: target.value.title },
							{
								label: "Opens",
								value: `${target.value.manualFiles} ${
									target.value.manualFiles === 1 ? "file" : "files"
								} set to Manual reveal`,
							},
							{ label: "Who", value: "Everyone booked on this session" },
						]}
						consequence="They're told the files are ready. You can't hide them again."
						commitLabel="Reveal now"
						cancelLabel="Not yet"
						onCommit={confirm}
					/>
				)
				: null}
		</section>
	);
}
