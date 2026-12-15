import type { JSX } from "preact";
import { signal, useSignal } from "@preact/signals";
import "../styles/setup-live-panel.css";
import { Drawer } from "@projective/ui/feedback";
import { type Option, SelectButton } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { MoneyView } from "@projective/ui/display/money";
import { clientFeeRule } from "@projective/types/finance/fee-label";
import { useMediaQuery } from "@projective/ui/navigation";
import {
	CONTEXT_PANEL_INFLOW_QUERY,
	contextDrawerOpen,
} from "@web/features/shell/core/context-panel-state.ts";
import type { ProjectSetup } from "../types/projects-types.ts";
import { setupDraft } from "../core/setup-store.ts";
import { contractLabelOf, ESCROW_GOVERNS_NOTE } from "../core/contract-terms.ts";
import { ContractPreviewDialog } from "../components/setup/ContractPreviewDialog.tsx";
import {
	commissionLabel,
	commissionWords,
	type EscrowPreview,
	escrowPreviewOf,
	fundingLine,
	LIVE_PANEL_ID,
	type PreviewSide,
	type PreviewStage,
	visibilityLabel,
} from "../core/escrow-preview-model.ts";

/**
 * SetupLivePanel — the owner's live escrow preview on `/projects/[slug]/details`, registered in the
 * middle-nav frame's right panel (Decision #129) by `projectPanelFor`. From 1280px it docks beside the
 * form and the header band's panel button opens and closes it (the shell's one remembered choice);
 * below that the same body slides over in a drawer, opened from the same button.
 *
 * It reads the setup draft the body island edits, so every keystroke in the form redraws it: the
 * engagement's identity, each stage in execution order with when its money is held, and what the
 * payee is released. The figures are `escrow-preview-model.ts`'s, which is finance-model.md's
 * arithmetic: the client's side is the price with their service fee in it, broken out beneath; the
 * payee's is the price, the commission a freelancer new to this client pays on it, and what they
 * receive. A team's internal split is the team's own rule, so this panel states that it applies and
 * never invents one.
 *
 * It is a view, not a second form: nothing here edits the configuration. The Client ⇄ Freelancer
 * switch changes only which side of the money is drawn, and View terms opens the agreement preview
 * (Decision #671), the same summary the Contract section's Preview opens, over this island's own
 * dialog. From the drawer it first lets the drawer leave and parks focus on the header band's panel
 * button, so the dialog has a live element to return focus to when it closes.
 */

// #region State
/** Which side of the money is drawn. Module-level so the docked panel and the drawer agree. */
const side = signal<PreviewSide>("buyer");

const SIDE_OPTIONS: Option[] = [
	{ value: "buyer", label: "Client" },
	{ value: "earner", label: "Freelancer" },
];
// #endregion

// #region Formatting
/** A stored `YYYY-MM-DD` delivery date as "12 Jan 2027". Fixed locale, so SSR and client agree. */
function dateLabel(value: string): string {
	const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
	if (Number.isNaN(date.getTime())) return value;
	return date.toLocaleDateString("en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
		timeZone: "UTC",
	});
}

/** The figure, or the quiet prompt an unpriced amount shows instead of a zero. */
function Figure(
	{ minor, currency, size = "body", tone }: {
		minor: number | null;
		currency: string;
		size?: "figure" | "key" | "body" | "micro";
		tone?: "fee" | "muted";
	},
): JSX.Element {
	if (minor === null) return <span class="psu-live__unpriced">Not priced yet</span>;
	return <MoneyView minor={minor} currency={currency} exact size={size} tone={tone} />;
}
// #endregion

// #region Sections
/** The engagement as the panel knows it: name, type · currency · visibility, and its total. */
function Snapshot({ preview, view }: { preview: EscrowPreview; view: PreviewSide }): JSX.Element {
	const meta = [
		preview.typeLabel ?? (preview.session ? "Sessions" : null),
		preview.currency,
		visibilityLabel(preview.visibility),
	].filter(Boolean).join(" · ");
	const buyer = view === "buyer";
	const caption = preview.perTicket
		? (buyer ? "Per ticket, across every stage" : "Net per ticket, after commission")
		: (buyer ? "Total across every stage" : "Net across every stage, after commission");

	return (
		<div class="psu-live__snapshot">
			<p class="psu-live__title" data-empty={preview.title === "" || undefined}>
				{preview.title || "Untitled project"}
			</p>
			<p class="psu-live__meta">{meta}</p>
			<div class="psu-live__total">
				<span class="psu-live__label">{caption}</span>
				{(buyer ? preview.totalCents : preview.netTotalCents) === null
					? (
						<span class="psu-live__prompt">
							Price {preview.staged ? "a stage" : "the project"} to see the total.
						</span>
					)
					: (
						<Figure
							minor={buyer ? preview.totalCents : preview.netTotalCents}
							currency={preview.currency}
							size="figure"
						/>
					)}
				{buyer && <FeeInside minor={preview.clientFeeTotalCents} currency={preview.currency} />}
			</div>
		</div>
	);
}

