import type { JSX } from "preact";
import type { AuditPackState, AuditPackSummary } from "@projective/types/legal";
import { LegalFacts } from "./LegalHubView.tsx";
import { WorkspaceFrame } from "./TransferRecordViews.tsx";
import { LEGAL_WORKSPACE_HREF, recordDate, TRANSFER_KEYS_HREF } from "../core/transfer-records.ts";
import {
	AUDIT_PACK_FIELD,
	AUDIT_PACK_SIGN_IN_HREF,
	AUDIT_PACKS_HREF,
	auditPackDownloadHref,
	PACK_DAYS,
	packChoices,
	packDownloadable,
	packSize,
	packStatusLine,
	SIDE_LABEL,
} from "../core/audit-packs.ts";

/**
 * `/legal/workspace/audit-packs` (LEGAL LG5, Decision #646): request a project's audit pack, see each
 * pack's status, download a ready one. Server-rendered and zero-JS, like the rest of the IP workspace
 * (Decision #643): the request is a plain form that posts to the page and comes back with what
 * happened; each pack is a plain list item, never a card (§B.4.2), its facts one middot line
 * (§B.11.2), and its one control the download, a tier-4 outlined button. The sheet rides `styleAnchor`.
 */

/** What happened to the last request, said once above the form. */
export type AuditPackNotice = { kind: "requested" } | {
	kind: "refused";
	message: string;
	signIn: boolean;
};

/** What the page shows. */
export interface AuditPacksViewProps {
	/** Where the person stands, or the read's failure message. */
	state: AuditPackState | { error: string };
	notice: AuditPackNotice | null;
	/** The moment the page is drawn, so the list and the form agree. */
	now: Date;
	styleAnchor?: JSX.Element;
}

// #region Pieces
/** One pack: its project and side, its facts, and its download while it is ready. */
function PackRow({ pack, now }: { pack: AuditPackSummary; now: Date }): JSX.Element {
	const size = packSize(pack.byteSize);
	return (
		<li class="lgl-ws__row">
			<h3 class="lgl-ws__name">{pack.projectTitle}</h3>
			<LegalFacts
				items={[
					SIDE_LABEL[pack.side],
					packStatusLine(pack, now),
					<span key="asked">
						Asked <time dateTime={pack.requestedAt}>{recordDate(pack.requestedAt)}</time>
					</span>,
					pack.fileCount !== null ? `${pack.fileCount} files` : null,
					size,
					pack.forDispute ? "For a dispute" : null,
				].filter((item) => item !== null)}
			/>
			{pack.manifestSha256 && packDownloadable(pack, now)
				? <p class="lgl-ws__hash">Manifest SHA-256 {pack.manifestSha256}</p>
				: null}
			{packDownloadable(pack, now)
				? (
					<p class="lgl-ws__actions">
						<a
							class="ui-button ui-button--neutral ui-button--outlined ui-button--size-sm"
							href={auditPackDownloadHref(pack.slug)}
							download
						>
							<span class="ui-button__label">Download pack</span>
						</a>
					</p>
				)
				: null}
		</li>
	);
}

/** The request form, or why there is nothing to request. */
function RequestForm({ state, now }: { state: AuditPackState; now: Date }): JSX.Element {
	if (state.minor) {
		return <p class="lgl-ws__empty">Audit packs aren't available to accounts under 18.</p>;
	}
	if (state.accountClosing) {
		return (
			<p class="lgl-ws__empty">
				Your account is scheduled for deletion. Cancel that first to request a pack.
			</p>
		);
	}
	const choices = packChoices(state.projects, now);
	if (choices.length === 0) {
		return (
			<p class="lgl-ws__empty">
				No project to make a pack of yet. You can request one for any project you are the client of,
				or have been paid on.
			</p>
		);
	}
	const first = choices.find((c) => !c.disabled);
	return (
		<form class="lgl-ws__form" method="post" action={AUDIT_PACKS_HREF}>
			<label class="lgl-ws__field">
				<span class="lgl-ws__label">Project</span>
				<select class="lgl-ws__input" name={AUDIT_PACK_FIELD} required>
					{choices.map((choice) => (
						<option
							key={choice.value}
							value={choice.value}
							disabled={choice.disabled}
							selected={choice.value === first?.value}
						>
							{choice.label}
						</option>
					))}
				</select>
			</label>
			{state.signInFresh ? null : (
				<p class="lgl-ws__side">
					For your security, a pack needs a sign-in in the last 10 minutes.{" "}
					<a class="lgl-link" href={AUDIT_PACK_SIGN_IN_HREF}>Sign in again</a>
				</p>
			)}
			<p class="lgl-ws__form-actions">
				<button
					class="ui-button ui-button--primary ui-button--filled ui-button--size-md"
					type="submit"
					disabled={!first}
				>
					<span class="ui-button__label">Request pack</span>
				</button>
			</p>
		</form>
	);
}

