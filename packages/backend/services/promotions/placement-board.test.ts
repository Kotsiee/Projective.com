import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import {
	BOARD_TTL_MS,
	countSlots,
	flushSlots,
	forgetBoard,
	forgetViewer,
	readBoard,
	readViewer,
	setPromotionDepsForTesting,
} from "./placement-board.ts";

const BOARD = {
	dials: {
		slots_per_rail: 1,
		match_min: 0.34,
		related_min: 0.3,
		related_relative: 0.8,
		personal: false,
		personal_top_share: 0.1,
	},
	flights: [],
};
const VIEWER = {
	restricted: false,
	personal: true,
	capped: ["p"],
	muted: ["e"],
	owners: ["user:v"],
};

/** Run with fake doors, a clock the test moves, and the warnings kept. */
async function withDoors(
	answer: (name: string, args?: Record<string, unknown>) => unknown,
	run: (calls: string[], clock: { now: number }, warnings: string[]) => Promise<void>,
): Promise<void> {
	const calls: string[] = [];
	const warnings: string[] = [];
	const clock = { now: 1_000_000 };
	const warn = console.warn;
	console.warn = (...args) => void warnings.push(args.join(" "));
	setPromotionDepsForTesting({
		now: () => clock.now,
		door: (name, args) => {
			calls.push(name);
			const data = answer(name, args);
			return Promise.resolve(
				data instanceof Error
					? { data: null, error: { message: data.message } }
					: { data, error: null },
			);
		},
	});
	try {
		await run(calls, clock, warnings);
	} finally {
		setPromotionDepsForTesting(null);
		console.warn = warn;
	}
}

test("board — read once for everybody until it is half a minute old, or forgotten", async () => {
	await withDoors(() => BOARD, async (calls, clock) => {
		const [a, b] = await Promise.all([readBoard(), readBoard()]);
		assertEquals([a?.dials.matchMin, a === b, calls.length], [0.34, true, 1]);
		clock.now += BOARD_TTL_MS - 1;
		await readBoard();
		assertEquals(calls.length, 1);
		clock.now += 1;
		await readBoard();
		forgetBoard();
		await readBoard();
		assertEquals(calls.length, 3);
	});
});

test("board — an outage shows none, costs one call each time and is logged once", async () => {
	await withDoors(() => new Error("down"), async (calls, clock, warnings) => {
		assertEquals([await readBoard(), await readBoard()], [null, null]);
		clock.now += BOARD_TTL_MS;
		assertEquals(await readBoard(), null);
		assertEquals([calls.length, warnings.length], [2, 1]);
	});
});

test("viewer — a 13–17 account and one that cannot be read are shown nothing", async () => {
	await withDoors(
		(_name, args) =>
			args?.p_viewer === "minor"
				? { ...VIEWER, restricted: true }
				: args?.p_viewer === "broken"
				? new Error("down")
				: VIEWER,
		async (calls) => {
			assertEquals(await readViewer("minor"), null);
			assertEquals(await readViewer("broken"), null);
			const viewer = await readViewer("adult");
			assertEquals([...viewer!.capped, ...viewer!.muted, ...viewer!.owners], ["p", "e", "user:v"]);
			const before = calls.length;
			await readViewer("adult");
			assertEquals(calls.length, before, "kept for a moment");
			forgetViewer("adult");
			await readViewer("adult");
			assertEquals(calls.length, before + 1, "and read again after they click or hide");
		},
	);
});

test("slots — counts are added up and sent together, once", async () => {
	const sent: unknown[] = [];
	await withDoors((_name, args) => {
		sent.push(args?.p_rows);
		return 1;
	}, async (calls) => {
		countSlots("explore_results", "service:branding", ["match"]);
		countSlots("explore_results", "service:branding", ["match"]);
		countSlots("explore_results", "product:icons", ["no_supply"]);
		countSlots("explore_home", "product:icons", []);
		await flushSlots();
		await flushSlots();
		assertEquals(calls, ["record_promotion_slots"]);
		assertEquals(sent, [[
			{ surface: "explore_results", niche: "service:branding", outcome: "match", slots: 2 },
			{ surface: "explore_results", niche: "product:icons", outcome: "no_supply", slots: 1 },
		]]);
	});
});
