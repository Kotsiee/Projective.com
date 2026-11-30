import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import "../styles/reports-desk.css";
import type {
	ReportDeskItem,
	ReportDeskQueue,
	ReportDeskTab,
	ReportDetector,
	ReportSource,
} from "@projective/types/ops";
import { Button, Select } from "@projective/ui/fields";
import { Message } from "@projective/ui/feedback";
import { Tag } from "@projective/ui/display";
import { Icon } from "@projective/ui/icons";
import { TabMenu } from "@projective/ui/navigation";
import { EmptyState } from "@projective/ui/utils";
import { ReportsDeskService } from "../core/ReportsDeskService.ts";
import {
	authorLine,
	DETECTOR_OPTIONS,
	recordLine,
	REPORT_DESK_TAB_LABEL,
	REPORT_DESK_TABS,
	reportEmptyCopy,
	reportOrigin,
	reportTabCount,
	reportTitle,
	resolvedLine,
	SOURCE_OPTIONS,
} from "../core/reports-desk.ts";
import { ResolveReportDialog } from "../components/ResolveReportDialog.tsx";

/** Props for {@link ReportsDesk}. */
export interface ReportsDeskProps {
	/** The pending queue the server read for this operator (or the dev preview's sample). */
	initial: ReportDeskQueue;
	/** The Dev Context Switcher's sample queue: re-reading it would only meet the database's refusal. */
	preview: boolean;
}

const PANEL_ID = "rdesk-panel";

/**
 * ReportsDesk — `/admin/reports`, the platform operator's review queue (T&S R3, Decision #632). Tabs
 * Pending · Actioned · Dismissed with the server's counts, a filter by source and by detector, one row
 * per report (pending: child_safety first, then oldest first — the database's order). **Review** opens
 * the report in {@link ResolveReportDialog}; a report is never a URL (Decision #88). After a decision the
 * queue is read again so it follows the act (§3 gate 11). Dumb island: `ReportsDeskService` only.
 */
