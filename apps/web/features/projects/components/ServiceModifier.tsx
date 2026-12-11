import type { JSX } from "preact";
import { Select } from "@projective/ui/fields";
import type { ServiceOption } from "../types/projects-types.ts";

/**
 * ServiceModifier — the sleek, permanent, low-contrast dropdown line that appears immediately below
 * the search layout while the **Services** tab is active. It lets a freelancer/team instantly switch
 * between "All services" and a single service's client queue (narrowing the feed to the clients
 * engaged through one service product). It is the package `Select` in its bare register, so the
 * listbox's keyboard model (arrows, Home/End, typeahead, Escape back to the trigger) and its outside
 * click are the package's; each service's client count is its option's second line.
 */

/** The "All services" option's value; the host's own value for it is `""`. */
const ALL = "all";

export interface ServiceModifierProps {
	services: readonly ServiceOption[];
	/** The active service id, or `""` for all services. */
	value: string;
	onSelect: (serviceId: string) => void;
}

export function ServiceModifier({ services, value, onSelect }: ServiceModifierProps): JSX.Element {
	const options = [
		{ value: ALL, label: "All services" },
		...services.map((svc) => ({
			value: svc.id,
			label: svc.name,
			description: `${svc.clientCount} ${svc.clientCount === 1 ? "client" : "clients"}`,
		})),
	];

	return (
		<div class="proj-modifier">
			<span class="proj-modifier__lead">Showing</span>
			<Select
				class="ui-field--bare proj-modifier__select"
				size="sm"
				aria-label="Service queue"
				options={options}
				value={value || ALL}
				panelWidth="auto"
				onValueChange={(next) => onSelect(next === ALL ? "" : next)}
			/>
		</div>
	);
}
