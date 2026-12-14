import { assertEquals, assertThrows } from "@std/assert";
import {
	buildRouteTable,
	compareRoutePrecedence,
	freshPattern,
	matchKind,
	parseSegment,
	routeIdOf,
	routeParams,
	urlSegments,
} from "@features/http/core/route-table.ts";
import { test } from "@projective/testing";

// #region Helpers

function segmentsOf(id: string) {
	return urlSegments(id.slice(1).split("/").map((s) => parseSegment(s, id)), id);
}

const noop = () => Promise.resolve({});

// #endregion

// #region Segments and patterns

test("route-table: each segment syntax maps to Fresh's pattern", () => {
	assertEquals(freshPattern(segmentsOf("/api/projects/[id]")), "/api/projects/:id");
	assertEquals(freshPattern(segmentsOf("/api/registry/[...path]")), "/api/registry/:path*");
	assertEquals(freshPattern(segmentsOf("/api/(group)/help/index")), "/api/help");
	assertEquals(freshPattern(segmentsOf("/index")), "/");
	assertEquals(matchKind(segmentsOf("/api/help")), "static");
	assertEquals(matchKind(segmentsOf("/api/x/[id]")), "dynamic");
	assertEquals(matchKind(segmentsOf("/api/x/[...rest]")), "catchAll");
});

test("route-table: syntax Fresh routes differently is refused, not guessed", () => {
	for (
		const id of [
			"/api/[[opt]]",
			"/api/[id]-x",
			"/api/[a][b]",
			"/api/[...rest]/more",
			"/api/index/x",
		]
	) {
		assertThrows(() => segmentsOf(id), SyntaxError);
	}
});

test("route-table: route ids skip special, test and private files", () => {
	assertEquals(routeIdOf("/routes/api/help/index.ts", "/routes"), "/api/help/index");
	assertEquals(routeIdOf("/routes/api/_middleware.ts", "/routes"), null);
	assertEquals(routeIdOf("/routes/_error.tsx", "/routes"), null);
	assertEquals(routeIdOf("/routes/api/x.test.ts", "/routes"), null);
	assertEquals(routeIdOf("/routes/api/x_test.ts", "/routes"), null);
	assertEquals(routeIdOf("/routes/api/(_islands)/x.tsx", "/routes"), null);
	assertEquals(routeIdOf("/routes/api/notes.md", "/routes"), null);
	assertEquals(routeIdOf("/other/api/x.ts", "/routes"), null);
});

// #endregion

// #region Params

test("route-table: params decode as Fresh's decodeURI does", () => {
	const segments = segmentsOf("/api/x/[id]/[...rest]");
	const params = routeParams(segments, "/api/x/a%20b/one/two%2Fthree");
	assertEquals({ ...params }, { id: "a b", rest: "one/two%2Fthree" });
	assertEquals(Object.getPrototypeOf(params), null);
	assertEquals({ ...routeParams(segments, "/api/x/a") }, { id: "a", rest: "" });
});

// #endregion

// #region Precedence

test("route-table: statics first, then literal before param before catch-all", () => {
	const ids = [
		"/api/x/[...rest]",
		"/api/x/[id]",
		"/api/x/[id]/edit",
		"/api/x/new",
		"/api/x/[id2]",
		"/api/x/[id]/[...rest]",
	];
	const sorted = ids
		.map((id) => ({ id, segments: segmentsOf(id) }))
		.sort((a, b) => compareRoutePrecedence(a.segments, b.segments))
		.map((r) => r.id);
	assertEquals(sorted, [
		"/api/x/new",
		"/api/x/[id2]",
		"/api/x/[id]/edit",
		"/api/x/[id]/[...rest]",
		"/api/x/[id]",
		"/api/x/[...rest]",
	]);
});

// #endregion

// #region Table

test("route-table: each route runs its directories' middleware, outermost first", () => {
	const table = buildRouteTable({
		root: "/routes",
		scope: "/api/",
		routes: {
			"/routes/api/auth/login.ts": noop,
			"/routes/api/auth/index.ts": noop,
			"/routes/api/other.ts": noop,
			"/routes/api/x/[id]/index.ts": noop,
			"/routes/api/x/list.ts": noop,
			"/routes/page.tsx": noop,
		},
		middlewares: {
			"/routes/_middleware.ts": { default: "root" },
			"/routes/api/_middleware.ts": { default: ["api-a", "api-b"] },
			"/routes/api/auth/_middleware.ts": { default: "auth" },
			"/routes/api/x/[id]/_middleware.ts": { default: "x-id" },
		},
	});
	const chains = Object.fromEntries(table.routes.map((r) => [r.id, r.middlewares]));
	assertEquals(chains, {
		"/api/auth/login": ["root", "api-a", "api-b", "auth"],
		"/api/auth/index": ["root", "api-a", "api-b", "auth"],
		"/api/x/[id]/index": ["root", "api-a", "api-b", "x-id"],
		"/api/x/list": ["root", "api-a", "api-b"],
		"/api/other": ["root", "api-a", "api-b"],
	} as Record<string, string[]>);
});

test("route-table: two files answering one pattern fail the build", () => {
	assertThrows(
		() =>
			buildRouteTable({
				root: "/routes",
				scope: "/api/",
				routes: { "/routes/api/help.ts": noop, "/routes/api/help/index.ts": noop },
				middlewares: {},
			}),
		Error,
		"both answer /api/help",
	);
});

// #endregion
