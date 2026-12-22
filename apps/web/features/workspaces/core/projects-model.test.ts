import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import type { ProposalAllowanceStatus } from "@projective/types/finance";
import type { SentApplication } from "@projective/types/projects";
import type { WorkspaceStatus } from "@projective/types/workspace";
import {
	ALLOWANCE_UNAVAILABLE,
	allowanceBand,
	BAND_ARCHIVED_NOTICE,
	BAND_ASK_A_LEAD,
	BAND_DRAFT_NOTICE,
	BAND_TOO_SMALL_NOTICE,
	bandFilledCount,
	bandGate,
	bandGated,
	focusAfterWithdraw,
	proposalsSummary,
	teamProposals,
	ticketsCell,
	ticketsInHand,
	utcDayMonth,
	utcWeekday,
	withdrawConfirmMessage,
} from "./projects-model.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

/**
 * A team console's Projects module (Teams work order C5): the allowance band's gate — exactly one
 * filled control or none, whatever the team's status, head-count and the viewer's `bind_seat` — its
 * meter, and the team's pending proposals with Withdraw only where the server allows it; then the
 * Projects screen itself (Decision #724), read as source.
 */

// #region Fixtures
const SETTINGS = "/teams/north-loop/settings";
const TEAM = "6a4f2d0e-0c5b-4c11-9a52-1f3b7c9d0e21";

function status(overrides: Partial<ProposalAllowanceStatus> = {}): ProposalAllowanceStatus {
	return {
		subjectType: "team",
		subjectId: TEAM,
		weeklyGranted: 50,
		weeklyConsumed: 12,
		weeklyRemaining: 38,
		weeklyResetsAt: "2026-10-19T00:00:00.000Z",
		bufferUnits: 9,
		bufferCap: 12,
		bufferDrip: 3,
		bufferWindowHours: 10,
		nextBufferRefillAt: "2026-10-18T18:00:00.000Z",
		canApply: true,
		enforced: false,
		planCode: "team_free",
		planLabel: "Free",
		planTier: "free",
		upgrade: null,
		standingLevel: 1,
		standingBonus: 0,
		teamStatus: "active",
		teamMemberCount: 3,
		canBindSeat: true,
		serverNow: "2026-10-18T09:00:00.000Z",
		...overrides,
	};
}

function sent(overrides: Partial<SentApplication> = {}): SentApplication {
	return {
		id: "app-1",
		status: "pending",
		applicantType: "team",
		teamId: TEAM,
		teamName: "North Loop",
		canWithdraw: true,
		projectSlug: "prj-abc123",
		projectTitle: "Checkout rebuild",
		stageSlug: "stg-def456",
		stageName: "Discovery",
		roleTitle: null,
		createdAt: "2026-10-12T10:00:00.000Z",
		...overrides,
	};
}
// #endregion

// #region The band's gate — the acceptance
const STATUSES: readonly (WorkspaceStatus | null)[] = ["draft", "active", "archived", null];
const HEADCOUNTS: readonly (number | null)[] = [0, 1, 2, 3, null];
const BIND: readonly (boolean | null)[] = [true, false, null];
const FLAGS = [true, false] as const;

test("band gate: exactly one filled control or none, per (status, members, bind_seat)", () => {
	for (const s of STATUSES) {
		for (const members of HEADCOUNTS) {
			for (const canBindSeat of BIND) {
				for (const canInvite of FLAGS) {
					for (const canOpenSettings of FLAGS) {
						for (const canRestore of FLAGS) {
							const gate = bandGate({
								status: s,
								members,
								canBindSeat,
								canInvite,
								canOpenSettings,
								canRestore,
								settingsHref: SETTINGS,
							});
							const at = JSON.stringify({
								s,
								members,
								canBindSeat,
								canInvite,
								canOpenSettings,
								canRestore,
							});
							const filled = bandFilledCount(gate);
							assert(filled === 0 || filled === 1, `${filled} filled controls at ${at}`);
							// The one fill is Invite member: a team under two members that is not archived (an
							// archived team takes no invitation), to an inviter — draft or published alike.
							const expectFill = s !== "archived" && members !== null && members < 2 &&
								canInvite;
							assertStrictEquals(filled, expectFill ? 1 : 0, at);
							for (const { action } of gate.items) {
								if (!action) continue;
								if (action.filled) {
									assertEquals(action, {
										key: "invite",
										tier: 2,
										filled: true,
										label: "Invite member",
									});
								}
								// A control never appears for a viewer who could not use it.
								if (action.key === "settings") {
									assert(canOpenSettings, at);
									if (s === "archived") assert(canRestore, at);
								}
								if (action.key === "invite") assert(canInvite, at);
							}
							// Every condition that holds is its own line, in the door's order.
							const expected = s === "archived" ? ["team_not_active"] : [
								...(s === "draft" ? ["team_not_active"] : []),
								...(members !== null && members < 2 ? ["team_too_small"] : []),
							];
							assertEquals(gate.items.map((item) => item.reason), expected, at);
							// The viewer's note is its own condition — except on an archived team, which
							// nobody applies for until it is restored.
							assertStrictEquals(
								gate.viewerNote,
								canBindSeat === false && s !== "archived" ? BAND_ASK_A_LEAD : null,
								at,
							);
							assertStrictEquals(bandGated(gate), expected.length > 0 || gate.viewerNote !== null);
						}
					}
				}
			}
		}
	}
});

