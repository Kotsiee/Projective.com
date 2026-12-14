import { assertEquals } from "@std/assert";
import { parseWalletPageQuery, walletPageRedirect, walletPageSearch } from "./wallet.ts";
import { test } from "@projective/testing";

const TEAM = "team:0b5e3a52-3d0c-4c2e-9f61-2a7c1d9e8f00";

const parse = (qs: string) => parseWalletPageQuery(new URLSearchParams(qs));

test("a canonical address parses as itself and is not corrected", () => {
	const qs =
		`w=${TEAM}&currency=EUR&flow=3m&display=EUR&tz=Europe%2FLondon&do=top_up&back=%2Fcheckout&q=acme&dir=in` +
		"&kind=escrow_release,topup";
	const { value, corrected } = parse(qs);
	assertEquals(corrected, false);
	assertEquals(value, {
		w: TEAM,
		currency: "EUR",
		flow: "3m",
		display: "EUR",
		tz: "Europe/London",
		do: "top_up",
		back: "/checkout",
		q: "acme",
		dir: "in",
		kind: ["escrow_release", "topup"],
	});
	assertEquals(
		new URLSearchParams(walletPageSearch(value)).toString(),
		new URLSearchParams(qs).toString(),
	);
});

test("an empty address is every default, uncorrected", () => {
	assertEquals(parse(""), {
		value: {
			w: null,
			currency: null,
			flow: null,
			display: null,
			tz: null,
			do: null,
			back: null,
			q: null,
			dir: null,
			kind: [],
		},
		corrected: false,
	});
});

test("normalised spellings are kept but the address is corrected", () => {
	const upper = parse(`w=${TEAM.toUpperCase().replace("TEAM", "team")}`);
	assertEquals([upper.value.w, upper.corrected], [TEAM, true]);
	const legacy = parse("flow=quarter");
	assertEquals([legacy.value.flow, legacy.corrected], ["3m", true]);
	const lowerCurrency = parse("display=eur");
	assertEquals([lowerCurrency.value.display, lowerCurrency.corrected], ["EUR", true]);
	const lowerWallet = parse("currency=gbp");
	assertEquals([lowerWallet.value.currency, lowerWallet.corrected], ["GBP", true]);
	const kinds = parse("kind=topup,other,escrow_release,topup");
	assertEquals([kinds.value.kind, kinds.corrected], [["escrow_release", "topup"], true]);
	const q = parse("q=%20%20acme%20");
	assertEquals([q.value.q, q.corrected], ["acme", true]);
});

test("unknown or unsafe values are dropped and the address is corrected", () => {
	for (
		const qs of [
			"w=team:not-a-uuid",
			"w=wallet",
			"currency=euro",
			"currency=",
			"flow=fortnight",
			"display=XYZ",
			"tz=Mars%2FOlympus",
			"do=drain_everything",
			"do=request_spend",
			"back=https%3A%2F%2Fevil.example",
			"back=%2F%2Fevil.example",
			"dir=all",
			"dir=sideways",
			"q=",
			"kind=",
		]
	) {
		const { value, corrected } = parse(qs);
		assertEquals(corrected, true, qs);
		assertEquals(walletPageSearch(value), "", qs);
	}
});

test("the canonical search keeps params the schema does not name", () => {
	const base = new URLSearchParams("notice=wallet-unavailable&do=nope&w=personal");
	const { value } = parseWalletPageQuery(base);
	assertEquals(walletPageSearch(value, base), "w=personal&notice=wallet-unavailable");
});

test("a corrected address redirects to its canonical form; a canonical one renders", () => {
	assertEquals(
		walletPageRedirect(new URLSearchParams("flow=quarter&display=eur&utm_source=mail")),
		"flow=3m&display=EUR&utm_source=mail",
	);
	assertEquals(walletPageRedirect(new URLSearchParams(`w=${TEAM}&flow=3m`)), null);
	assertEquals(walletPageRedirect(new URLSearchParams("")), null);
});

test("a wallet the viewer cannot open redirects to the resolved one, without do or back", () => {
	const asked = new URLSearchParams(`w=${TEAM}&display=EUR&do=top_up&back=%2Fcheckout%2Fpay`);
	assertEquals(
		walletPageRedirect(asked, { requested: TEAM, resolved: "personal" }),
		"w=personal&display=EUR&notice=wallet-unavailable",
	);
	// The active context's wallet, asked for implicitly, follows the same rule.
	assertEquals(
		walletPageRedirect(new URLSearchParams(""), { requested: TEAM, resolved: "personal" }),
		"w=personal&notice=wallet-unavailable",
	);
	assertEquals(walletPageRedirect(asked, { requested: TEAM, resolved: TEAM }), null);
	// A currency meant for one wallet is never carried to another.
	assertEquals(
		walletPageRedirect(new URLSearchParams(`w=${TEAM}&currency=EUR`), {
			requested: TEAM,
			resolved: "personal",
		}),
		"w=personal&notice=wallet-unavailable",
	);
});

test("#435: a ?currency= the account holds no wallet in is dropped; one it holds renders", () => {
	const asked = new URLSearchParams("w=personal&currency=JPY&flow=3m");
	assertEquals(
		walletPageRedirect(asked, { requested: "personal", resolved: "personal", currency: null }),
		"w=personal&flow=3m",
	);
	assertEquals(
		walletPageRedirect(new URLSearchParams("w=personal&currency=EUR"), {
			requested: "personal",
			resolved: "personal",
			currency: "EUR",
		}),
		null,
	);
	assertEquals(walletPageRedirect(asked, { requested: "personal", resolved: "personal" }), null);
});
