import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import { useSignal } from "@preact/signals";
import type { AccountLifecycle, DataExportState, DateFormat, UserEmail } from "@projective/types/org";
import type { SettingsSectionDataOf } from "@projective/types/settings";
import { readDevSeam, subscribeDevSeam } from "@web/utils/dev-seam.ts";
import { SectionHead } from "../SettingsParts.tsx";
import { sectionMeta } from "../../core/settings-registry.ts";
import {
	type AccountSimulation,
	type ErasureCheckSimulation,
	simulatedAccountData,
	simulatedErasureCheck,
} from "../../core/account-simulation.ts";
import { type DataExportSimulation, simulatedDataExport } from "../../core/data-export-model.ts";
import { IdentityBlock } from "./account/IdentityBlock.tsx";
import { HandleBlock } from "./account/HandleBlock.tsx";
import { AccountTypeBlock } from "./account/AccountTypeBlock.tsx";
import { EmailsBlock } from "./account/EmailsBlock.tsx";
import { PasswordBlock } from "./account/PasswordBlock.tsx";
import { TwoStepBlock } from "./account/TwoStepBlock.tsx";
import { ConnectedAccountsBlock } from "./account/ConnectedAccountsBlock.tsx";
import { DataExportBlock } from "./account/DataExportBlock.tsx";
import { DeleteAccountBlock } from "./account/DeleteAccountBlock.tsx";

// #region Stylesheet carrier
import "../../styles/settings-account.css";
// #endregion

/**
 * Settings → Account (Decisions #151, #156): the legal identity (read here), the @handle and its
 * change policy, freelancer or client, the email addresses, the password, two-step verification
 * (Decision #612), the providers the person signs in with, and deleting the account. Each block owns its own writes; the section shares the
 * two pieces of state more than one block reads — the addresses (the password reset goes to the
 * sign-in one) and the lifecycle (the account type and the deletion both change it).
 *
 * The dev `accountLifecycle` axis substitutes the handle policy or the lifecycle, the dev
 * `erasureCheck` axis how the erasure asks the person to confirm it is them (Decision #743), and the
 * dev `dataExport` axis the data export's state (Decision #450); the blocks remount per position, so
 * each one re-seeds from what it is given.
 */

export interface AccountSectionProps {
	data: SettingsSectionDataOf<"account">;
	locale: string;
	dateFormat: DateFormat | null;
	/** A restricted (13–17) account: the account type says what is locked and offers no upgrade. */
	restricted: boolean;
}

export function AccountSection(props: AccountSectionProps): JSX.Element {
	const meta = sectionMeta("account");
	const simulation = useSignal<AccountSimulation>("auto");
	const exportSimulation = useSignal<DataExportSimulation>("auto");
	const erasureSimulation = useSignal<ErasureCheckSimulation>("auto");

	useEffect(() => {
		const apply = () => {
			const seam = readDevSeam();
			simulation.value = seam?.accountLifecycle ?? "auto";
			exportSimulation.value = seam?.dataExport ?? "auto";
			erasureSimulation.value = seam?.erasureCheck ?? "auto";
		};
		apply();
		return subscribeDevSeam(apply);
	}, []);

	const now = new Date();
	const account = simulatedErasureCheck(
		erasureSimulation.value,
		simulatedAccountData(simulation.value, props.data, now),
	);
	const data = {
		...account,
		dataExport: simulatedDataExport(exportSimulation.value, account.dataExport, now),
	};

	return (
		<div class="stg-section">
			<SectionHead title={meta.label} description={meta.description} />
			<AccountBlocks
				key={`${simulation.value}:${erasureSimulation.value}:${exportSimulation.value}`}
				data={data}
				locale={props.locale}
				dateFormat={props.dateFormat}
				restricted={props.restricted}
			/>
		</div>
	);
}

function AccountBlocks(props: AccountSectionProps): JSX.Element {
	const emails = useSignal<UserEmail[] | null>(props.data.emails);
	const lifecycle = useSignal<AccountLifecycle | null>(props.data.lifecycle);
	const dataExport = useSignal<DataExportState | null>(props.data.dataExport);
	const signIn = emails.value?.find((e) => e.isSignIn)?.email ?? null;

	return (
		<>
			<IdentityBlock
				identity={props.data.identity}
				locale={props.locale}
				dateFormat={props.dateFormat}
			/>
			<HandleBlock policy={props.data.handlePolicy} locale={props.locale} />
			<AccountTypeBlock lifecycle={lifecycle} locale={props.locale} restricted={props.restricted} />
			<EmailsBlock emails={emails} />
			<PasswordBlock signIn={signIn} />
			<TwoStepBlock state={props.data.twoStep ?? null} locale={props.locale} />
			<ConnectedAccountsBlock connected={props.data.connected} />
			<DataExportBlock dataExport={dataExport} locale={props.locale} />
			<DeleteAccountBlock lifecycle={lifecycle} locale={props.locale} />
		</>
	);
}
