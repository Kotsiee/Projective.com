/**
 * emit-comms.ts — `08_comms.sql`: project channels and their messages, direct-message threads
 * with read state, the teams' and businesses' channels (Decision #306), notifications, and a couple
 * of auto-responses.
 *
 * Notifications are inserted through a join onto `comms.notification_types`, so category, urgency
 * and the channel fan-out come from the catalog rather than being restated here — the one place a
 * seeded notification could disagree with the router.
 */

import { ago, HEADER, id, insert, q, uuidFor } from "./sql.ts";
import { entity, party, persona, project, type World } from "./resolve.ts";
import { DMS, ENTITY_CHANNELS, NOTIFICATIONS } from "./world.ts";
import { DEFAULT_CHANNEL_SLUG as DEFAULT_CHANNEL } from "@projective/types/workspace";

export function emitComms(world: World): string {
	const out: string[] = [
		HEADER(
			"08_comms.sql — project channels, direct messages, entity channels and notifications",
			"A project gets a Discussion room plus one `stage_all` room per stage (the rooms comms.get_stage_channels would otherwise provision lazily); the private team and business rooms are opened by the seat and stage triggers as 06_projects.sql loads (comms.open_private_rooms). DM read state is per participant: `last_read_at` before the last message means unread.",
		),
	];

	// #region Project channels + messages
	const channelRows: string[][] = [];
	const participantRows: string[][] = [];
	const messageRows: string[][] = [];
	for (const p of world.projects.values()) {
		channelRows.push([
			id(p.channelsByKey.get("general")!),
			id(p.projectId),
			"'Discussion'",
			"NULL",
			"'project_all'",
			ago(p.createdDaysAgo),
		]);
		for (const s of p.stages) {
			channelRows.push([
				id(p.channelsByKey.get(s.key)!),
				id(p.projectId),
				q(s.name),
				id(p.stagesByKey.get(s.key)!.id),
				"'stage_all'",
				ago(p.createdDaysAgo),
			]);
		}
		// Participants on General: the client business and every assigned freelancer.
		const general = p.channelsByKey.get("general")!;
		if (p.clientBusinessId) {
			participantRows.push([
				id(uuidFor("channel_participant", `${p.key}:general:business`)),
				id(general),
				"'business'",
				id(p.clientBusinessId),
				"'owner'",
			]);
		}
		const seen = new Set<string>();
		for (const a of p.assignments) {
			const who = party(world, a.assignee);
			const users = who.kind === "user"
				? [who.persona.userId]
				: who.entity.members.map((m) => persona(world, m.persona).userId);
			for (const u of users) {
				if (seen.has(u)) continue;
				seen.add(u);
				participantRows.push([
					id(uuidFor("channel_participant", `${p.key}:general:${u}`)),
					id(general),
					"'freelancer'",
					id(u),
					"'participant'",
				]);
			}
		}
		p.messages.forEach((m, i) => {
			const channel = p.channelsByKey.get(m.channel);
			if (!channel) {
				throw new Error(`world: message on "${p.key}" names unknown channel "${m.channel}"`);
			}
			messageRows.push([
				id(uuidFor("project_message", `${p.key}:${i}`)),
				id(channel),
				id(persona(world, m.from).userId),
				q(m.body),
				ago(m.daysAgo),
			]);
		});
	}
	out.push(
		insert(
			"comms.project_channels",
			["id", "project_id", "name", "stage_id", "visibility", "created_at"],
			channelRows,
		),
	);
	out.push(
		insert(
			"comms.project_channel_participants",
			["id", "channel_id", "profile_type", "profile_id", "role"],
			participantRows,
		),
	);
	out.push(
		insert(
			"comms.project_messages",
			["id", "channel_id", "sender_user_id", "body", "created_at"],
			messageRows,
		),
	);
	// #endregion

	// #region Direct messages
	const threadRows: string[][] = [];
	const dmParticipantRows: string[][] = [];
	const dmMessageRows: string[][] = [];
	for (const dm of DMS) {
		const threadId = uuidFor("dm_thread", dm.key);
		const first = Math.max(...dm.messages.map((m) => m.daysAgo));
		const last = Math.min(...dm.messages.map((m) => m.daysAgo));
		threadRows.push([
			id(threadId),
			q(dm.kind),
			q(dm.title ?? null),
			id(persona(world, dm.createdBy).userId),
			ago(first + 0.01),
		]);
		for (const key of dm.participants) {
			const p = persona(world, key);
			const read = dm.readBy.includes(key);
			// An unread participant last read just before the newest message they did not send.
			const lastOwn = Math.min(
				...dm.messages.filter((m) => m.from === key).map((m) => m.daysAgo),
				Infinity,
			);
			const lastReadDaysAgo = read ? last : Math.min(lastOwn, last + 0.02);
			const starred = !!dm.starredBy?.includes(key);
			dmParticipantRows.push([
				id(uuidFor("dm_participant", `${dm.key}:${key}`)),
				id(threadId),
				id(p.userId),
				ago(Number.isFinite(lastReadDaysAgo) ? lastReadDaysAgo : first + 0.01),
				String(starred),
				// Starred once they had read the thread — never before they joined it.
				starred ? ago(Math.min(first, lastReadDaysAgo)) : "NULL",
				ago(first + 0.01),
			]);
		}
		dm.messages.forEach((m, i) => {
			dmMessageRows.push([
				id(uuidFor("dm_message", `${dm.key}:${i}`)),
				id(threadId),
				id(persona(world, m.from).userId),
				q(m.body),
				ago(m.daysAgo),
			]);
		});
	}
	out.push(
		insert(
			"comms.dm_threads",
			["id", "kind", "title", "created_by_user_id", "created_at"],
			threadRows,
		),
	);
	out.push(
		insert(
			"comms.dm_participants",
			["id", "thread_id", "user_id", "last_read_at", "is_starred", "starred_at", "joined_at"],
			dmParticipantRows,
		),
	);
	out.push(
		insert(
			"comms.dm_messages",
			["id", "thread_id", "sender_user_id", "body", "created_at"],
			dmMessageRows,
		),
	);
	// #endregion

	out.push(emitEntityChannels(world));

	// #region Notifications (category / urgency / channels from the catalog)
	// A conversation's link and collapse key come from its `cht-` ref, read at insert: the ref is minted
	// by `trg_dm_threads_ref` as the thread is inserted above, so it cannot be known here, and a uuid
	// does not route (#88). A message notice carries what a live one does (comms.tg_notify_message,
	// COMMS MS4): "New message from {sender}", an empty body, the thread as its entity, `chat:{ref}`.
	const notificationValues = NOTIFICATIONS.map((n, i) => {
		const to = persona(world, n.to);
		const actor = n.actor ? persona(world, n.actor) : null;
		let contextType: string | null = null;
		let contextId: string | null = null;
		let entityTable: string | null = null;
		let entityId: string | null = null;
		let actionUrl: string | null = n.actionUrl ?? null;
		if (n.type === "message.new") {
			if (n.body !== "" || n.context?.[0] !== "conversation" || n.actionUrl) {
				throw new Error(
					`NOTIFICATIONS[${i}]: a message.new carries an empty body and a conversation, never a link of its own (PRD-E19)`,
				);
			}
			if (!actor || n.title !== `New message from ${actor.name}`) {
				throw new Error(`NOTIFICATIONS[${i}]: a message.new is titled "New message from {sender}"`);
			}
		}
		if (n.context) {
			const [kind, key] = n.context;
			contextType = kind;
			switch (kind) {
				case "project": {
					const pr = project(world, key);
					contextId = pr.projectId;
					actionUrl ??= `/projects/${pr.slug}`;
					break;
				}
				case "conversation":
					// The link is `/messages/{ref}`, filled in by the INSERT below.
					contextId = uuidFor("dm_thread", key);
					if (n.type === "message.new") {
						entityTable = "comms.dm_threads";
						entityId = contextId;
					}
					break;
				case "team":
				case "business": {
					const e = entity(world, key);
					contextId = e.entityId;
					actionUrl ??= `/${kind === "team" ? "teams" : "businesses"}/${e.slug}`;
					break;
				}
			}
		}
		return `  (${id(uuidFor("notification", `${n.to}:${i}`))}, ${id(to.userId)}, ${q(n.type)}, ${
			q(n.title)
		}, ${q(n.body)}, ${id(actor?.userId)}, ${q(entityTable)}, ${id(entityId)}, ${q(contextType)}, ${
			id(contextId)
		}, ${q(actionUrl)}, ${n.read ? ago(Math.max(0, n.daysAgo - 0.1)) : "NULL"}, ${
			n.read ? ago(Math.max(0, n.daysAgo - 0.1)) : "NULL"
		}, ${ago(n.daysAgo)})`;
	});
	out.push(
		"INSERT INTO comms.notifications (id, user_id, type, title, body, category, urgency, channels, actor_user_id, entity_table, entity_id, context_type, context_id, group_key, action_url, read_at, seen_at, created_at)",
		"SELECT v.id::uuid, v.user_id::uuid, nt.key, v.title, v.body, nt.category, nt.urgency, nt.default_channels,",
		"       v.actor_user_id::uuid, v.entity_table, v.entity_id::uuid, v.context_type, v.context_id::uuid,",
		"       CASE WHEN v.entity_table = 'comms.dm_threads' THEN 'chat:' || t.ref END,",
		"       COALESCE(v.action_url, '/messages/' || t.ref), v.read_at, v.seen_at, v.created_at",
		"FROM (VALUES",
		notificationValues.join(",\n"),
		") AS v(id, user_id, type, title, body, actor_user_id, entity_table, entity_id, context_type, context_id, action_url, read_at, seen_at, created_at)",
		"JOIN comms.notification_types nt ON nt.key = v.type",
		"LEFT JOIN comms.dm_threads t ON v.context_type = 'conversation' AND t.id = v.context_id::uuid",
		"ON CONFLICT (id) DO NOTHING;\n",
	);
	// #endregion

	// #region Auto-responses (a seller's away message)
	out.push(
		insert(
			"comms.auto_responses",
			["id", "user_id", "enabled", "name", "trigger", "keyword", "message", "ai_assist"],
			[
				[
					id(uuidFor("auto_response", "saoirse:any")),
					id(persona(world, "saoirse").userId),
					"true",
					"'First reply'",
					"'any'",
					"NULL",
					"'Thanks for getting in touch — I reply to new messages within one working day. If it is about a portfolio review, the booking link on my profile is the fastest route.'",
					"false",
				],
				[
					id(uuidFor("auto_response", "ren:keyword")),
					id(persona(world, "ren").userId),
					"false",
					"'Launch film enquiries'",
					"'keyword'",
					"'launch film'",
					"'Launch films book out about six weeks ahead — send the product, the deadline and a reference or two and I will come back with dates.'",
					"false",
				],
			],
		),
	);
	// #endregion

	return out.join("\n");
}

