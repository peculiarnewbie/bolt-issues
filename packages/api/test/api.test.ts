import { describe, expect, test } from "bun:test";
import { Elysia, t } from "elysia";
import {
	CORE_PERMISSIONS,
	checkContract,
	createAuth,
	defineModule,
	enabledModules,
	operations,
	permissionsFor,
	problems,
	type Actor,
	type Permission,
} from "../src";

const actorWith = (
	permissions: Permission[],
	kind: "session" | "token" = "session",
): Actor => ({
	userId: "u-jane",
	role: "member",
	permissions: new Set(permissions),
	via: kind === "token" ? "Executor" : "web",
	credential: { kind, id: "c1" },
});

/** A bearer token names a fixture actor, so each test picks its caller. */
const callers: Record<string, Actor> = {
	reader: actorWith(["issues.read"]),
	writer: actorWith(["issues.read", "issues.write"]),
	"read-token": actorWith(["issues.read"], "token"),
};
const auth = createAuth(async (request) => {
	const token = request.headers.get("authorization")?.slice(7) ?? "";
	const actor = callers[token];
	return actor ? { actor } : null;
});

const op = operations("issues");
const issues = new Elysia({ prefix: "/issues" })
	.use(auth)
	.get(
		"/:key",
		{
			...op({
				id: "getIssue",
				summary: "Get an issue",
				description: "Returns one issue by key.",
				permission: "issues.read",
				agent: "read",
			}),
			response: t.Object({ key: t.String(), reader: t.String() }),
			params: t.Object({ key: t.String() }),
		},
		({ params, actor }) => ({ key: params.key, reader: actor.userId }),
	)
	.post(
		"/:key/comments",
		{
			...op({
				id: "addIssueComment",
				summary: "Comment on an issue",
				description: "Adds a comment.",
				permission: "issues.write",
				agent: "write",
			}),
			params: t.Object({ key: t.String() }),
			body: t.Object({ body: t.String({ minLength: 1 }) }),
			response: t.Object({ length: t.Integer(), by: t.String() }),
		},
		({ body, actor }) => ({ length: body.body.length, by: actor.via }),
	)
	.get(
		"/health",
		{
			...op({
				id: "health",
				summary: "Health",
				description: "Always ok.",
				permission: "public",
				agent: "read",
			}),
			response: t.Object({ ok: t.Boolean() }),
		},
		() => ({ ok: true }),
	);

const app = new Elysia({ prefix: "/api/v1", normalize: false })
	.use(problems)
	.use(issues);

const call = async (
	path: string,
	init: { token?: string; body?: unknown } = {},
) => {
	const headers = new Headers();
	if (init.token) headers.set("authorization", `Bearer ${init.token}`);
	if (init.body !== undefined)
		headers.set("content-type", "application/json");
	const response = await app.handle(
		new Request(`http://local/api/v1${path}`, {
			method: init.body === undefined ? "GET" : "POST",
			headers,
			...(init.body === undefined
				? {}
				: { body: JSON.stringify(init.body) }),
		}),
	);
	return { status: response.status, json: (await response.json()) as any };
};

describe("permission", () => {
	test("no credential is 401, with what to send", async () => {
		const { status, json } = await call("/issues/WEB-1");
		expect(status).toBe(401);
		expect(json.detail).toContain("Authorization: Bearer");
	});

	test("a missing permission is 403 and names it", async () => {
		const { status, json } = await call("/issues/WEB-1/comments", {
			token: "reader",
			body: { body: "hi" },
		});
		expect(status).toBe(403);
		expect(json.detail).toContain("issues.write");
		expect(json.detail).toContain("Ask an admin");
	});

	test("a token missing a scope is told to use another token", async () => {
		const { json } = await call("/issues/WEB-1/comments", {
			token: "read-token",
			body: { body: "hi" },
		});
		expect(json.detail).toContain("this token doesn't carry it");
	});

	test("the handler gets a typed actor", async () => {
		expect(await call("/issues/WEB-1", { token: "reader" })).toEqual({
			status: 200,
			json: { key: "WEB-1", reader: "u-jane" },
		});
	});

	test("public operations need no credential", async () => {
		expect((await call("/issues/health")).status).toBe(200);
	});
});

describe("validation", () => {
	test("an unknown field is refused, naming the real ones", async () => {
		const { status, json } = await call("/issues/WEB-1/comments", {
			token: "writer",
			body: { body: "hi", bdy: "typo" },
		});
		expect(status).toBe(422);
		expect(json.detail).toBe(
			`"bdy" isn't a field of the body. Fields: body.`,
		);
	});

	test("a missing field is named", async () => {
		const { json } = await call("/issues/WEB-1/comments", {
			token: "writer",
			body: {},
		});
		expect(json.detail).toBe(`The body is missing "body". Fields: body.`);
	});

	test("a bad value says which field and why", async () => {
		const { json } = await call("/issues/WEB-1/comments", {
			token: "writer",
			body: { body: "" },
		});
		expect(json.detail).toStartWith(`The body field "body" must`);
	});
});

describe("contract rules", () => {
	test("the example routes follow them", () => {
		expect(checkContract(app)).toEqual([]);
	});

	test("broken routes are named", () => {
		const bad = new Elysia()
			.use(auth)
			.get("/bare", () => "no op")
			.post(
				"/a/:key",
				{
					...op({
						id: "getIssue",
						summary: "s",
						description: "d",
						permission: "issues.read",
						agent: "read",
					}),
					params: t.Object({ key: t.String() }),
					body: t.Object({ key: t.String() }),
				},
				() => "",
			)
			.get(
				"/b",
				{
					...op({
						id: "getIssue",
						summary: "s",
						description: "d",
						permission: "issues.write",
						agent: "write",
					}),
				},
				() => "",
			);
		expect(checkContract(bad)).toEqual([
			"GET /bare: declare it with op() (missing operationId,summary,description,x-permission,x-agent)",
			"POST /a/:key: declare a response schema",
			'POST /a/:key: a "read" operation must be a GET',
			'POST /a/:key: "key" is in both params and body',
			"GET /b: declare a response schema",
			"GET /b: operationId getIssue is also POST /a/:key",
			'GET /b: a GET must be agent "read"',
		]);
	});
});

describe("permissions and modules", () => {
	test("a token is narrowed to its scopes, and never gets browser-only ones", () => {
		const admin = permissionsFor(CORE_PERMISSIONS, "admin", [
			"issues.read",
			"people.admin",
		]);
		expect([...admin]).toEqual(["issues.read"]);
		expect([...permissionsFor(CORE_PERMISSIONS, "viewer")]).toEqual([
			"issues.read",
		]);
	});

	test("a module is on only when its bindings are set", () => {
		type Env = { ARTIFACTS?: object; GITHUB_APP_ID?: string };
		const git = defineModule<Env>({ name: "git", requires: ["ARTIFACTS"] });
		const github = defineModule<Env>({
			name: "github",
			requires: ["GITHUB_APP_ID"],
		});
		const on = enabledModules([git, github], {
			ARTIFACTS: {},
			GITHUB_APP_ID: "",
		});
		expect(on.map((m) => m.name)).toEqual(["git"]);
	});
});
