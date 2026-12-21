import { assertEquals } from "@std/assert";
import type { ProjectStage } from "@projective/types/explore";
import {
	callLedger,
	applyLedger,
	flatLedger,
	type LedgerPrice,
	pipelineLedger,
	seatLedger,
	sessionLedger,
	stageLedger,
	withDeadlineBonus,
} from "./conversion-ledger.ts";
import { test } from "@projective/testing";

/** A stage priced at `min`–`max` as the page carries it: totals a buyer pays, `serviceFee` inside `min`. */
function stage(index: number, min: number, max = min, serviceFee = 0): ProjectStage {
	return {
		id: `stg-${index}`,
		index,
		name: `Stage ${index}`,
		description: "",
		status: "upcoming",
		seatKind: "seats",
		openSeats: 1,
		seatsTotal: 1,
		seatsFilled: 0,
		roles: [],
		price: { min, max, label: "", serviceFee },
		skills: [],
	};
}

/** £60.00 of work and its £2.10 service fee (Decision #764). */
const GBP_60: LedgerPrice = {
	amount: { minor: 6210, currency: "GBP" },
	fee: { minor: 210, currency: "GBP" },
	fallback: "£60",
	unit: "session",
	isFloor: false,
};

test("stageLedger sums the funded stages' floors in the listing's currency", () => {
	const ledger = stageLedger([stage(1, 414, 414, 14), stage(2, 621, 621, 21)], "GBP");
	assertEquals(ledger.lines.map((l) => l.amount?.minor), [41400, 62100]);
	assertEquals(ledger.total, {
		label: "Due now · 2 stages",
		amount: { minor: 103500, currency: "GBP" },
		fee: { minor: 3500, currency: "GBP" },
		isFloor: false,
	});
	assertEquals(ledger.note, null);
});

test("stageLedger scales by the currency's own exponent, never a fixed ×100", () => {
	assertEquals(stageLedger([stage(1, 5000)], "JPY").total?.amount, {
		minor: 5000,
		currency: "JPY",
	});
});

test("a ranged stage makes the total a floor and says why", () => {
	const ledger = stageLedger([stage(1, 400, 800)], "GBP");
	assertEquals(ledger.total?.isFloor, true);
	assertEquals(ledger.total?.label, "Due now");
	assertEquals(typeof ledger.note, "string");
});

test("nothing funded states no total", () => {
	assertEquals(stageLedger([], "GBP").total, null);
});

test("flatLedger totals at the headline, or defers to the provider without a figure", () => {
	assertEquals(flatLedger(GBP_60, "One deliverable").total?.amount.minor, 6210);
	const quoted = flatLedger(
		{ amount: null, fee: null, fallback: "Contact us", isFloor: false },
		"One deliverable",
	);
	assertEquals(quoted.total, null);
	assertEquals(quoted.lines[0].text, "Contact us");
});

test("a single session totals at its price; an unpicked one says so", () => {
	const ledger = sessionLedger(GBP_60, [], 1);
	assertEquals(ledger.lines[0].text, "No time picked yet");
	assertEquals([ledger.total?.amount.minor, ledger.total?.fee?.minor], [6210, 210]);
});

test("a block quotes per session and totals its sittings, each with its own capped fee", () => {
	const ledger = sessionLedger(GBP_60, ["Tue 14 Nov · 10:00–11:00"], 4);
	assertEquals(ledger.total, {
		label: "Block total",
		amount: { minor: 24840, currency: "GBP" },
		fee: { minor: 840, currency: "GBP" },
		isFloor: false,
	});
	assertEquals(ledger.lines.map((l) => l.key), ["pick-0", "later", "rate"]);
	assertEquals(ledger.lines[1].label, "3 more sessions");
});

test("callLedger totals only a paid call with a set fee", () => {
	assertEquals(callLedger("courtesy", 20, null, null).total, null);
	assertEquals(callLedger("paid", 45, null, null).total, null);
	assertEquals(
		callLedger("paid", 45, "Tue · 10:00", { minor: 5000, currency: "GBP" }).total?.amount.minor,
		5175,
	);
});

test("seatLedger multiplies a per-seat price by the seats", () => {
	const ledger = seatLedger({ ...GBP_60, unit: "seat" }, 3, "4 sittings from Tue 14 Nov");
	assertEquals([ledger.total?.amount.minor, ledger.total?.fee?.minor], [18630, 630]);
	assertEquals(ledger.lines[0].key, "sittings");
});