// #region Entity channels (Decision #306)
/**
 * The teams' and businesses' channels. Every entity's `general` is created by the database when the
 * entity is (comms.tg_entity_default_channel) — the backfill below only covers an entity inserted with
 * triggers off — and every channel's participants are its entity's active members
 * (comms.tg_entity_channel_seed_members). So this writes only what no trigger can: the extra channels,
 * their messages, and who has read them. A `general` is addressed by its owner, since its id is minted.
 */
function emitEntityChannels(world: World): string {
	const out: string[] = [
		"-- Every entity's default channel (idempotent: the trigger has normally made it already).",
		"SELECT count(comms.fn_ensure_default_channel('team', t.id, t.owner_user_id)) AS team_general FROM org.teams t;",
		"SELECT count(comms.fn_ensure_default_channel('business', b.id, b.owner_user_id)) AS business_general FROM org.business_profiles b;\n",
	];
	const channelRows: string[][] = [];
	const messageRows: string[][] = [];
	const readState: string[] = [];
	for (const spec of ENTITY_CHANNELS) {
		const e = entity(world, spec.entity);
		const thread = spec.slug === DEFAULT_CHANNEL
			? `(SELECT t.id FROM comms.dm_threads t WHERE t.kind = 'entity_channel' AND t.owner_type = ${
				q(e.kind)
			} AND t.owner_entity_id = ${id(e.entityId)} AND t.is_default)`
			: id(uuidFor("entity_channel", `${spec.entity}:${spec.slug}`));
		if (spec.slug !== DEFAULT_CHANNEL) {
			channelRows.push([
				thread,
				"'entity_channel'",
				q(e.kind),
				id(e.entityId),
				q(spec.slug),
				q(spec.topic ?? null),
				id(persona(world, spec.createdBy).userId),
				ago(spec.createdDaysAgo),
			]);
		}
		spec.messages.forEach((m, i) => {
			messageRows.push([
				id(uuidFor("entity_channel_message", `${spec.entity}:${spec.slug}:${i}`)),
				thread,
				id(persona(world, m.from).userId),
				q(m.body),
				ago(m.daysAgo),
			]);
		});
		const last = Math.min(...spec.messages.map((m) => m.daysAgo));
		for (const member of e.members) {
			const read = spec.readBy.includes(member.persona);
			const lastOwn = Math.min(
				...spec.messages.filter((m) => m.from === member.persona).map((m) => m.daysAgo),
				Infinity,
			);
			const readAt = read ? last : lastOwn;
			if (!Number.isFinite(readAt)) continue;
			readState.push(
				`UPDATE comms.dm_participants SET last_read_at = ${ago(readAt)} WHERE thread_id = ${thread} AND user_id = ${
					id(persona(world, member.persona).userId)
				};`,
			);
		}
	}
	out.push(
		insert(
			"comms.dm_threads",
			[
				"id",
				"kind",
				"owner_type",
				"owner_entity_id",
				"slug",
				"topic",
				"created_by_user_id",
				"created_at",
			],
			channelRows,
		),
	);
	out.push(
		insert(
			"comms.dm_messages",
			["id", "thread_id", "sender_user_id", "body", "created_at"],
			messageRows,
		),
	);
	out.push(...readState, "");
	return out.join("\n");
}
// #endregion