test("band gate: an unpublished team — publish it, a tier-4 link to Settings", () => {
	const input = {
		members: 3,
		canBindSeat: true,
		canInvite: true,
		canOpenSettings: true,
		canRestore: false,
		settingsHref: SETTINGS,
	};
	const draft = bandGate({ ...input, status: "draft" });
	assertEquals(draft.items, [{
		reason: "team_not_active",
		notice: BAND_DRAFT_NOTICE,
		action: { key: "settings", tier: 4, filled: false, label: "Open settings", href: SETTINGS },
	}]);
	assertStrictEquals(BAND_DRAFT_NOTICE, "Publish the team to send proposals.");
	// Somebody who may not open Settings is told, and offered nothing that would only refuse.
	assertStrictEquals(
		bandGate({ ...input, status: "draft", canOpenSettings: false }).items[0].action,
		null,
	);
});

test("band gate: a new draft team of one is told both — publish it AND invite a member", () => {
	const gate = bandGate({
		status: "draft",
		members: 1,
		canBindSeat: true,
		canInvite: true,
		canOpenSettings: true,
		canRestore: true,
		settingsHref: SETTINGS,
	});
	assertEquals(gate.items.map((item) => [item.reason, item.notice, item.action?.key ?? null]), [
		["team_not_active", BAND_DRAFT_NOTICE, "settings"],
		["team_too_small", BAND_TOO_SMALL_NOTICE, "invite"],
	]);
	// Still one fill: the Settings link is tier-4 outlined, Invite member the band's one filled control.
	assertStrictEquals(bandFilledCount(gate), 1);
	assertStrictEquals(gate.viewerNote, null);
});

test("band gate: an archived team — restore it; the link only for a viewer who may restore", () => {
	const input = {
		status: "archived" as const,
		members: 1,
		canBindSeat: false,
		canInvite: true,
		canOpenSettings: true,
		settingsHref: SETTINGS,
	};
	// The owner (manage_settings + archive_entity): the sentence and the way to Settings.
	assertEquals(bandGate({ ...input, canRestore: true }), {
		items: [{
			reason: "team_not_active",
			notice: BAND_ARCHIVED_NOTICE,
			action: { key: "settings", tier: 4, filled: false, label: "Open settings", href: SETTINGS },
		}],
		viewerNote: null,
	});
	// An admin holds manage_settings but not archive_entity: org.set_workspace_status would refuse the
	// restore, so the band says it and sends them nowhere.
	assertEquals(bandGate({ ...input, canRestore: false }).items[0].action, null);
	// archive_entity without Settings access: no link to a module that would not open.
	assertEquals(
		bandGate({ ...input, canRestore: true, canOpenSettings: false }).items[0].action,
		null,
	);
	// No Invite member on an archived team — org.invite_workspace_member refuses one.
	assertStrictEquals(bandFilledCount(bandGate({ ...input, canRestore: true })), 0);
});

test("band gate: under two members — the sentence and Invite member, for an inviter only", () => {
	const input = {
		status: "active" as const,
		canBindSeat: true,
		canOpenSettings: true,
		canRestore: true,
		settingsHref: SETTINGS,
	};
	const solo = bandGate({ ...input, members: 1, canInvite: true });
	assertEquals(solo.items.map((item) => item.reason), ["team_too_small"]);
	assertStrictEquals(solo.items[0].notice, BAND_TOO_SMALL_NOTICE);
	assertStrictEquals(solo.items[0].action?.key, "invite");
	assertStrictEquals(bandGate({ ...input, members: 1, canInvite: false }).items[0].action, null);
	assertEquals(bandGate({ ...input, members: 2, canInvite: true }).items, []);
});

