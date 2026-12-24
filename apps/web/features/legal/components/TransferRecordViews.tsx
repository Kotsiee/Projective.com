import type { ComponentChildren, JSX } from "preact";
import type { TransferCheckAnswer, TransferRecordView } from "@projective/types/legal";
import { LegalFacts } from "./LegalHubView.tsx";
import {
	fileCount,
	ipModeLabel,
	portfolioLabel,
	recordDate,
	sideLine,
	TRANSFER_CHECK_HREF,
	TRANSFER_KEYS_HREF,
	TRANSFER_RECORDS_HREF,
	transferCheckHref,
	transferJsonHref,
	transferPdfHref,
} from "../core/transfer-records.ts";
import { AUDIT_PACKS_HREF } from "../core/audit-packs.ts";

/**
 * The IP workspace's pages and the public check (LEGAL LG4, Decision #643): `/legal/workspace` (what a
 * transfer record is and the latest ones), `/legal/workspace/transfers` (every record the viewer is
 * party to) and `/legal/verify` (anyone checks a record's address and hash). Server-rendered and
 * zero-JS: the record rows are plain list items, never cards (§B.4.2), their facts one middot line
 * (§B.11.2), and each row's controls are links: the PDF (a tier-4 outlined control), the signed
 * record and its check. The sheet (`legal.css`, `button.css`) rides `styleAnchor`. Every word a person
 * reads says "Transfer record" (Decision #530 (d)).
 */

// #region Shared pieces
/** The page frame: eyebrow, display title, introduction, then the page's sections. */
export function WorkspaceFrame(
	{ title, titleId, intro, styleAnchor, children }: {
		title: string;
		titleId: string;
		intro: ComponentChildren;
		styleAnchor?: JSX.Element;
		children: ComponentChildren;
	},
): JSX.Element {
	return (
		<div class="lgl-ws">
			{styleAnchor}
			<div class="lgl-ws__inner">
				<header class="lgl-ws__header">
					<p class="lgl-ws__eyebrow">Legal</p>
					<h1 class="lgl-ws__title" id={titleId}>{title}</h1>
					<div class="lgl-ws__intro">{intro}</div>
				</header>
				{children}
			</div>
		</div>
	);
}

/** One record: the ticket, its project and stage, its facts, and its three controls. */
function RecordRow({ record }: { record: TransferRecordView }): JSX.Element {
	return (
		<li class="lgl-ws__row">
			<h3 class="lgl-ws__name">{record.ticketTitle}</h3>
			<p class="lgl-ws__summary">{record.projectTitle} · {record.stageName}</p>
			<LegalFacts
				items={[
					<span key="issued">
						Issued <time dateTime={record.issuedAt}>{recordDate(record.issuedAt)}</time>
					</span>,
					ipModeLabel(record),
					portfolioLabel(record),
					fileCount(record.fileCount),
					`IP Transfer Deed ${record.documentVersion}`,
				]}
			/>
			<p class="lgl-ws__side">{sideLine(record)}</p>
			<p class="lgl-ws__actions">
				<a
					class="ui-button ui-button--neutral ui-button--outlined ui-button--size-sm"
					href={transferPdfHref(record.slug)}
					download
				>
					<span class="ui-button__label">Download PDF</span>
				</a>
				<a class="lgl-link ui-hit-line" href={transferJsonHref(record.slug)} download>
					Signed record (JSON)
				</a>
				<a class="lgl-link ui-hit-line" href={transferCheckHref(record.slug, record.payloadSha256)}>
					Check it
				</a>
			</p>
		</li>
	);
}

/** A list of records, or what an empty list means. */
export function TransferRecordList(
	{ records, labelledBy }: { records: readonly TransferRecordView[]; labelledBy: string },
): JSX.Element {
	if (records.length === 0) {
		return (
			<p class="lgl-ws__empty">
				No transfer record yet. One is issued once an escrow you are party to has been released and
				its money has cleared.
			</p>
		);
	}
	return (
		<ul class="lgl-ws__list" role="list" aria-labelledby={labelledBy}>
			{records.map((record) => <RecordRow key={record.slug} record={record} />)}
		</ul>
	);
}

