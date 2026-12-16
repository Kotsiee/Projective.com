/**
 * The app's server bundle, which `npm run build` writes to `apps/web/_fresh/server.js`
 * (`packages/render/core/vite-plugin.ts`). Declared here so `deploy/server.ts` type-checks in a
 * checkout that has no build.
 */
declare module "*/_fresh/server.js" {
	const app: { fetch(request: Request, info?: unknown): Response | Promise<Response> };
	export default app;
}
