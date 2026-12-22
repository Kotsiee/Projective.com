import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { MetaLine } from "@projective/ui/display";
import { ConfirmDialog, InlineNotice } from "@projective/ui/feedback";
import { Button, InputText } from "@projective/ui/fields";
import {
	type LicenceToken,
	LIVE_TOKEN_CAP,
	npmrcLines,
	type PurchaseRegistry,
	purchaseTokensHref,
	TOKEN_LABEL_MAX,
} from "@projective/types/catalogue";

/**
 * RegistryAccess — "Install with npm" on a source-code purchase in the purchases view (MARKETPLACE SC9
 * phase 6, Decision #656; architecture/asset-delivery.md §9.3).
 *
 * The package the purchase installs as, its live tokens (name · made · last used, each with Revoke), and
 * a one-line form that makes another. A token's secret is shown once, straight after it is made, as
 * the two `.npmrc` lines that use it, with Copy; Done puts it away for good. Revoke confirms first: a
 * build that installs with that token stops at once. At {@link LIVE_TOKEN_CAP} live tokens the form
 * gives way to a sentence saying why.
 *
 * Dumb: every read and write is `/api/entitlements/[entitlement]/tokens`, whose service decides who may.
 * Rendered only for an active purchase whose files are ready (the purchases view decides).
 */

// #region Props
export interface RegistryAccessProps {
	/** The purchase's `ent-…` slug. */
	entitlement: string;
	/** The product's title, for accessible names. */
	title: string;
	/** What it installs as. */
	registry: PurchaseRegistry;
}
// #endregion