test("band gate: a viewer without bind_seat is told as Meta, never offered a control", () => {
	const input = {
		members: 3,
		canInvite: true,
		canOpenSettings: false,
		canRestore: false,
		settingsHref: SETTINGS,
	};
	const gate = bandGate({ ...input, status: "active", canBindSeat: false });
	assertEquals(gate, { items: [], viewerNote: BAND_ASK_A_LEAD });
	assertStrictEquals(BAND_ASK_A_LEAD, "Ask a lead to apply for the team");
	// On a draft team it rides beside the publish line: once published, a lead still applies.
	const draft = bandGate({ ...input, status: "draft", canBindSeat: false });
	assertEquals(draft.items.map((item) => item.reason), ["team_not_active"]);
	assertStrictEquals(draft.viewerNote, BAND_ASK_A_LEAD);
	// A lead — or a read that did not say — gets no note.
	for (const canBindSeat of [true, null]) {
		assertStrictEquals(bandGate({ ...input, status: "active", canBindSeat }).viewerNote, null);
	}
});
// #endregion

// #region The band's meter
/** The viewer's rights for a band read — an owner's by default. */
const OWNER_RIGHTS = {
	canInvite: true,
	canOpenSettings: true,
	canRestore: true,
	settingsHref: SETTINGS,
};
const NO_RIGHTS = {
	canInvite: false,
	canOpenSettings: false,
	canRestore: false,
	settingsHref: SETTINGS,
};

test("band: the weekly meter is used over granted, tabular, with the buffer and refill day", () => {
	const band = allowanceBand({ allowance: status(), ...OWNER_RIGHTS });
	assertStrictEquals(band.title, "Proposals this week");
	assertEquals(band.meter, {
		used: 12,
		total: 50,
		percent: 24,
		figure: "12 / 50",
		label: "12 of 50 proposals used this week",
	});
	// Monday 00:00 UTC is the period's end; the pool's owner is not named while #154 (b) is open.
	assertEquals(band.meta, ["buffer 9/12", "refills Mon"]);
	assert(!band.meta.some((fact) => /pool/i.test(fact)), "the pool is named");
	assertStrictEquals(band.unavailable, null);
	assertStrictEquals(bandFilledCount(band.gate), 0);
	// Nothing in the way: no gate, so the meter takes the band's full width.
	assertStrictEquals(bandGated(band.gate), false);
});

test("band: the meter clamps a spent week and reads an empty grant as empty", () => {
	const over = allowanceBand({
		allowance: status({ weeklyConsumed: 60, weeklyGranted: 50 }),
		...NO_RIGHTS,
	});
	assertStrictEquals(over.meter?.percent, 100);
	const none = allowanceBand({
		allowance: status({ weeklyConsumed: 0, weeklyGranted: 0, bufferCap: 0 }),
		...NO_RIGHTS,
	});
	assertStrictEquals(none.meter?.percent, 0);
	assertEquals(none.meta, ["refills Mon"]);
});

test("band: the gate reads the allowance's team facts, not anything else", () => {
	const band = allowanceBand({
		allowance: status({ teamStatus: "active", teamMemberCount: 1, canBindSeat: true }),
		...OWNER_RIGHTS,
	});
	assertEquals(band.gate.items.map((item) => item.reason), ["team_too_small"]);
	assertStrictEquals(bandFilledCount(band.gate), 1);
	const draft = allowanceBand({
		allowance: status({ teamStatus: "draft", teamMemberCount: 1, canBindSeat: true }),
		...OWNER_RIGHTS,
	});
	assertEquals(draft.gate.items.map((item) => item.reason), ["team_not_active", "team_too_small"]);
	// The archived restore link follows the viewer's archive_entity, which the band passes through.
	const archived = status({ teamStatus: "archived", teamMemberCount: 3 });
	assertStrictEquals(
		allowanceBand({ allowance: archived, ...OWNER_RIGHTS, canRestore: false }).gate.items[0].action,
		null,
	);
	assertStrictEquals(
		allowanceBand({ allowance: archived, ...OWNER_RIGHTS }).gate.items[0].action?.key,
		"settings",
	);
});

