import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import type { WalletSwitcher } from "@projective/types/finance";
import { actingBalanceOf } from "./acting-balance.ts";

const switcher = (over: Partial<WalletSwitcher> = {}): WalletSwitcher => {
	const active: WalletSwitcher["active"] = {
		scope: "personal",
		id: "",
		handle: null,
		name: "Personal",
		avatar: null,
		role: null,
		available: {
			minor: 930_532,
			currency: "AED",
			display: "AED 9,305.32",
			origin: null,
			estimated: true,
			asOf: null,
			stale: false,
			excluded: [],
		},
	};
	return {
		active,
		accounts: [active],
		aggregate: { ...active, scope: "aggregate" },
		requested: "personal",
		resolved: "personal",
		...over,
	};
};

test("acting balance — the active wallet's headline figure, with its estimate mark", () => {
	assertEquals(actingBalanceOf(switcher()), { minor: 930_532, currency: "AED", estimated: true });
});

test("acting balance — another account's money is never printed under this one's name", () => {
	assertEquals(actingBalanceOf(switcher({ requested: "team:1", resolved: "personal" })), null);
});

test("acting balance — a malformed answer prints nothing", () => {
	assertEquals(actingBalanceOf(null), null);
	assertEquals(actingBalanceOf({}), null);
	const broken = switcher();
	assertEquals(
		actingBalanceOf({
			...broken,
			active: { ...broken.active, available: { ...broken.active.available, minor: NaN } },
		}),
		null,
	);
});
