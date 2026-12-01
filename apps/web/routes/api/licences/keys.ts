import { define } from "@web/utils/state.ts";
import { RegistryBackendService } from "@server/services/catalogue/RegistryBackendService.ts";

/**
 * `GET /api/licences/keys` — the licence gateway's published key (MARKETPLACE SC9 phase 6, Decision
 * #656): the Ed25519 public key that signs every `LICENCE.projective.json` and every verdict of
 * `POST /api/licences/verify`, with its key id. Public halves only, open to anyone, so a kit or a buyer
 * verifies a statement without asking Projective. Briefly cacheable. An empty list while no key is
 * configured.
 */
export const handler = define.handlers({
	async GET() {
		const result = await RegistryBackendService.keys();
		return Response.json(
			{ algorithm: "Ed25519", canonicalization: "RFC 8785", keys: result.data ?? [] },
			{ headers: { "cache-control": "public, max-age=300", "x-content-type-options": "nosniff" } },
		);
	},
});
