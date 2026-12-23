import { define } from "@web/utils/state.ts";
import { SignInPictureParamsSchema } from "@projective/types/user";
import { MediaBackendService } from "@server/services/media/MediaBackendService.ts";

/**
 * `GET /api/media/sign-in-picture?p=&s=` — a person's Google picture, from the server's own small copy.
 *
 * Public, like the picture itself: a guest reads profiles too. The address is minted and signed by the
 * server (`signInPictureHref`), so nobody can have it fetch a picture of their choosing. A browser
 * keeps the answer for a day, and for a week more shows it while it asks again or while the server
 * cannot answer. `private`: a proxy in front keeps no copy of anyone's face, so the server's own is
 * the only one to lapse. Every refusal is bodiless and unstored, and the avatar then paints its default
 * picture.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const query = ctx.url.searchParams;
		const parsed = SignInPictureParamsSchema.safeParse({ p: query.get("p"), s: query.get("s") });
		if (!parsed.success) return refused(404);

		const result = await MediaBackendService.signInPicture(parsed.data);
		if (!result.ok || !result.data) return refused(result.status);

		const { bytes, contentType } = result.data;
		return new Response(bytes, {
			status: 200,
			headers: {
				"content-type": contentType,
				"content-length": String(bytes.byteLength),
				"cache-control":
					"private, max-age=86400, stale-while-revalidate=604800, stale-if-error=604800",
				"cross-origin-resource-policy": "same-origin",
				"content-security-policy": "default-src 'none'; sandbox",
				"x-robots-tag": "noindex",
			},
		});
	},
});

function refused(status: number): Response {
	return new Response(null, {
		status: status === 503 ? 503 : 404,
		headers: { "cache-control": "no-store" },
	});
}