test("band: no allowance answered — no meter, no gate, a sentence instead of a guess", () => {
	const band = allowanceBand({ allowance: null, ...OWNER_RIGHTS });
	assertStrictEquals(band.meter, null);
	assertEquals(band.meta, []);
	assertStrictEquals(band.unavailable, ALLOWANCE_UNAVAILABLE);
	assertEquals(band.gate, { items: [], viewerNote: null });
	assertStrictEquals(bandGated(band.gate), false);
});
// #endregion

// #region Formatting
test("formatting: tickets in hand are a plain count, never a share or a limit", () => {
	assertStrictEquals(ticketsInHand(0), "No tickets in hand");
	assertStrictEquals(ticketsInHand(1), "1 ticket in hand");
	assertStrictEquals(ticketsInHand(3), "3 tickets in hand");
	assertStrictEquals(ticketsInHand(40), "40 tickets in hand");
	assertStrictEquals(ticketsCell(0), "None");
	assertStrictEquals(ticketsCell(3), "3 in hand");
});

test("formatting: dates are UTC and locale-free", () => {
	assertStrictEquals(utcWeekday("2026-10-19T00:00:00.000Z"), "Mon");
	assertStrictEquals(utcWeekday("not a date"), null);
	assertStrictEquals(utcDayMonth("2026-10-12T23:30:00.000Z"), "12 Oct");
});
// #endregion

// #region Proposals
test("proposals: the team's pending applications only, newest first", () => {
	const rows = teamProposals([
		sent({ id: "older", createdAt: "2026-10-10T10:00:00.000Z" }),
		sent({ id: "newer", createdAt: "2026-10-14T10:00:00.000Z" }),
		sent({ id: "answered", status: "rejected" }),
		sent({ id: "withdrawn", status: "withdrawn" }),
		sent({ id: "personal", applicantType: "freelancer", teamId: null, teamName: null }),
		sent({ id: "another-team", teamId: "0b7e3c11-5d2a-4f6e-8a1c-2e9f4b6d7a30" }),
	], TEAM);
	assertEquals(rows.map((r) => r.id), ["newer", "older"]);
	assertEquals(proposalsSummary(rows), ["2 awaiting a reply"]);
	assertEquals(proposalsSummary([]), []);
});

test("proposals: a row links the project, says stage · role · when, and asks the server about Withdraw", () => {
	const [row] = teamProposals([sent({ roleTitle: "Researcher" })], TEAM);
	assertStrictEquals(row.title, "Checkout rebuild");
	assertStrictEquals(row.href, "/projects/prj-abc123");
	assertEquals(row.meta, ["Discovery", "Researcher", "sent 12 Oct"]);
	assertStrictEquals(row.canWithdraw, true);
	// Neither the filer nor a bind_seat holder: the server says no, and no Withdraw is offered.
	assertStrictEquals(teamProposals([sent({ canWithdraw: false })], TEAM)[0].canWithdraw, false);
	// A stage the read could not name falls back to its slug.
	assertEquals(teamProposals([sent({ stageName: null })], TEAM)[0].meta[0], "stg-def456");
});

test("proposals: two proposals on one project get Withdraw names that tell them apart", () => {
	const rows = teamProposals([
		sent({ id: "a", stageName: "Discovery", createdAt: "2026-10-12T10:00:00.000Z" }),
		sent({ id: "b", stageName: "Build", createdAt: "2026-10-13T10:00:00.000Z" }),
	], TEAM);
	assertEquals(rows.map((r) => r.withdrawLabel), [
		"Withdraw the proposal for Checkout rebuild, Build, sent 13 Oct",
		"Withdraw the proposal for Checkout rebuild, Discovery, sent 12 Oct",
	]);
	const [withRole] = teamProposals([sent({ roleTitle: "Researcher" })], TEAM);
	assertStrictEquals(
		withRole.withdrawLabel,
		"Withdraw the proposal for Checkout rebuild, Discovery, Researcher, sent 12 Oct",
	);
});

