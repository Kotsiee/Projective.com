import type { JSX } from "preact";
import type { Signal } from "@preact/signals";
import { Icon, type IconName } from "@projective/ui/icons";
import { Button } from "@projective/ui/fields";
import {
	LaneEmpty,
	type MiddleLanePrimaryAction,
	type MiddleLaneSecondaryAction,
	type MiddleLaneSettingsAction,
	type MiddleLaneTabs,
} from "@projective/ui/navigation";
import {
	DEFAULT_PROJECT_PARAMS,
	serializeProjectParams,
} from "@features/projects/core/projects-state.ts";
import { openSettings } from "@features/settings/core/settings-bridge.ts";
import { CONSOLE_CANVAS_ID } from "../core/catalogue-model.ts";
import { openCreate } from "../core/console-store.ts";
import { type CatalogueKind, consoleHref, type ConsoleView } from "../types/catalogue-types.ts";

/**
 * What the `/catalogue*` lane hands the shared `MiddleLane` (Decisions #782, #785): the console's four
 * views as its tabs, its three footer actions, and the words for a catalogue with nothing to list.
 */

// #region Tabs
/** The console's views, in order: the lane's tabs, and the header band's where there is no lane. */
export const CATALOGUE_VIEWS: readonly { key: ConsoleView; label: string; icon: IconName }[] = [
	{ key: "listings", label: "Listings", icon: "list" },
	{ key: "analytics", label: "Analytics", icon: "analytics" },
	{ key: "clients", label: "Clients", icon: "members" },
	{ key: "promotions", label: "Promotions", icon: "tag" },
];

/**
 * The views as the lane's tabs. On the console they switch the page's canvas in place; beside an open
 * listing, where there is no canvas to switch, each is a link to the console on that view.
 */
export function catalogueTabs(
	view: ConsoleView,
	onSelect?: (view: ConsoleView) => void,
): MiddleLaneTabs<ConsoleView> {
	const base = { label: "Catalogue views", activeKey: view };
	return onSelect
		? {
			...base,
			items: CATALOGUE_VIEWS.map((v) => ({ ...v, icon: <Icon name={v.icon} /> })),
			onSelect,
			controls: CONSOLE_CANVAS_ID,
		}
		: {
			...base,
			items: CATALOGUE_VIEWS.map((v) => ({
				...v,
				icon: <Icon name={v.icon} />,
				href: consoleHref({ view: v.key }),
			})),
		};
}
// #endregion

// #region Footer actions
const CREATE_KINDS: readonly { kind: CatalogueKind; label: string; icon: IconName }[] = [
	{ kind: "product", label: "New product", icon: "box" },
	{ kind: "service", label: "New service", icon: "service" },
];

/** New listing: a menu of the two kinds, each opening the app's one New listing modal on that kind. */
export function newListing(open: Signal<boolean>): MiddleLanePrimaryAction {
	return {
		label: "New listing",
		shortLabel: "New",
		menu: {
			open,
			items: CREATE_KINDS.map(({ kind, label, icon }) => ({
				key: kind,
				label,
				icon: <Icon name={icon} size="md" />,
				onSelect: () => openCreate(kind),
			})),
		},
	};
}

/**
 * Orders of a listing arrive as engagements, so they are answered in the Services side of `/projects`,
 * held here to the ones still waiting on the seller.
 */
const SERVICE_REQUESTS_HREF = serializeProjectParams({
	...DEFAULT_PROJECT_PARAMS,
	view: "engagements",
	requests: ["service_request"],
});

/** Requests and orders waiting on the seller. */
export function serviceRequests(): MiddleLaneSecondaryAction {
	return {
		label: "Requests and orders",
		icon: <Icon name="inbox" />,
		href: SERVICE_REQUESTS_HREF,
	};
}

/** What a seller must have in place before a sale can pay out. */
export function sellerSettings(): MiddleLaneSettingsAction {
	return { label: "Payout settings", onClick: () => openSettings("verification", "payouts") };
}
// #endregion

// #region Nothing to list
/** Props for {@link ListingsEmpty}. */
export interface ListingsEmptyProps {
	/** A search or a filter is on. */
	narrowed: boolean;
	onClear: () => void;
}

/** No listing to show, in words that say why. The canvas beside it carries the way to make the first. */
export function ListingsEmpty({ narrowed, onClear }: ListingsEmptyProps): JSX.Element {
	return narrowed
		? (
			<LaneEmpty
				icon={<Icon name="search" />}
				title="No listings match"
				note="Nothing matches the search and filters you have set."
				actions={quietAction("Clear filters", onClear)}
			/>
		)
		: (
			<LaneEmpty
				icon={<Icon name="catalogue" />}
				title="No listings yet"
				note="Products and services you sell appear here."
			/>
		);
}

/** Your listings could not be read: the reason and a retry, never a claim that there are none. */
export function ListingsFailure(
	{ message, onRetry }: { message: string; onRetry: () => void },
): JSX.Element {
	return (
		<div class="cat-lane__failure" role="alert">
			<LaneEmpty
				icon={<Icon name="refresh" />}
				title="Listings didn't load"
				note={message}
				actions={quietAction("Try again", onRetry)}
			/>
		</div>
	);
}

function quietAction(label: string, onClick: () => void): JSX.Element {
	return (
		<Button size="sm" variant="outlined" severity="secondary" label={label} onClick={onClick} />
	);
}
// #endregion