// #region Formatting
function dateLabel(iso: string): string {
	const d = new Date(iso);
	return Number.isNaN(d.getTime())
		? ""
		: d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

interface TokensBody {
	ok?: boolean;
	message?: string;
	data?: { tokens?: LicenceToken[]; token?: LicenceToken; secret?: string };
}

async function readBody(res: Response): Promise<TokensBody> {
	try {
		return await res.json() as TokensBody;
	} catch {
		return {};
	}
}
// #endregion

/** The registry block of one purchase. */
export function RegistryAccess(props: RegistryAccessProps): JSX.Element {
	const href = purchaseTokensHref(props.entitlement);
	const tokens = useSignal<LicenceToken[] | null>(null);
	const loadError = useSignal<string | null>(null);
	const label = useSignal("");
	const making = useSignal(false);
	const formError = useSignal<string | null>(null);
	const fresh = useSignal<{ label: string; lines: string } | null>(null);
	const copied = useSignal<"idle" | "copied" | "failed">("idle");
	const revoking = useSignal<LicenceToken | null>(null);
	const confirming = useSignal(false);
	const headId = `${props.entitlement}-registry`;

	useEffect(() => {
		void (async () => {
			try {
				const res = await fetch(href, { headers: { accept: "application/json" } });
				const body = await readBody(res);
				if (!res.ok) {
					loadError.value = body.message ?? "We couldn't load your tokens just now.";
					return;
				}
				tokens.value = body.data?.tokens ?? [];
			} catch {
				loadError.value = "We couldn't load your tokens just now.";
			}
		})();
	}, [href]);

	async function make(event: Event): Promise<void> {
		event.preventDefault();
		if (making.peek()) return;
		making.value = true;
		formError.value = null;
		try {
			const res = await fetch(href, {
				method: "POST",
				headers: { "content-type": "application/json", accept: "application/json" },
				body: JSON.stringify({ label: label.peek() }),
			});
			const body = await readBody(res);
			const token = body.data?.token;
			const secret = body.data?.secret;
			if (!res.ok || !token || !secret) {
				formError.value = body.message ?? "We couldn't make a token just now.";
				return;
			}
			tokens.value = [token, ...(tokens.peek() ?? [])];
			fresh.value = {
				label: token.label || "Your new token",
				lines: npmrcLines(globalThis.location.origin, secret),
			};
			copied.value = "idle";
			label.value = "";
		} catch {
			formError.value = "We couldn't make a token just now.";
		} finally {
			making.value = false;
		}
	}

	async function copy(): Promise<void> {
		const shown = fresh.peek();
		if (!shown) return;
		try {
			await navigator.clipboard.writeText(shown.lines);
			copied.value = "copied";
		} catch {
			copied.value = "failed";
		}
	}

	function askRevoke(token: LicenceToken): void {
		revoking.value = token;
		confirming.value = true;
	}

	async function revoke(): Promise<void> {
		const token = revoking.peek();
		if (!token) return;
		try {
			const res = await fetch(`${href}/${encodeURIComponent(token.id)}`, {
				method: "DELETE",
				headers: { accept: "application/json" },
			});
			const body = await readBody(res);
			if (!res.ok) {
				loadError.value = body.message ?? "We couldn't revoke that token just now.";
				return;
			}
			tokens.value = (tokens.peek() ?? []).filter((t) => t.id !== token.id);
			loadError.value = null;
		} catch {
			loadError.value = "We couldn't revoke that token just now.";
		} finally {
			revoking.value = null;
		}
	}

	const list = tokens.value;
	const full = list !== null && list.length >= LIVE_TOKEN_CAP;

	return (
		<section class="fh-registry" aria-labelledby={headId}>
			<h3 class="fh-registry__title" id={headId}>Install with npm</h3>
			<MetaLine
				items={[{ text: props.registry.name }, { text: props.registry.version, tabular: true }]}
			/>
			<p class="fh-purchases__note">
				Make a token for each machine that installs it, add the two lines it shows you to that
				machine's <code class="fh-registry__code">.npmrc</code>, then run{" "}
				<code class="fh-registry__code">npm install {props.registry.name}</code>.
			</p>

			{fresh.value && (
				<div class="fh-registry__fresh" role="status">
					<p class="fh-registry__freshnote">
						Copy the lines for “{fresh.value.label}” now. The token won't be shown again.
					</p>
					<pre
						class="fh-registry__snippet"
						tabIndex={0}
						aria-label=".npmrc lines"
					><code>{fresh.value.lines}</code></pre>
					<div class="fh-registry__actions">
						<Button
							label={copied.value === "copied" ? "Copied" : "Copy the lines"}
							reserveLabels={["Copy the lines"]}
							severity="neutral"
							variant="outlined"
							size="sm"
							onClick={copy}
						/>
						<Button
							label="Done"
							severity="secondary"
							variant="text"
							size="sm"
							onClick={() => (fresh.value = null)}
						/>
					</div>
					{copied.value === "failed" && (
						<p class="fh-purchases__note">
							Copying didn't work here. Select the lines and copy them.
						</p>
					)}
				</div>
			)}

			{loadError.value && <InlineNotice text={loadError.value} />}

			{list && list.length > 0 && (
				<ul class="fh-registry__tokens" aria-label={`Tokens for ${props.title}`}>
					{list.map((t) => (
						<li key={t.id} class="fh-registry__token">
							<span class="fh-registry__tokentext">
								<span class="fh-registry__tokenname">{t.label || "Unnamed token"}</span>
								<MetaLine
									as="span"
									size="xs"
									items={[
										`Made ${dateLabel(t.createdAt)}`,
										t.lastUsedAt ? `Last used ${dateLabel(t.lastUsedAt)}` : "Not used yet",
									]}
								/>
							</span>
							<Button
								label="Revoke"
								severity="danger"
								variant="text"
								size="sm"
								aria-label={`Revoke ${t.label || "unnamed token"}`}
								onClick={() => askRevoke(t)}
							/>
						</li>
					))}
				</ul>
			)}

			{list !== null && (full
				? (
					<p class="fh-purchases__note">
						This purchase holds {LIVE_TOKEN_CAP}{" "}
						tokens, the most it can. Revoke one to make another.
					</p>
				)
				: (
					<form class="fh-registry__form" onSubmit={make}>
						<span class="fh-registry__field">
							<InputText
								value={label}
								maxLength={TOKEN_LABEL_MAX}
								placeholder="Name it after the machine, e.g. CI runner"
								size="sm"
								fluid
								autoComplete="off"
								aria-label={`Name for a new token for ${props.title}`}
								onValueChange={(v) => (label.value = v)}
							/>
						</span>
						<Button
							type="submit"
							label="Make a token"
							severity="neutral"
							variant="outlined"
							size="sm"
							loading={making.value}
						/>
					</form>
				))}
			{formError.value && <InlineNotice text={formError.value} />}

			<ConfirmDialog
				visible={confirming}
				header={`Revoke “${revoking.value?.label || "this token"}”?`}
				message="Anything that installs with it stops working at once. You can make another token afterwards."
				acceptLabel="Revoke"
				rejectLabel="Keep"
				acceptSeverity="danger"
				onAccept={revoke}
				onReject={() => (revoking.value = null)}
			/>
		</section>
	);
}