/** What happened to the request, as a required disclosure. */
function Notice({ notice }: { notice: AuditPackNotice }): JSX.Element {
	return (
		<section class="lgl-ws__answer" role="status" aria-live="polite">
			{notice.kind === "requested"
				? (
					<p>
						<strong class="lgl-ws__verdict">Requested.</strong>{" "}
						We're preparing your pack, which usually takes a few minutes. We'll tell you when it's
						ready.
					</p>
				)
				: (
					<p>
						{notice.message}
						{notice.signIn
							? (
								<>
									{" "}
									<a class="lgl-link" href={AUDIT_PACK_SIGN_IN_HREF}>Sign in again</a>
								</>
							)
							: null}
					</p>
				)}
		</section>
	);
}
// #endregion

/** `/legal/workspace/audit-packs`. */
export function AuditPacksView(
	{ state, notice, now, styleAnchor }: AuditPacksViewProps,
): JSX.Element {
	return (
		<WorkspaceFrame
			title="Audit packs"
			titleId="audit-packs-title"
			styleAnchor={styleAnchor}
			intro={
				<p>
					One download with everything a project's audit needs. The client's pack holds the whole
					project: its transfer records, the agreements its parties accepted, its NDA, and every
					invoice with a line for its escrows. A payee's pack holds your own transfer records, the
					agreements you accepted, the NDA and a statement of your payouts on it.
				</p>
			}
		>
			{notice ? <Notice notice={notice} /> : null}
			<section class="lgl-ws__section" aria-labelledby="audit-packs-request">
				<h2 class="lgl-ws__section-title" id="audit-packs-request">Request a pack</h2>
				{"error" in state
					? <p class="lgl-ws__empty" role="status">{state.error}</p>
					: <RequestForm state={state} now={now} />}
			</section>
			<section class="lgl-ws__section" aria-labelledby="audit-packs-list">
				<h2 class="lgl-ws__section-title" id="audit-packs-list">Your packs</h2>
				{"error" in state ? null : state.packs.length === 0
					? (
						<p class="lgl-ws__empty">
							No pack yet. Each one can be downloaded for {PACK_DAYS} days once it's ready.
						</p>
					)
					: (
						<ul class="lgl-ws__list" role="list" aria-labelledby="audit-packs-list">
							{state.packs.map((pack) => <PackRow key={pack.slug} pack={pack} now={now} />)}
						</ul>
					)}
			</section>
			<section class="lgl-ws__section" aria-labelledby="audit-packs-check">
				<h2 class="lgl-ws__section-title" id="audit-packs-check">How a pack is checked</h2>
				<div class="lgl-ws__prose">
					<p>
						Every pack has a manifest listing each file with its SHA-256, and Projective's signature
						over that manifest. Anyone holding the pack can hash the files, compare them with the
						manifest, and verify the signature against the{" "}
						<a class="lgl-link" href={TRANSFER_KEYS_HREF}>published keys</a>, without asking us.
					</p>
					<p>
						The transfer records inside it are the ones in your{" "}
						<a class="lgl-link" href={LEGAL_WORKSPACE_HREF}>IP workspace</a>, each checkable on its
						own.
					</p>
				</div>
			</section>
		</WorkspaceFrame>
	);
}
