/**
 * `@projective/render`, the page and island layer (Decision #756 (C)(3)): what a route, layout or
 * middleware file imports. `page` hands data to a route's page, `HttpError` answers with a status,
 * `createDefine` types a file's exports by the app's state. What an island or a client module
 * imports (`Partial`, `IS_BROWSER`, `asset`) is `@projective/render/runtime`.
 */

export type { Context, LayoutConfig, PageProps } from "./core/context.ts";
export {
	createDefine,
	type Define,
	type HandlerByMethod,
	type HandlerFn,
	type Method,
	type Middleware,
	page,
	type PageResponse,
	type RouteConfig,
	type RouteHandler,
} from "./core/handlers.ts";
export { type ErrorStatus, HttpError } from "./core/http-error.ts";
export { asset, IS_BROWSER } from "./core/runtime.ts";
