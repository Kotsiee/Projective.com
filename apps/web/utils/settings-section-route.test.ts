import { assertEquals } from "@std/assert";
import {
	AGE_RESTRICTED_REASON,
	RESTRICTED_REFUSAL,
	type UserContext,
} from "@projective/types/auth";
import type { SettingsSectionKey } from "@projective/types/settings";
import { SETTINGS_SECTION_KEYS } from "@features/settings/core/settings-registry.ts";
import { handler as sectionRoute } from "../routes/api/settings/[section].ts";
import type { State } from "./state.ts";
import { test } from "@projective/testing";

/**
 * `GET /api/settings/:section` (IDENTITY LOW1 item 3, IW-L5): the contextual modal's read refuses a
 * restricted (13–17) account the adult-only sections — billing, verification, scheduling — with the
 * same 403 every other buy/sell route answers (`refuseIfRestricted`), as the `(dashboard)` guard
 * already refuses their console pages. Every other section still answers a minor, and an adult is
 * answered every section. The reads run with no database (`deno test` grants no network), so an
 * admitted section answers `200` with whatever it could read.
 */

// #region Harness
type Handler = (ctx: unknown) => Response | Promise<Response>;

const ADULT_ONLY: readonly SettingsSectionKey[] = ["billing", "verification", "scheduling"];

function persona(restricted: boolean): State {
	return {
		userContext: {
			userId: "u-sam",
			contextType: "personal",
			contextId: "u-sam",
			restricted,
		} as UserContext,
	};
}

async function read(
	section: string,
	state: State,
): Promise<{ status: number; body: Record<string, unknown> }> {
	const url = new URL(`https://app.example.test/api/settings/${section}`);
	const res = await (sectionRoute as unknown as Record<string, Handler>).GET({
		req: new Request(url),
		url,
		params: { section },
		state,
	});
	return { status: res.status, body: await res.json() };
}
// #endregion

test("a restricted account is refused each adult-only section with the age 403", async () => {
	for (const section of ADULT_ONLY) {
		const { status, body } = await read(section, persona(true));
		assertEquals(status, 403, section);
		assertEquals(body.ok, false);
		assertEquals(body.message, RESTRICTED_REFUSAL);
		assertEquals(body.details, { reason: AGE_RESTRICTED_REASON });
		assertEquals(body.data, undefined, `${section} leaked a payload`);
	}
});

test("a restricted account still reads every other section", async () => {
	for (const section of SETTINGS_SECTION_KEYS.filter((key) => !ADULT_ONLY.includes(key))) {
		const { status, body } = await read(section, persona(true));
		assertEquals(status, 200, section);
		assertEquals(body.ok, true);
	}
});

test("an adult reads the adult-only sections", async () => {
	for (const section of ADULT_ONLY) {
		const { status, body } = await read(section, persona(false));
		assertEquals(status, 200, section);
		assertEquals((body.data as { section?: string } | undefined)?.section, section);
	}
});

test("a guest is a 401 and an unknown section a 404, before the age gate", async () => {
	assertEquals((await read("billing", {})).status, 401);
	assertEquals((await read("payouts", persona(true))).status, 404);
});