/** One stage on the rail: its name, when its money is held, and the figures for the side shown. */
function Step(
	{ stage, preview, view }: { stage: PreviewStage; preview: EscrowPreview; view: PreviewSide },
): JSX.Element {
	const meta = [
		fundingLine(stage),
		stage.alongside !== null ? `Runs alongside stage ${stage.alongside}` : null,
		stage.deliveryDate ? `Due ${dateLabel(stage.deliveryDate)}` : null,
	].filter(Boolean).join(" · ");

	return (
		<li class="psu-live-step" data-funding={stage.funding}>
			<span class="psu-live-step__marker" aria-hidden="true">{stage.position}</span>
			<div class="psu-live-step__body">
				<div class="psu-live-step__head">
					<span class="psu-live-step__name" data-empty={stage.name === "" || undefined}>
						{stage.name || `Untitled stage ${stage.position}`}
					</span>
					<span class="psu-live-step__figure">
						<Figure
							minor={view === "buyer" ? stage.buyerCents : stage.netCents}
							currency={preview.currency}
						/>
					</span>
				</div>
				<p class="psu-live-step__meta">{meta}</p>
				{view === "buyer" && <FeeInside minor={stage.clientFeeCents} currency={preview.currency} />}
				{stage.belowMinimum && <p class="psu-live-step__meta">{stage.belowMinimum}</p>}
				{view === "earner" && stage.priceCents !== null && (
					<p class="psu-live-step__breakdown">
						<MoneyView minor={stage.priceCents} currency={preview.currency} exact size="micro" />
						<span aria-hidden="true">−</span>
						<span class="ui-visually-hidden">less</span>
						<MoneyView
							minor={stage.feeCents ?? 0}
							currency={preview.currency}
							exact
							size="micro"
							tone="fee"
						/>
						<span>{commissionLabel(stage.feeBp)}</span>
					</p>
				)}
			</div>
		</li>
	);
}

/** The client's service fee inside the figure above it; nothing while there is none to state. */
function FeeInside(
	{ minor, currency }: { minor: number | null; currency: string },
): JSX.Element | null {
	if (minor === null || minor <= 0) return null;
	return (
		<p class="psu-live-step__breakdown">
			<span>includes</span>
			<MoneyView minor={minor} currency={currency} exact size="micro" tone="fee" />
			<span>service fee</span>
		</p>
	);
}

/** What must be held for work to start, or what the payee is released, under the rail. */
function StartLine({ preview, view }: { preview: EscrowPreview; view: PreviewSide }): JSX.Element {
	if (view === "buyer") {
		return (
			<div class="psu-live__start">
				<div class="psu-live__start-row">
					<span class="psu-live__label">Held before work starts</span>
					<Figure minor={preview.startCents} currency={preview.currency} size="key" />
				</div>
				<FeeInside minor={preview.startClientFeeCents} currency={preview.currency} />
				<p class="psu-live__note">
					The service fee is{" "}
					{clientFeeRule(preview.currency)}. Card processing is covered by Projective.
				</p>
			</div>
		);
	}
	return (
		<div class="psu-live__start">
			<div class="psu-live__start-row">
				<span class="psu-live__label">Released for the first stage</span>
				<Figure minor={preview.startNetCents} currency={preview.currency} size="key" />
			</div>
			<p class="psu-live__note">
				Each stage is released when its work is approved, less commission:{" "}
				{commissionWords(preview.currency, "the same client releases")}. Shown for a freelancer new
				to this client, taking every stage in order.
			</p>
		</div>
	);
}

/** Which agreement governs the work, as the panel's contract line words it. */
interface ContractLine {
	label: string;
	addendum: boolean;
	custom: boolean;
}

