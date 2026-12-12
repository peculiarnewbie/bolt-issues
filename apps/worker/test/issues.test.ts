import { beforeEach, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/d1";
import { coreMigrations, migrate, users } from "@bolt-issues/core";
import { testD1 } from "@bolt-issues/core/testing";
import { authMigrations } from "@bolt-issues/auth";
import { app } from "../src/app";
import { resetAuthConfig } from "../src/authenticate";
import type { Env } from "../src/env";
import { services, useServices } from "../src/services";

let pokes: [string, number][];
let cookie = "";
let me = "";

const useEnv = async (env: Partial<Env>) => {
	const d1 = testD1();
	await migrate(d1, [...coreMigrations, ...authMigrations]);
	resetAuthConfig();
	useServices({
		env: {
			DB: d1,
			SYNC_ROOM: {},
			AUTH_SECRET: "a".repeat(32),
			...env,
		} as Env,
		db: drizzle(d1),
		waitUntil: () => {},
		poke: (team, version) => void pokes.push([team, version]),
	});
};

const request = (
	method: string,
	path: string,
	body?: unknown,
	mutationId?: string,
) =>
	app.handle(
		new Request(`http://localhost${path}`, {
			method,
			headers: {
				cookie,
				...(mutationId && { "Mutation-Id": mutationId }),
				...(body !== undefined && {
					"content-type": "application/json",
				}),
			},
			...(body !== undefined && { body: JSON.stringify(body) }),
		}),
	);

beforeEach(async () => {
	pokes = [];
	await useEnv({ LOCAL_SIGN_IN: "true" });
	// The first person to sign in locally is an admin.
	const signedIn = await request("POST", "/api/auth/local", {
		email: "jane@example.com",
		name: "Jane",
	});
	cookie = signedIn.headers.get("set-cookie")!.split(";")[0]!;
	me = (await call("GET", "/me")).json.id;
});

/** Calls the API as Jane, signed in locally as the admin. */
const call = async (
	method: string,
	path: string,
	body?: unknown,
	mutationId?: string,
) => {
	const response = await request(method, `/api/v1${path}`, body, mutationId);
	return { status: response.status, json: (await response.json()) as any };
};

test("a team's issues round-trip through the API and the pull", async () => {
	expect(
		(await call("POST", "/teams", { key: "web", name: "Web" })).json,
	).toEqual({ key: "WEB", version: 1 });
	const created = await call("POST", "/issues", {
		team: "WEB",
		title: "Ship it",
		priority: 2,
		criteria: ["It ships"],
	});
	expect(created.json).toMatchObject({ key: "WEB-1", version: 2 });

	const snapshot = (await call("GET", "/sync/teams/web")).json;
	expect(snapshot.mode).toBe("snapshot");
	expect(snapshot.issues).toHaveLength(1);

	const done = snapshot.states.find((s: any) => s.category === "done").id;
	expect(
		(await call("PATCH", "/issues/WEB-1", { stateId: done })).json,
	).toEqual({ version: 3 });
	const delta = (await call("GET", "/sync/teams/WEB?since=2")).json;
	expect(delta.issues.map((i: any) => i.closedAt !== null)).toEqual([true]);

	expect((await call("DELETE", "/issues/WEB-1")).json).toEqual({
		version: 4,
	});
	expect((await call("GET", "/sync/teams/WEB?since=3")).json.deletes).toEqual(
		[created.json.id],
	);
	expect(pokes.map(([, version]) => version)).toEqual([1, 2, 3, 4]);
});

test("comments, criteria, links and getIssue round-trip", async () => {
	await call("POST", "/teams", { key: "web", name: "Web" });
	const one = await call("POST", "/issues", {
		team: "WEB",
		title: "Ship it",
		body: "The **plan**.",
		priority: 2,
		criteria: ["It ships"],
	});
	const two = await call("POST", "/issues", {
		team: "WEB",
		title: "Track it",
	});
	expect([one.json.key, two.json.key]).toEqual(["WEB-1", "WEB-2"]);

	const comment = await call("POST", "/issues/WEB-1/comments", {
		body: "On it",
	});
	expect(comment.json).toMatchObject({ version: 4 });
	expect(comment.json.id).toBeString();
	const edited = await call("PATCH", `/comments/${comment.json.id}`, {
		body: "On it, properly",
	});
	expect(edited.json).toEqual({ version: 5 });
	const comments = await call("GET", "/issues/WEB-1/comments");
	expect(comments.json).toHaveLength(1);
	expect(comments.json[0]).toMatchObject({ body: "On it, properly" });
	expect(comments.json[0].editedAt).toBeString();

	const detail = (await call("GET", "/issues/WEB-1")).json;
	const criterion = detail.criteria[0];
	const checked = await call("PATCH", `/criteria/${criterion.id}`, {
		done: true,
	});
	expect(checked.json).toEqual({ version: 6 });
	const addedCriterion = await call("POST", "/issues/WEB-1/criteria", {
		text: "Tests pass",
	});
	expect(addedCriterion.json).toMatchObject({ version: 7 });

	const linked = await call("POST", "/issues/WEB-1/links", {
		target: "web-2",
		role: "blocks",
	});
	expect(linked.json).toEqual({ version: 8 });

	const full = (await call("GET", "/issues/WEB-1")).json;
	expect(full).toMatchObject({
		key: "WEB-1",
		team: "WEB",
		title: "Ship it",
		body: "The **plan**.",
		lease: null,
		parent: null,
	});
	expect(full.criteria.map((c: any) => [c.text, c.done])).toEqual([
		["It ships", true],
		["Tests pass", false],
	]);
	expect(full.links).toEqual([{ target: "WEB-2", role: "blocks" }]);
	expect(full.incoming).toEqual([]);
	expect(full.events.map((e: any) => e.kind)).toEqual([
		"linked",
		"criterion_added",
		"criterion_checked",
		"comment_edited",
		"commented",
		"created",
	]);
	const otherSide = (await call("GET", "/issues/WEB-2")).json;
	expect(otherSide.incoming).toEqual([
		expect.objectContaining({ key: "WEB-1", role: "blocks" }),
	]);

	const unlinked = await call("DELETE", "/issues/WEB-1/links?target=WEB-2");
	expect(unlinked.json).toEqual({ version: 9 });
	const removed = await call("DELETE", `/criteria/${addedCriterion.json.id}`);
	expect(removed.json).toEqual({ version: 10 });
	const deletedComment = await call("DELETE", `/comments/${comment.json.id}`);
	expect(deletedComment.json).toEqual({ version: 11 });
	expect((await call("GET", "/issues/WEB-1/comments")).json).toEqual([]);

	const found = await call("GET", "/issues?team=WEB&agentReady=true");
	expect(found.json).toEqual([]);
	const listed = await call("GET", "/issues?search=ship&limit=1");
	expect(listed.json).toHaveLength(1);
	expect(listed.json[0]).toMatchObject({
		key: "WEB-1",
		priority: 2,
		lease: null,
	});

	const badLink = await call("POST", "/issues/WEB-1/links", {
		target: "WEB-1",
	});
	expect(badLink.status).toBe(422);
	expect(badLink.json.detail).toContain("can't link to itself");
});

test("labels, states and views round-trip", async () => {
	await call("POST", "/teams", { key: "web", name: "Web" });
	const label = await call("POST", "/teams/WEB/labels", {
		name: "bug",
		color: "#d33f33",
	});
	expect(label.json).toMatchObject({ version: 2 });
	const clash = await call("POST", "/teams/WEB/labels", {
		name: "bug",
		color: "#00ff00",
	});
	expect([clash.status, clash.json.detail]).toEqual([
		409,
		expect.stringContaining('"bug"'),
	]);
	await call("POST", "/issues", {
		team: "WEB",
		title: "Broken",
		labelIds: [label.json.id],
	});
	const renamed = await call("PATCH", `/labels/${label.json.id}`, {
		color: "#ff0000",
	});
	expect(renamed.json).toEqual({ version: 4 });
	const deleted = await call("DELETE", `/labels/${label.json.id}`);
	expect(deleted.json).toEqual({ version: 5 });
	expect((await call("GET", "/teams/WEB/labels")).json).toEqual([]);
	expect((await call("GET", "/issues/WEB-1")).json.labelIds).toEqual([]);

	const qa = await call("POST", "/teams/WEB/states", {
		name: "QA",
		category: "started",
		wipLimit: 3,
	});
	expect(qa.json).toMatchObject({ version: 6 });
	const todo = (await call("GET", "/sync/teams/WEB")).json.states.find(
		(s: any) => s.category === "unstarted",
	);
	const stillBlocked = await call("DELETE", `/states/${todo.id}`);
	expect(stillBlocked.status).toBe(422);
	expect(stillBlocked.json.detail).toContain("still has 1 issue");
	const moved = await call(
		"DELETE",
		`/states/${todo.id}?moveTo=${qa.json.id}`,
	);
	expect(moved.json).toEqual({ version: 7 });
	const stateGone = await call(
		"DELETE",
		`/states/${qa.json.id}?moveTo=${(await call("GET", "/sync/teams/WEB")).json.states.find((s: any) => s.category === "review").id}`,
	);
	expect(stateGone.status).toBe(200);

	expect((await call("GET", "/teams/WEB/view")).json).toEqual({
		view: null,
	});
	const saved = await call("PUT", "/teams/WEB/view", {
		view: { filter: "open", sort: "priority" },
	});
	expect(saved.json).toEqual({
		view: { filter: "open", sort: "priority" },
	});
	expect((await call("GET", "/teams/WEB/view")).json).toEqual(saved.json);
});

test("an agent's loop: next, work, release", async () => {
	await call("POST", "/teams", { key: "web", name: "Web" });
	expect((await call("POST", "/teams/WEB/next", {})).json).toEqual({
		issue: null,
	});
	await call("POST", "/issues", {
		team: "WEB",
		title: "Ship it",
		agentReady: true,
	});
	const next = await call("POST", "/teams/WEB/next", {
		label: "Claude Code",
	});
	expect(next.json.issue).toMatchObject({ key: "WEB-1", title: "Ship it" });
	expect((await call("POST", "/issues/WEB-1/claim", {})).json).toMatchObject({
		key: "WEB-1",
		renewed: true,
	});

	const pulled = (await call("GET", "/sync/teams/WEB")).json;
	expect(pulled.issues[0].lease).toMatchObject({
		holderId: me,
		label: "Claude Code",
	});
	const review = pulled.states.find((s: any) => s.name === "In Review").id;
	await call("POST", "/issues/WEB-1/comments", { body: "PR is up." });
	const released = await call("POST", "/issues/WEB-1/release", {
		stateId: review,
	});
	expect(released.status).toBe(200);

	const issue = (await call("GET", "/issues/WEB-1")).json;
	expect(issue.lease).toBeNull();
	expect(issue.stateId).toBe(review);
	const comments = (await call("GET", "/issues/WEB-1/comments")).json;
	expect(comments[0].label).toBe("Claude Code");
	expect(
		(await call("POST", "/issues/WEB-1/claim", { lable: "x" })).json.detail,
	).toContain('"lable" isn\'t a field of the body');
});

test("domain refusals are problem details", async () => {
	const missing = await call("PATCH", "/issues/WEB-9", { title: "x" });
	expect(missing).toEqual({
		status: 404,
		json: expect.objectContaining({ detail: "There's no issue WEB-9." }),
	});
	await call("POST", "/teams", { key: "WEB", name: "Web" });
	const twice = await call("POST", "/teams", { key: "WEB", name: "Web" });
	expect([twice.status, twice.json.detail]).toEqual([
		409,
		"There's already a team WEB.",
	]);
});

test("without a session, nothing is readable", async () => {
	cookie = "";
	expect((await call("GET", "/sync/teams/WEB")).status).toBe(401);
	cookie = "session=forged.value";
	expect((await call("GET", "/me")).status).toBe(401);
});

test("local sign-in is off unless LOCAL_SIGN_IN is set", async () => {
	await useEnv({});
	cookie = "";
	const response = await request("POST", "/api/auth/local", {
		email: "jane@example.com",
	});
	expect(response.status).toBe(404);
	expect((await call("GET", "/meta")).json.signIn).toEqual([]);
});

test("a second session gets the holder's display name and actionable lease conflict", async () => {
	await call("POST", "/teams", { key: "WEB", name: "Web" });
	await call("POST", "/issues", { team: "WEB", title: "Ship it" });
	await call("POST", "/issues/WEB-1/claim", { label: "Laptop" });
	const second = await request("POST", "/api/auth/local", {
		email: "jane@example.com",
		name: "Jane",
	});
	cookie = second.headers.get("set-cookie")!.split(";")[0]!;
	const conflict = await call("POST", "/issues/WEB-1/claim", {});
	expect(conflict.status).toBe(409);
	expect(conflict.json.detail).toContain("Laptop (for Jane)");
	expect(conflict.json.detail).toContain("nextIssue");
	expect(pokes.map(([, version]) => version)).toEqual([1, 2, 3]);
});

test("HTTP retries preserve one create and its response after later edits", async () => {
	await call("POST", "/teams", { key: "WEB", name: "Web" });
	const input = { team: "WEB", title: "Ship it" };
	const create = () => call("POST", "/issues", input, "retry");
	const [a, b] = await Promise.all([create(), create()]);
	expect(a.status).toBe(200);
	expect(b).toEqual(a);
	expect(pokes).toEqual([
		["WEB", 1],
		["WEB", 2],
	]);
	expect((await call("GET", "/issues/WEB-1")).json.events).toHaveLength(1);
	await call("PATCH", "/issues/WEB-1", { title: "Changed" }, "retry");
	expect(await create()).toEqual(a);
	expect(
		(await call("POST", "/issues", { ...input, title: "Other" }, "retry"))
			.status,
	).toBe(409);
	expect((await call("POST", "/issues", input, "bad id")).status).toBe(422);
	expect((await call("GET", "/issues/WEB-1")).json.title).toBe("Changed");
});

test("people management can safely replay an invite and its withdrawal", async () => {
	const path = "/people/invites";
	const email = "eli@example.com";
	const invite = () => call("POST", path, { email }, "invite");
	const remove = () =>
		call(
			"DELETE",
			path + "?email=" + encodeURIComponent(email),
			undefined,
			"withdraw",
		);
	const first = await invite();
	expect(first.status).toBe(200);
	expect((await remove()).status).toBe(200);
	expect(await invite()).toEqual(first);
	expect((await remove()).status).toBe(200);
	expect((await call("GET", path)).json.invites).toEqual([]);
});

test("a valid cached session cannot replay after its role is revoked", async () => {
	const create = () =>
		call("POST", "/teams", { key: "WEB", name: "Web" }, "create");
	expect((await create()).status).toBe(200);
	await services().db.update(users).set({ role: "viewer" });
	expect((await create()).status).toBe(403);
	expect(pokes).toEqual([["WEB", 1]]);
});

test("team counts are opt-in for the overview", async () => {
	await call("POST", "/teams", { key: "WEB", name: "Web" });
	await call("POST", "/issues", {
		team: "WEB",
		title: "One",
		agentReady: true,
	});
	expect((await call("GET", "/teams")).json).toEqual([
		{ key: "WEB", name: "Web" },
	]);
	expect((await call("GET", "/teams?overview=true")).json).toEqual([
		{
			key: "WEB",
			name: "Web",
			open: 1,
			inProgress: 0,
			inReview: 0,
			agentReady: 1,
			yours: 0,
		},
	]);
});