test("proposals: after a withdrawal focus goes to the next Withdraw, else the previous, else none", () => {
	const rows = teamProposals([
		sent({ id: "1", createdAt: "2026-10-15T10:00:00.000Z" }),
		sent({ id: "2", createdAt: "2026-10-14T10:00:00.000Z", canWithdraw: false }),
		sent({ id: "3", createdAt: "2026-10-13T10:00:00.000Z" }),
		sent({ id: "4", createdAt: "2026-10-12T10:00:00.000Z" }),
	], TEAM);
	assertEquals(rows.map((r) => r.id), ["1", "2", "3", "4"]);
	// The next row that has a Withdraw — a row the viewer may not withdraw is skipped.
	assertStrictEquals(focusAfterWithdraw(rows, "1"), "3");
	assertStrictEquals(focusAfterWithdraw(rows, "3"), "4");
	// The last one falls back to the previous row with a Withdraw.
	assertStrictEquals(focusAfterWithdraw(rows, "4"), "3");
	// Nothing left to take it — the list's heading does (the island's fallback).
	assertStrictEquals(focusAfterWithdraw(rows.slice(0, 1), "1"), null);
	assertStrictEquals(focusAfterWithdraw(rows, "missing"), null);
});

test("proposals: the Withdraw confirm names no pool owner while #154 (b) is open", () => {
	const message = withdrawConfirmMessage({ title: "Checkout rebuild" });
	assertStrictEquals(
		message,
		"Checkout rebuild — one proposal returns to this week's allowance. The anti-burst token does not come back, so applying again spends one.",
	);
	assert(!/'s weekly allowance|team's|members'|pool/i.test(message), message);
});
// #endregion

// #region The screen and the dispatcher — source scans
/*
 * The island is not rendered in a unit test (every `@projective/ui` component imports CSS), so
 * these read its source: what it fills, what it withdraws with, and that the dispatcher reaches it.
 */
function source(file: string): string {
	return readFileSync(new URL(file, import.meta.url), "utf8")
		.replaceAll("\r\n", "\n")
		.replace(/\/\*[\s\S]*?\*\//g, "")
		.replace(/(^|\s)\/\/.*$/gm, "$1");
}

const SCREEN = source("../islands/EntityProjectsScreen.island.tsx");
const DISPATCH = source("../components/ModuleScreen.tsx");

/** Every `<Button … />` element in a source, read to its own `/>` (JSX inside `{…}` skipped). */
function buttonElements(text: string): string[] {
	const out: string[] = [];
	for (let at = text.indexOf("<Button"); at >= 0; at = text.indexOf("<Button", at + 1)) {
		let depth = 0;
		for (let i = at + 1; i < text.length; i++) {
			const ch = text[i];
			if (ch === "{") depth++;
			else if (ch === "}") depth--;
			else if (depth === 0 && ch === "/" && text[i + 1] === ">") {
				out.push(text.slice(at, i + 2));
				break;
			}
		}
	}
	return out;
}

test("projects module (#724): both kinds render EntityProjectsScreen, never ModulePlaceholder", () => {
	const at = DISPATCH.indexOf('case "projects":');
	assert(at >= 0, "the dispatcher has no projects case");
	const block = DISPATCH.slice(at, DISPATCH.indexOf("case ", at + 10));
	// In its own partial, so a project created over the page is drawn by a swap (Decision #792).
	assert(
		/return \(\s*<Partial name=\{CONSOLE_PROJECTS_PARTIAL\}>\s*<EntityProjectsScreen\b/.test(block),
		block,
	);
	assert(!/ModulePlaceholder|ws\.kind === "team"/.test(block), "the case still splits on the kind");
	assert(!/TeamProjectsScreen/.test(DISPATCH), "the retired screen is still imported");
});

test("projects screen: every fill is a structural create or invite, or the empty state's one link; Withdraw is tier 5", () => {
	const buttons = buttonElements(SCREEN);
	const filled = buttons.filter((b) => !/\bvariant="(outlined|text|link)"/.test(b));
	// The gate's Invite member, the empty state's Create a project, and its Browse open projects.
	assertEquals(filled.length, 3, `filled Buttons: ${filled.join("\n")}`);
	const invite = filled.filter((b) => /onClick=\{\(\) => openInvite\(\)\}/.test(b));
	const create = filled.filter((b) => /onClick=\{createProject\}/.test(b));
	const browse = filled.filter((b) => /href=\{empty\.action\.href\}/.test(b));
	assertEquals([invite.length, create.length, browse.length], [1, 1, 1], filled.join("\n"));
	assert(/\bstructural\b/.test(invite[0]) && /\bstructural\b/.test(create[0]));
	// While the gate holds a fill, Browse open projects steps down to the outlined tier.
	assert(/gate && bandFilledCount\(gate\) > 0\s*\?/.test(SCREEN), "Browse is never demoted");
	const withdraw = buttons.find((b) => /label="Withdraw"/.test(b));
	assert(withdraw && /variant="text"/.test(withdraw), "Withdraw is not a tier-5 text Button");
	assert(/\{row\.canWithdraw && \(/.test(SCREEN), "Withdraw is not gated on the server's answer");
	assert(/<ConfirmDialog\b[\s\S]*?acceptSeverity="danger"/.test(SCREEN), "no danger confirm");
});

test("projects screen: it is the band tabs' panel and reads the shared sub-view", () => {
	assert(/subViewsFor\("projects", ws\.kind, ws\.viewerCapabilities\)/.test(SCREEN));
	assert(/id=\{SUB_VIEW_PANEL_ID\}/.test(SCREEN), "the body is not the sub-view panel");
	assert(/role: "tabpanel" as const,\s*"aria-labelledby": `\$\{SUB_VIEW_PANEL_ID\}-tab-/.test(SCREEN));
	assert(/viewOr\(props\.view \?\? null\)/.test(SCREEN));
	assert(!/selectModuleView|<TabMenu\b|<TabStrip\b/.test(SCREEN), "the body draws or writes its own tabs");
	assert(!/style=/.test(SCREEN), "an inline style");
});

test("projects screen: Withdraw is named per row, confirmed owner-neutrally, and keeps focus", () => {
	assert(/aria-label=\{row\.withdrawLabel\}/.test(SCREEN), "Withdraw's name is not the row's own");
	assert(/message=\{withdrawFor\.value \? withdrawConfirmMessage\(/.test(SCREEN));
	assert(!/weekly allowance/.test(SCREEN), "the confirm's sentence is written in the island");
	// Focus is placed after a refusal and after a landed withdrawal, never left on the body.
	assertEquals(SCREEN.match(/focusWhenLive\(/g)?.length, 3, "focusWhenLive is not called twice");
	assert(/focusAfterWithdraw\(before, row\.id\)/.test(SCREEN));
	assert(/id=\{PROPOSALS_TITLE_ID\} tabIndex=\{-1\}/.test(SCREEN), "the heading cannot take focus");
	assert(/data-proposal=\{row\.id\}/.test(SCREEN));
});

test("projects screen (#724): money and drafts are the read's, never decided in the browser", () => {
	assert(/const seesMoney = read\?\.seesMoney \?\? false;/.test(SCREEN));
	assert(/sortOptions\(seesMoney\)/.test(SCREEN), "Value is offered without the read's word");
	const table = source("../components/ProjectsTable.tsx");
	assert(/if \(seesMoney\) \{\s*cols\.push\(\{\s*id: "escrow"/.test(table), "Escrow held is not gated");
	assert(/sortKey: null/.test(table) && !/sortKey: "/.test(table), "a header sorts beside the toolbar");
	const card = source("../components/ProjectCard.tsx");
	assert(/if \(seesMoney && project\.held/.test(card), "the card's escrow is not gated");
});

test("projects sheet: no rule styles a class nothing renders", () => {
	const sheet = readFileSync(
		new URL("../styles/workspace-projects.css", import.meta.url),
		"utf8",
	).replace(/\/\*[\s\S]*?\*\//g, "");
	const rendered = [
		SCREEN,
		source("../islands/ProjectPeek.island.tsx"),
		source("../components/ProjectsTable.tsx"),
		source("../components/ProjectCard.tsx"),
		source("./entity-projects-model.ts"),
	].join("\n");
	const classes = new Set([...sheet.matchAll(/\.(wsp-[a-z0-9_-]+)/g)].map((m) => m[1]));
	for (const name of classes) {
		assert(rendered.includes(name), `.${name} is styled but never rendered`);
	}
});

test("projects screen: its regions are grouped (§7)", () => {
	const raw = readFileSync(
		new URL("../islands/EntityProjectsScreen.island.tsx", import.meta.url),
		"utf8",
	);
	const opened = raw.match(/#region\b/g)?.length ?? 0;
	assert(opened >= 6, `only ${opened} regions`);
	assertEquals(opened, raw.match(/#endregion\b/g)?.length);
});
// #endregion