test("a booking's seats are held together, so their fee is capped once", () => {
	const seat: LedgerPrice = {
		amount: { minor: 103500, currency: "GBP" },
		fee: { minor: 3500, currency: "GBP" },
		fallback: "£1,035",
		unit: "seat",
		isFloor: false,
	};
	const total = seatLedger(seat, 2, null).total;
	assertEquals([total?.amount.minor, total?.fee?.minor], [205000, 5000]);
});

test("a listing sold by the hour totals its sittings' own prices (SC10)", () => {
	const hourly = { ...GBP_60, unit: "hour" };
	const one = sessionLedger(hourly, ["Tue 14 Nov · 10:00–11:30"], 1, [9000]);
	assertEquals(one.total?.amount.minor, 9315);
	assertEquals(one.lines.find((l) => l.key === "rate")?.label, "Per hour");
	const block = sessionLedger(hourly, [], 3, [10501, 2917, 7001]);
	assertEquals([block.total?.label, block.total?.amount.minor], [
		"Block total",
		20419 + 367 + 102 + 245,
	]);
	const seats = seatLedger({ ...GBP_60, unit: "hour per seat" }, 2, null, [4500, 3000]);
	assertEquals(seats.lines.find((l) => l.key === "seat")?.amount?.minor, 7762);
	assertEquals(seats.total?.amount.minor, 15525);
});

test("applyLedger names the stage without its index and prices the chosen role", () => {
	const s: ProjectStage = {
		...stage(2, 100, 300),
		name: "Build",
		roles: [
			{ id: "rol-a", name: "Frontend", openSeats: 2, price: { min: 250, max: 250, label: "" } },
			{ name: "Closed role", openSeats: 0, price: { min: 1, max: 1, label: "" } },
		],
	};
	const any = applyLedger(s, "", "USD");
	assertEquals(any.lines.map((l) => l.text ?? l.amount?.minor), ["Build", "Any open role", 10000, "1 open"]);
	assertEquals(any.lines[2].isFloor, true);
	const picked = applyLedger(s, "rol-a", "USD");
	assertEquals(picked.lines.map((l) => l.text ?? l.amount?.minor), ["Build", "Frontend", 25000, "2 open"]);
	assertEquals(picked.total, null);
	// A stage with no limit has no count to print; a role on it still has its own.
	const unlimited = { ...s, unlimitedSeats: true, openSeats: 0, seatsTotal: 0 };
	assertEquals(applyLedger(unlimited, "", "USD").lines.at(-1)?.text, "Any number");
	assertEquals(applyLedger(unlimited, "rol-a", "USD").lines.at(-1)?.text, "2 open");
	assertEquals(applyLedger(null, "", "USD").lines, []);
});

test("pipelineLedger lists every stage at its own price and states no total", () => {
	const ledger = pipelineLedger([stage(1, 400), stage(2, 600, 900)], "GBP");
	assertEquals(ledger.lines.map((l) => l.amount?.minor), [40000, 60000]);
	assertEquals(ledger.lines.map((l) => l.isFloor), [false, true]);
	assertEquals(ledger.total, null);
	assertEquals(typeof ledger.note, "string");
});

test("a deadline bonus adds each stage's own floored 10% as one line, and to the total (FBP DB13b)", () => {
	// $1,200.05 and $800.09 of work, with $42.00 and $28.00 of service fee, which the bonus is not taken on.
	const base = stageLedger([
		stage(1, 1242.05, 1242.05, 42),
		stage(2, 828.09, 828.09, 28),
	], "USD");
	const out = withDeadlineBonus(base, true);
	const bonus = out.lines.find((l) => l.key === "deadline-bonus");
	assertEquals(bonus?.amount, { minor: 12_000 + 8_000, currency: "USD" });
	assertEquals(out.total?.amount.minor, 124_205 + 82_809 + 20_000);
	assertEquals(withDeadlineBonus(base, false), base);
	const unpriced = flatLedger(
		{ amount: null, fee: null, fallback: "Quoted", isFloor: false },
		"Deliverable",
	);
	assertEquals(withDeadlineBonus(unpriced, true), unpriced);
});
