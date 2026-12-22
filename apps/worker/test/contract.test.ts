import { expect, test } from "bun:test";
import { createIssues } from "@bolt-issues/core/issues";
import { testD1 } from "@bolt-issues/core/testing";
import { checkContract } from "@bolt-issues/api";
import { app } from "../src/app";

test("every route follows the API rules", () => {
	expect(checkContract(app)).toEqual([]);
});

test("the OpenAPI document carries what agent gateways read", async () => {
	const response = await app.handle(new Request("http://local/openapi.json"));
	const spec = (await response.json()) as {
		paths: Record<string, Record<string, Record<string, unknown>>>;
	};
	expect(spec.paths["/api/v1/me"]?.get).toMatchObject({
		operationId: "getMe",
		"x-permission": "signed-in",
		"x-agent": "read",
	});
});

test("the embedded operations enforce the same grants as their HTTP counterparts", async () => {
	const response = await app.handle(new Request("http://local/openapi.json"));
	const spec = (await response.json()) as {
		paths: Record<
			string,
			Record<string, { operationId: string; "x-permission": string }>
		>;
	};
	const grants = new Map(
		Object.values(spec.paths).flatMap((path) =>
			Object.values(path).map(
				(op) => [op.operationId, op["x-permission"]] as const,
			),
		),
	);
	const checked: string[] = [];
	const client = createIssues({
		db: testD1(),
		authorize: (_, permission) => {
			checked.push(permission);
			return false;
		},
	}).forActor({ userId: "jane", credentialId: "session", via: "web" });
	for (const [name, method] of Object.entries(client)) {
		checked.length = 0;
		// No arguments or DB schema needed. Policy must run before any
		// handler reads the arguments or touches the database.
		await expect(Reflect.apply(method, client, [])).rejects.toMatchObject({
			status: 403,
		});
		if (name === "expireLeases" || name === "listStates") continue;
		expect(checked, name).toEqual([grants.get(name)!]);
	}
});

test("HTTP requests in the guides exist in the installed API", async () => {
	const response = await app.handle(new Request("http://local/openapi.json"));
	const spec = (await response.json()) as {
		paths: Record<string, Record<string, unknown>>;
	};
	const routes = Object.entries(spec.paths).map(([template, methods]) => ({
		path: new RegExp(
			"^" +
				template.replace(/\/$/, "").replace(/\{[^}]+\}/g, "[^/]+") +
				"/?$",
		),
		methods,
	}));
	for (const guide of ["api", "agents", "media", "apps"]) {
		const markdown = await Bun.file(
			new URL("../../../docs/" + guide + ".md", import.meta.url),
		).text();
		const requests = [
			...markdown.matchAll(
				/\b(GET|POST|PATCH|PUT|DELETE) (\/api\/v1\/[a-z0-9/_-]+)/gi,
			),
		];
		expect(requests.length).toBeGreaterThan(0);
		for (const [example, method, path] of requests) {
			expect(
				routes.some(
					(route) =>
						route.path.test(path!) &&
						method!.toLowerCase() in route.methods,
				),
				example,
			).toBe(true);
		}
	}
});