/** A read that failed, said in words in place of the list. */
function ReadFailed({ message }: { message: string }): JSX.Element {
	return <p class="lgl-ws__empty" role="status">{message}</p>;
}
// #endregion

// #region /legal/workspace
/** What the workspace index shows. */
export interface LegalWorkspaceViewProps {
	/** The newest records, or the read's failure message. */
	latest: readonly TransferRecordView[] | { error: string };
	/** Whether there are more records than the index shows. */
	more: boolean;
	styleAnchor?: JSX.Element;
}

/** `/legal/workspace` — what a transfer record is, how anyone checks one, and the latest records. */
export function LegalWorkspaceView(
	{ latest, more, styleAnchor }: LegalWorkspaceViewProps,
): JSX.Element {
	return (
		<WorkspaceFrame
			title="IP workspace"
			titleId="legal-workspace-title"
			styleAnchor={styleAnchor}
			intro={
				<p>
					When the escrow for a ticket is finally released and its money has cleared, Projective
					issues a signed transfer record. It names the delivered files, with a hash of each stored
					file, the project, both parties and the project's IP setting at that moment, under the IP
					Transfer Deed. The records you are party to are kept here.
				</p>
			}
		>
			<section class="lgl-ws__section" aria-labelledby="legal-workspace-latest">
				<h2 class="lgl-ws__section-title" id="legal-workspace-latest">Latest transfer records</h2>
				{"error" in latest
					? <ReadFailed message={latest.error} />
					: <TransferRecordList records={latest} labelledBy="legal-workspace-latest" />}
				{more || ("error" in latest ? false : latest.length > 0)
					? (
						<p class="lgl-ws__more">
							<a class="lgl-link ui-hit-line" href={TRANSFER_RECORDS_HREF}>All transfer records</a>
						</p>
					)
					: null}
			</section>
			<section class="lgl-ws__section" aria-labelledby="legal-workspace-packs">
				<h2 class="lgl-ws__section-title" id="legal-workspace-packs">Audit packs</h2>
				<div class="lgl-ws__prose">
					<p>
						An audit pack puts a project's transfer records, agreements and invoices, or your own
						payouts on it, in one signed bundle you can keep or hand to an accountant or a lawyer.
					</p>
				</div>
				<p class="lgl-ws__more">
					<a class="lgl-link ui-hit-line" href={AUDIT_PACKS_HREF}>Your audit packs</a>
				</p>
			</section>
			<section class="lgl-ws__section" aria-labelledby="legal-workspace-check">
				<h2 class="lgl-ws__section-title" id="legal-workspace-check">How a record is checked</h2>
				<div class="lgl-ws__prose">
					<p>
						Each record is signed by Projective. Anyone holding a record can confirm it at the{" "}
						<a class="lgl-link" href={TRANSFER_CHECK_HREF}>public check</a>{" "}
						with its address and the hash printed on it; the check answers only whether Projective
						issued it, and when, and names no one.
					</p>
					<p>
						To check the signature yourself, download the signed record and verify it against the
						{" "}
						<a class="lgl-link" href={TRANSFER_KEYS_HREF}>published keys</a>.
					</p>
				</div>
			</section>
		</WorkspaceFrame>
	);
}
// #endregion

// #region /legal/workspace/transfers
/** What the records page shows. */
export interface TransferRecordsViewProps {
	records: readonly TransferRecordView[] | { error: string };
	styleAnchor?: JSX.Element;
}

/** `/legal/workspace/transfers` — every record the viewer is party to, newest first. */
export function TransferRecordsView(
	{ records, styleAnchor }: TransferRecordsViewProps,
): JSX.Element {
	return (
		<WorkspaceFrame
			title="Transfer records"
			titleId="transfer-records-title"
			styleAnchor={styleAnchor}
			intro={
				<p>
					Every transfer record you are party to, as the work's maker or as the one who paid for it,
					newest first. Each one is final: it never changes once issued.
				</p>
			}
		>
			<section class="lgl-ws__section" aria-labelledby="transfer-records-list">
				<h2 class="lgl-ws__section-title" id="transfer-records-list">Your records</h2>
				{"error" in records
					? <ReadFailed message={records.error} />
					: <TransferRecordList records={records} labelledBy="transfer-records-list" />}
			</section>
		</WorkspaceFrame>
	);
}
// #endregion