export default function ReportsDesk(props: ReportsDeskProps): JSX.Element {
	const queue = useSignal<ReportDeskQueue>(props.initial);
	const tab = useSignal<ReportDeskTab>(props.initial.status);
	const source = useSignal("");
	const detector = useSignal("");
	const selected = useSignal<ReportDeskItem | null>(null);
	const open = useSignal(false);
	const loading = useSignal(false);
	const failure = useSignal<string | null>(null);
	const said = useSignal<string | null>(null);

	async function read(): Promise<void> {
		if (props.preview || loading.value) return;
		loading.value = true;
		const res = await ReportsDeskService.queue({
			status: tab.value,
			source: (source.value || undefined) as ReportSource | undefined,
			detector: (detector.value || undefined) as ReportDetector | undefined,
		});
		loading.value = false;
		if (!res.ok || !res.data) {
			failure.value = res.message ?? "The queue couldn't be read — please try again.";
			return;
		}
		failure.value = null;
		queue.value = res.data;
	}

	function show(next: ReportDeskTab): void {
		tab.value = next;
		void read();
	}

	function review(item: ReportDeskItem): void {
		selected.value = item;
		open.value = true;
	}

	function resolved(message: string): void {
		open.value = false;
		said.value = message;
		void read();
	}

	const { items, counts } = queue.value;
	const shown = props.preview ? items.filter((i) => i.status === tab.value) : items;
	const empty = reportEmptyCopy(tab.value);
	const now = Date.now();

	return (
		<div class="rdesk">
			<header class="rdesk__head">
				<div class="rdesk__heading">
					<h1 class="rdesk__title">Reports</h1>
					<p class="rdesk__lede">
						People's reports, the screens' findings and copyright notices. Nothing penalises anyone
						until you action it, and the person you penalise is never told who reported them.
					</p>
				</div>
				{props.preview ? null : (
					<Button
						label={loading.value ? "Refreshing…" : "Refresh"}
						severity="secondary"
						variant="text"
						size="sm"
						icon={<Icon name="refresh" />}
						disabled={loading.value}
						onClick={() => void read()}
					/>
				)}
			</header>

			{props.preview
				? (
					<Message severity="info" variant="subtle" size="sm">
						Preview: sample reports from the Dev Context Switcher. A decision on one still goes to
						the database, which refuses it.
					</Message>
				)
				: null}

			{counts.childSafety > 0
				? (
					<Message severity="danger" variant="subtle" size="sm">
						{counts.childSafety === 1
							? "1 child-safety report is waiting. It heads the queue."
							: `${counts.childSafety} child-safety reports are waiting. They head the queue.`}
					</Message>
				)
				: null}

			<div class="rdesk__live" aria-live="polite">
				{said.value
					? (
						<Message
							severity="success"
							variant="subtle"
							size="sm"
							closable
							onClose={() => (said.value = null)}
						>
							{said.value}
						</Message>
					)
					: null}
				{failure.value
					? (
						<Message
							severity="danger"
							variant="subtle"
							size="sm"
							closable
							onClose={() => (failure.value = null)}
						>
							{failure.value}
						</Message>
					)
					: null}
			</div>

			<div class="rdesk__bar">
				<TabMenu
					class="rdesk__tabs"
					aria-label="Report status"
					panelId={PANEL_ID}
					activeIndex={REPORT_DESK_TABS.indexOf(tab.value)}
					onActiveIndexChange={(i) => show(REPORT_DESK_TABS[i])}
					model={REPORT_DESK_TABS.map((t) => ({
						key: t,
						label: REPORT_DESK_TAB_LABEL[t],
						badge: reportTabCount(t, counts),
					}))}
				/>
				<div class="rdesk__filters">
					<Select
						size="sm"
						value={source}
						options={SOURCE_OPTIONS}
						aria-label="Source"
						disabled={props.preview}
						onValueChange={(v: string) => {
							source.value = v;
							void read();
						}}
					/>
					<Select
						size="sm"
						value={detector}
						options={DETECTOR_OPTIONS}
						aria-label="Detector"
						disabled={props.preview}
						onValueChange={(v: string) => {
							detector.value = v;
							void read();
						}}
					/>
				</div>
			</div>

			<div id={PANEL_ID} role="tabpanel" class="rdesk__panel" aria-busy={loading.value}>
				{shown.length === 0
					? (
						<EmptyState
							size="sm"
							icon={<Icon name="shield-check" />}
							title={empty.title}
							description={empty.description}
						/>
					)
					: (
						<ul class="rdesk__list" role="list">
							{shown.map((item) => (
								<li key={item.id} class="rdesk-row">
									<div class="rdesk-row__main">
										{item.reason === "child_safety" && item.status === "pending"
											? (
												<div class="rdesk-row__tags">
													<Tag value="Child safety" severity="danger" variant="subtle" rounded />
												</div>
											)
											: null}
										<p class="rdesk-row__title">{reportTitle(item)}</p>
										<p class="rdesk-row__meta">{reportOrigin(item, now)}</p>
										<p class="rdesk-row__meta">{authorLine(item)} · {recordLine(item)}</p>
										{item.status !== "pending"
											? <p class="rdesk-row__meta">{resolvedLine(item, now)}</p>
											: null}
									</div>
									<Button
										label={item.status === "pending" ? "Review" : "Open"}
										severity="neutral"
										variant="outlined"
										size="sm"
										aria-label={`${item.status === "pending" ? "Review" : "Open"} the report: ${
											reportTitle(item)
										}`}
										onClick={() => review(item)}
									/>
								</li>
							))}
						</ul>
					)}
			</div>

			<ResolveReportDialog
				open={open}
				item={selected.value}
				defaults={queue.value.defaults}
				max={queue.value.max}
				onResolved={resolved}
			/>
		</div>
	);
}
