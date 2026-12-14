import { assertEquals } from "@std/assert";
import type { ReadActor } from "../read-actor.ts";
import { isUnder16, type OwnAgeReader } from "./marketing-age.ts";
import { test } from "@projective/testing";

/**
 * marketing-age — the server's answer to "is this account in the no-Marketing band" (Decision #336,
 * ruling I4). The database's own bar (`comms.fn_marketing_barred`) is pinned by
 * `supabase/probes/under16_marketing.sql`; these pin the screen-side read and the dev position.
 */

const ME: ReadActor = { userId: "u-kid", contextId: "", contextType: "personal", accessToken: "t" };
const GUEST: ReadActor = { userId: "", contextId: "", contextType: "personal" };

/** A date of birth `years` years and `days` days before today, in UTC. */
function bornAgo(years: number, days = 0): string {
	const d = new Date();
	d.setUTCFullYear(d.getUTCFullYear() - years);
	d.setUTCDate(d.getUTCDate() - days);
	return d.toISOString().slice(0, 10);
}

const reads = (dob: string | null): OwnAgeReader => () => Promise.resolve({ dob, timezone: "UTC" });

test("isUnder16 — 13 to 15 is under; 16 on the birthday and 17 are not", async () => {
	assertEquals(await isUnder16(ME, null, reads(bornAgo(13))), true);
	assertEquals(await isUnder16(ME, null, reads(bornAgo(15, 300))), true);
	assertEquals(await isUnder16(ME, null, reads(bornAgo(16))), false);
	assertEquals(await isUnder16(ME, null, reads(bornAgo(17))), false);
});

test("isUnder16 — an unknown age, a failed read and a guest answer false (the database bars on its own)", async () => {
	assertEquals(await isUnder16(ME, null, reads(null)), false);
	assertEquals(await isUnder16(ME, null, () => Promise.resolve(null)), false);
	let asked = false;
	const spy: OwnAgeReader = () => {
		asked = true;
		return Promise.resolve({ dob: bornAgo(14), timezone: "UTC" });
	};
	assertEquals(await isUnder16(GUEST, null, spy), false);
	assertEquals(asked, false, "a guest is never read");
});

test("isUnder16 — the development age position answers alone", async () => {
	const adultRead = reads(bornAgo(30));
	assertEquals(await isUnder16(ME, "under16", adultRead), true);
	assertEquals(await isUnder16(ME, "minor", reads(bornAgo(14))), false);
	assertEquals(await isUnder16(ME, "adult", reads(bornAgo(14))), false);
});