/** The protections the engagement runs under, each one line, hairline-separated. */
function Protections(
	{ preview, view, contract, onViewTerms }: {
		preview: EscrowPreview;
		view: PreviewSide;
		contract: ContractLine;
		onViewTerms: () => void;
	},
): JSX.Element {
	return (
		<ul class="psu-live__protections" aria-label="Built-in protection">
			<li class="psu-live-guard">
				<span class="psu-live-guard__icon" aria-hidden="true">
					<Icon name="seal-check" size="sm" />
				</span>
				<p class="psu-live-guard__text">
					<strong class="psu-live-guard__name">{contract.label}</strong>
					{contract.addendum ? " + Custom addendum." : "."}{" "}
					{contract.custom ? `${ESCROW_GOVERNS_NOTE} ` : ""}
					<button type="button" class="psu-live-guard__action" onClick={onViewTerms}>
						View terms
					</button>
				</p>
			</li>
			<li class="psu-live-guard">
				<span class="psu-live-guard__icon" aria-hidden="true">
					<Icon name="lock" size="sm" />
				</span>
				<p class="psu-live-guard__text">
					<strong class="psu-live-guard__name">No hold, no work.</strong>{" "}
					Nobody starts a stage until its money is held in escrow.
				</p>
			</li>
			{preview.session
				? (
					<li class="psu-live-guard">
						<span class="psu-live-guard__icon" aria-hidden="true">
							<Icon name="calendar" size="sm" />
						</span>
						<p class="psu-live-guard__text">
							<strong class="psu-live-guard__name">Sessions.</strong>{" "}
							Each sitting is held when its slot is confirmed and released after a 24-hour review
							window.
						</p>
					</li>
				)
				: (
					<li class="psu-live-guard">
						<span class="psu-live-guard__icon" aria-hidden="true">
							<Icon name="shield" size="sm" />
						</span>
						<p class="psu-live-guard__text">
							<strong class="psu-live-guard__name">Fair Exit.</strong>{" "}
							If a stage ends early, the split follows the time spent: under 25% is refunded in
							full, 25–75% is split in half, past 75% or on delivery is paid in full. Either side
							can contest within 48 hours.
						</p>
					</li>
				)}
			{view === "earner" && (
				<li class="psu-live-guard">
					<span class="psu-live-guard__icon" aria-hidden="true">
						<Icon name="members" size="sm" />
					</span>
					<p class="psu-live-guard__text">
						<strong class="psu-live-guard__name">Team splits.</strong>{" "}
						A team is paid as one payee and divides its net by its own split rule.
					</p>
				</li>
			)}
		</ul>
	);
}
// #endregion

// #region Island
/** Props for {@link SetupLivePanel}. */
export interface SetupLivePanelProps {
	/** The server-resolved configuration; the live draft supersedes it once the form has hydrated. */
	setup: ProjectSetup;
}

/** The live escrow preview, docked from 1280px and in a drawer below. */
export default function SetupLivePanel({ setup }: SetupLivePanelProps): JSX.Element {
	const inflow = useMediaQuery(CONTEXT_PANEL_INFLOW_QUERY);
	const current = setupDraft.value ?? setup;
	const preview = escrowPreviewOf(current);
	const view = side.value;
	const termsOpen = useSignal(false);
	const { label, addendum } = contractLabelOf(current.rules);
	const contract: ContractLine = {
		label,
		addendum,
		custom: current.rules.contractSource === "custom",
	};

	/**
	 * Open the agreement preview. From the drawer, a dialog stacked over it would be dismissed with it
	 * (outside-pointer dismissal is not gated on the top layer), and one opened while the drawer is
	 * still leaving captures a button about to vanish as its return target. So close the drawer, wait
	 * for it to leave the DOM, park focus on the band's panel button, then open.
	 */
	const viewTerms = (scope: "docked" | "drawer") => {
		if (scope === "docked") {
			termsOpen.value = true;
			return;
		}
		contextDrawerOpen.value = false;
		const started = Date.now();
		const wait = () => {
			const leaving = document.querySelector(".psu-live-drawer");
			if (leaving && Date.now() - started < 1000) {
				setTimeout(wait, 40);
				return;
			}
			document.querySelector<HTMLElement>(".psu-panel-toggle")?.focus();
			termsOpen.value = true;
		};
		setTimeout(wait, 40);
	};

	const body = (scope: string) => (
		<div class="psu-live">
			<div class="psu-live__head">
				{/* The drawer's own header already names it; the caption would say it twice. */}
				{scope === "docked" && <span class="psu-live__caption">Live preview</span>}
				<SelectButton
					options={SIDE_OPTIONS}
					value={side}
					onValueChange={(v: string | string[]) => (side.value = v as PreviewSide)}
					aria-label="Show the money as the"
					size="sm"
				/>
			</div>
			<Snapshot preview={preview} view={view} />
			<section class="psu-live__timeline" aria-labelledby={`${scope}-psu-live-stages`}>
				<h2 class="psu-live__section" id={`${scope}-psu-live-stages`}>
					{preview.staged ? "Stages and escrow" : "Escrow"}
				</h2>
				<ol class="psu-live-rail">
					{preview.stages.map((stage) => (
						<Step key={stage.id} stage={stage} preview={preview} view={view} />
					))}
				</ol>
				{preview.stages.length === 0
					? <p class="psu-live__prompt">Add a stage to see when its money is held.</p>
					: <StartLine preview={preview} view={view} />}
			</section>
			<Protections
				preview={preview}
				view={view}
				contract={contract}
				onViewTerms={() => viewTerms(scope === "drawer" ? "drawer" : "docked")}
			/>
		</div>
	);

	return (
		<>
			<aside id={LIVE_PANEL_ID} class="psu-live-panel" aria-label="Live preview">
				{body("docked")}
			</aside>
			{!inflow && (
				<Drawer
					visible={contextDrawerOpen}
					position="right"
					header="Live preview"
					size="min(24rem, 100vw)"
					class="psu-live-drawer"
				>
					{body("drawer")}
				</Drawer>
			)}
			<ContractPreviewDialog open={termsOpen} setup={current} />
		</>
	);
}
// #endregion
