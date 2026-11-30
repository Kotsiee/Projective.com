import { define } from "@web/utils/state.ts";
import { IpTransferDeedBackendService } from "@server/services/legal/IpTransferDeedBackendService.ts";

/**
 * `GET /api/legal/transfer-keys` — the published keys of the signed transfer records (LEGAL LG4,
 * Decision #530 (c)): every Ed25519 public key a record has been signed with, and the one in use now,
 * each with its key id. Public halves only, open to anyone, so a record verifies without asking
 * Projective, and still does after the key is rotated. Briefly cacheable.
 */
export const handler = define.handlers({
	async GET() {
		const result = await IpTransferDeedBackendService.publicKeys();
		return Response.json(
			{ algorithm: "Ed25519", canonicalization: "RFC 8785", keys: result.data ?? [] },
			{
				status: result.status,
				headers: { "cache-control": "public, max-age=300", "x-content-type-options": "nosniff" },
			},
		);
	},
});