// #region /legal/verify
/** What the public check shows: the form, and the answer once asked. */
export interface TransferCheckViewProps {
	/** The values in the form: what was asked, or nothing. */
	record: string;
	sha256: string;
	/** The answer, a refusal of the question's shape, or nothing yet. */
	outcome: { kind: "answer"; answer: TransferCheckAnswer } | { kind: "invalid" } | {
		kind: "error";
		message: string;
	} | null;
	styleAnchor?: JSX.Element;
}

/** `/legal/verify` — the public check (Decision #530 (e)): an address and a hash in, valid or not out. */
export function TransferCheckView(
	{ record, sha256, outcome, styleAnchor }: TransferCheckViewProps,
): JSX.Element {
	return (
		<WorkspaceFrame
			title="Check a transfer record"
			titleId="transfer-check-title"
			styleAnchor={styleAnchor}
			intro={
				<p>
					Enter a transfer record's address and the SHA-256 printed on it. The check says only
					whether Projective issued that record, and when; it names no party, project or file.
				</p>
			}
		>
			<form
				class="lgl-ws__form"
				method="get"
				action={TRANSFER_CHECK_HREF}
				aria-labelledby="transfer-check-title"
			>
				<label class="lgl-ws__field">
					<span class="lgl-ws__label">Record address</span>
					<input
						class="lgl-ws__input"
						name="record"
						value={record}
						required
						autocomplete="off"
						spellcheck={false}
						placeholder="ipt-…"
					/>
				</label>
				<label class="lgl-ws__field">
					<span class="lgl-ws__label">SHA-256 of the record</span>
					<input
						class="lgl-ws__input lgl-ws__input--mono"
						name="sha256"
						value={sha256}
						required
						autocomplete="off"
						spellcheck={false}
						inputMode="text"
					/>
				</label>
				<p class="lgl-ws__form-actions">
					<button
						class="ui-button ui-button--primary ui-button--filled ui-button--size-md"
						type="submit"
					>
						<span class="ui-button__label">Check</span>
					</button>
				</p>
			</form>
			{outcome
				? (
					<section class="lgl-ws__answer" role="status" aria-live="polite">
						{outcome.kind === "answer" && outcome.answer.valid
							? (
								<p>
									<strong class="lgl-ws__verdict">Valid.</strong>{" "}
									Projective issued this transfer record on{" "}
									<time dateTime={outcome.answer.issuedAt}>
										{recordDate(outcome.answer.issuedAt)}
									</time>.
								</p>
							)
							: outcome.kind === "answer"
							? (
								<p>
									<strong class="lgl-ws__verdict">Not valid.</strong>{" "}
									No transfer record Projective issued has this address and hash.
								</p>
							)
							: outcome.kind === "invalid"
							? (
								<p>
									<strong class="lgl-ws__verdict">Not valid.</strong>{" "}
									A record's address starts with ipt- and its hash is 64 letters and digits.
								</p>
							)
							: <p>{outcome.message}</p>}
					</section>
				)
				: null}
			<section class="lgl-ws__section" aria-labelledby="transfer-check-keys">
				<h2 class="lgl-ws__section-title" id="transfer-check-keys">
					Checking the signature yourself
				</h2>
				<div class="lgl-ws__prose">
					<p>
						A record is the exact text Projective signed, as RFC 8785 canonical JSON, with an
						Ed25519 signature and the id of the key that made it. Its parties can download it from
						their IP workspace; the <a class="lgl-link" href={TRANSFER_KEYS_HREF}>published keys</a>
						{" "}
						verify it without asking Projective.
					</p>
				</div>
			</section>
		</WorkspaceFrame>
	);
}
// #endregion
