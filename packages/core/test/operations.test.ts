import { beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import {
	addComment,
	addCriterion,
	coreMigrations,
	createIssue,
	createLabel,
	createState,
	createTeam,
	deleteComment,
	deleteLabel,
	deleteState,
	editComment,
	getIssue,
	getView,
	linkIssue,
	listComments,
	listIssues,
	listLabels,
	migrate,
	pullTeam,
	removeCriterion,
	saveView,
	statesOfTeam,
	unlinkIssue,
	updateCriterion,
	updateIssue,
	updateLabel,
	updateState,
	issueEvents,
	issues,
	leases,
	type WriteContext,
} from "../src";
import { testD1 } from "./d1";

const NOW = "2026-12-11T12:00:00.000Z";
let context: WriteContext;
let other: WriteContext;
let pokes: [string, number][];

beforeEach(async () => {
	const d1 = testD1();
	await migrate(d1, coreMigrations);
	pokes = [];
	const db = drizzle(d1);
	context = {
		db,
		author: {
			userId: "u-jane",
			via: "Executor",
			credentialId: "t-jane",
			label: "Claude Code",
		},
		onWrite: (team, version) => void pokes.push([team, version]),
		now: () => new Date(NOW),
	};
	other = {
		...context,
		author: { userId: "u-omar", via: "web", credentialId: "s-omar" },
	};
	await createTeam(context, { key: "web", name: "Web" });
});

const pull = (since: number | null) =>
	pullTeam(context.db, "WEB", since, { now: NOW });

const stateId = async (name: string) =>
	(await statesOfTeam(context.db, "WEB")).find((s) => s.name === name)!.id;

const kinds = async (issueId?: string) => {
	const rows = await context.db.select().from(issueEvents);
	return rows
		.filter((r) => issueId === undefined || r.issueId === issueId)
		.map((r) => r.kind);
};

describe("comments", () => {
	test("add, list oldest first, edit and delete, authored", async () => {
		await createIssue(context, { team: "WEB", title: "Discuss" });
		const first = await addComment(context, "WEB-1", {
			body: "First thought",
		});
		await addComment(context, "WEB-1", "Second thought");
		let comments = await listComments(context.db, "WEB-1");
		expect(comments.map((c) => c.body)).toEqual([
			"First thought",
			"Second thought",
		]);
		expect(comments[0]).toMatchObject({
			id: first.id,
			authorId: "u-jane",
			via: "Executor",
			label: "Claude Code",
			editedAt: null,
		});
		// Someone else's comment carries their via and no label.
		await addComment(other, "WEB-1", "Omar here");
		comments = await listComments(context.db, "WEB-1");
		expect(comments[2]).toMatchObject({
			authorId: "u-omar",
			via: "web",
			label: null,
		});

		const edited = await editComment(context, first.id, {
			body: "First thought, revised",
		});
		expect(edited.version).toBe(first.version + 3);
		comments = await listComments(context.db, "WEB-1");
		expect(comments[0]).toMatchObject({
			body: "First thought, revised",
			editedAt: NOW,
		});

		const removed = await deleteComment(context, first.id);
		expect(removed.version).toBeGreaterThan(edited.version);
		comments = await listComments(context.db, "WEB-1");
		expect(comments.map((c) => c.body)).toEqual([
			"Second thought",
			"Omar here",
		]);
		expect(await kinds()).toContain("commented");
		expect(await kinds()).toContain("comment_edited");
		expect(await kinds()).toContain("comment_deleted");
		// The pull touched the issue at the comment's version.
		const delta = await pull(edited.version);
		expect(delta.issues.map((i) => i.updatedAt)).toEqual([NOW]);
	});

	test("only the author may edit or delete, with a 403", async () => {
		await createIssue(context, { team: "WEB", title: "Mine" });
		const { id } = await addComment(context, "WEB-1", "Jane's");
		await expect(
			editComment(other, id, { body: "Omar's edit" }),
		).rejects.toMatchObject({
			status: 403,
			message: "Only the comment's author can edit it.",
		});
		await expect(deleteComment(other, id)).rejects.toMatchObject({
			status: 403,
			message: "Only the comment's author can delete it.",
		});
		await expect(
			addComment(context, "WEB-1", { body: "  " }),
		).rejects.toThrow("A comment needs a body.");
		await expect(listComments(context.db, "WEB-9")).rejects.toThrow(
			"There's no issue WEB-9.",
		);
	});
});

describe("criteria", () => {
	test("add after the last, check, uncheck, edit, remove", async () => {
		const { id } = await createIssue(context, {
			team: "WEB",
			title: "Ship",
			criteria: ["It ships"],
		});
		const added = await addCriterion(context, "WEB-1", {
			text: "Tests pass",
		});
		let detail = await getIssue(context.db, "WEB-1");
		expect(detail.criteria.map((c) => [c.text, c.position])).toEqual([
			["It ships", 0],
			["Tests pass", 1],
		]);

		await updateCriterion(context, added.id, { done: true });
		detail = await getIssue(context.db, "WEB-1");
		expect(detail.criteria[1]).toMatchObject({
			done: true,
			doneBy: "u-jane",
			doneAt: NOW,
		});

		await updateCriterion(context, added.id, { done: false });
		detail = await getIssue(context.db, "WEB-1");
		expect(detail.criteria[1]).toMatchObject({
			done: false,
			doneBy: null,
			doneAt: null,
		});

		await updateCriterion(context, added.id, { text: "Tests all pass" });
		detail = await getIssue(context.db, "WEB-1");
		expect(detail.criteria[1]!.text).toBe("Tests all pass");

		// A no-op returns the current version without a bump or a poke.
		const before = (await pull(null)).version;
		const pokesBefore = pokes.length;
		const noop = await updateCriterion(context, added.id, {
			text: " Tests all pass ",
			done: false,
		});
		expect(noop.version).toBe(before);
		expect(pokes.length).toBe(pokesBefore);

		await removeCriterion(context, added.id);
		detail = await getIssue(context.db, "WEB-1");
		expect(detail.criteria.map((c) => c.text)).toEqual(["It ships"]);
		expect(await kinds(id)).toEqual([
			"created",
			"criterion_added",
			"criterion_checked",
			"criterion_unchecked",
			"criterion_edited",
			"criterion_removed",
		]);
	});

	test("refusals: unknown criterion and empty text", async () => {
		await createIssue(context, { team: "WEB", title: "Ship" });
		await expect(
			updateCriterion(context, "nope", { done: true }),
		).rejects.toThrow("There's no criterion nope.");
		await expect(removeCriterion(context, "nope")).rejects.toThrow(
			"There's no criterion nope.",
		);
		await expect(
			addCriterion(context, "WEB-1", { text: " " }),
		).rejects.toThrow("A criterion needs text.");
	});
});

describe("links", () => {
	test("issue keys, URLs and module refs; upsert changes the role", async () => {
		await createIssue(context, { team: "WEB", title: "One" });
		await createIssue(context, { team: "WEB", title: "Two" });
		await linkIssue(context, "WEB-1", { target: "web-2" });
		await linkIssue(context, "WEB-1", {
			target: "https://example.com/spec",
			role: "mentions",
		});
		await linkIssue(context, "WEB-1", {
			target: "github:acme/web#12",
			role: "fixes",
		});
		let detail = await getIssue(context.db, "WEB-1");
		expect(detail.links).toEqual([
			{ target: "WEB-2", role: "related" },
			{ target: "github:acme/web#12", role: "fixes" },
			{ target: "https://example.com/spec", role: "mentions" },
		]);
		await linkIssue(context, "WEB-1", {
			target: "WEB-2",
			role: "blocks",
		});
		detail = await getIssue(context.db, "WEB-1");
		expect(detail.links).toHaveLength(3);
		expect(detail.links[0]).toEqual({ target: "WEB-2", role: "blocks" });

		const otherSide = await getIssue(context.db, "WEB-2");
		expect(otherSide.incoming).toEqual([
			expect.objectContaining({ key: "WEB-1", role: "blocks" }),
		]);

		await unlinkIssue(context, "WEB-1", "web-2");
		detail = await getIssue(context.db, "WEB-1");
		expect(detail.links.map((l) => l.target)).not.toContain("WEB-2");
		expect(await kinds()).toContain("linked");
		expect(await kinds()).toContain("unlinked");
	});

	test("refusals: self, missing issue, bad target, missing link", async () => {
		await createIssue(context, { team: "WEB", title: "One" });
		await expect(
			linkIssue(context, "WEB-1", { target: "WEB-1" }),
		).rejects.toThrow("WEB-1 can't link to itself.");
		await expect(
			linkIssue(context, "WEB-1", { target: "WEB-9" }),
		).rejects.toThrow("There's no issue WEB-9.");
		await expect(
			linkIssue(context, "WEB-1", { target: "ftp://example.com/x" }),
		).rejects.toThrow("isn't an issue key, a URL or a module ref");
		await expect(
			linkIssue(context, "WEB-1", { target: "https://", role: "nope" }),
		).rejects.toThrow("isn't a URL");
		await expect(unlinkIssue(context, "WEB-1", "WEB-2")).rejects.toThrow(
			'There\'s no link from WEB-1 to "WEB-2".',
		);
	});
});

describe("labels", () => {
	test("create, list, update and delete off issues", async () => {
		const bug = await createLabel(context, "WEB", {
			name: "bug",
			color: "#d33f33",
			description: "Something broke",
		});
		expect(
			(await listLabels(context.db, "web")).map((l) => l.name),
		).toEqual(["bug"]);
		await createIssue(context, {
			team: "WEB",
			title: "Broken",
			labelIds: [bug.id],
		});
		const updated = await updateLabel(context, bug.id, {
			color: "#ff0000",
			description: "Really broke",
		});
		expect(updated.version).toBeGreaterThan(bug.version);
		expect((await listLabels(context.db, "WEB"))[0]).toMatchObject({
			id: bug.id,
			color: "#ff0000",
			description: "Really broke",
		});
		await deleteLabel(context, bug.id);
		expect(await listLabels(context.db, "WEB")).toEqual([]);
		const detail = await getIssue(context.db, "WEB-1");
		expect(detail.labelIds).toEqual([]);
	});

	test("refusals: duplicate name 409s, bad color, unknown label and team", async () => {
		await createLabel(context, "WEB", { name: "bug", color: "#d33f33" });
		await expect(
			createLabel(context, "WEB", { name: "Bug", color: "#00ff00" }),
		).rejects.toMatchObject({ status: 409 });
		await expect(
			createLabel(context, "WEB", { name: "Bug", color: "#00ff00" }),
		).rejects.toThrow('There\'s already a label "bug" in WEB.');
		await expect(
			createLabel(context, "WEB", { name: "ok", color: "red" }),
		).rejects.toThrow("isn't a color");
		await expect(
			createLabel(context, "NOPE", { name: "ok", color: "#00ff00" }),
		).rejects.toThrow("There's no team NOPE.");
		await expect(
			updateLabel(context, "nope", { color: "#00ff00" }),
		).rejects.toThrow("There's no label nope.");
	});
});

describe("states", () => {
	test("create lands after its category group; update moves and renames", async () => {
		const qa = await createState(context, "WEB", {
			name: "QA",
			category: "started",
			wipLimit: 2,
		});
		let states = await statesOfTeam(context.db, "WEB");
		expect(states.map((s) => s.name)).toEqual([
			"Backlog",
			"Todo",
			"In Progress",
			"QA",
			"In Review",
			"Done",
			"Canceled",
		]);
		expect(states.map((s) => s.position)).toEqual([0, 1, 2, 3, 4, 5, 6]);
		expect(states[3]).toMatchObject({ id: qa.id, wipLimit: 2 });

		await updateState(context, qa.id, { name: "QA Pass", wipLimit: null });
		states = await statesOfTeam(context.db, "WEB");
		expect(states[3]).toMatchObject({ name: "QA Pass", wipLimit: null });

		const backlog = states.find((s) => s.name === "Backlog")!;
		await updateState(context, backlog.id, { position: 2 });
		states = await statesOfTeam(context.db, "WEB");
		expect(states.map((s) => s.name)).toEqual([
			"Todo",
			"In Progress",
			"Backlog",
			"QA Pass",
			"In Review",
			"Done",
			"Canceled",
		]);
	});

	test("delete moves issues, recomputes closedAt, records updated", async () => {
		const done = await stateId("Done");
		const todo = await stateId("Todo");
		const { id } = await createIssue(context, {
			team: "WEB",
			title: "Shipped",
			stateId: done,
		});
		await expect(deleteState(context, done)).rejects.toThrow(
			/more|still has 1 issue/,
		);
		await expect(deleteState(context, done)).rejects.toMatchObject({
			status: 422,
		});
		const message = await deleteState(context, done).catch(
			(error: Error) => error.message,
		);
		expect(message).toContain("1 issue");
		expect(message).toContain("Todo");

		await deleteState(context, done, todo);
		const [issue] = await context.db
			.select()
			.from(issues)
			.where(eq(issues.id, id));
		expect(issue).toMatchObject({
			stateId: todo,
			closedAt: null,
			stateChangedAt: NOW,
		});
		expect(
			(await getIssue(context.db, "WEB-1")).events.map((e) => e.kind),
		).toContain("updated");
		expect(
			(await statesOfTeam(context.db, "WEB")).map((s) => s.name),
		).not.toContain("Done");
	});

	test("refusals: last open/closed state, bad moveTo, duplicate name", async () => {
		const canceled = await stateId("Canceled");
		await deleteState(context, canceled);
		const done = await stateId("Done");
		await expect(deleteState(context, done)).rejects.toThrow(
			"needs at least one closed",
		);
		await expect(
			createState(context, "WEB", { name: "Todo", category: "started" }),
		).rejects.toThrow('There\'s already a state "Todo" in WEB.');
		await expect(
			createState(context, "WEB", { name: "X", category: "sideways" }),
		).rejects.toThrow("isn't a state category");
		await createIssue(context, { team: "WEB", title: "Here" });
		const todo = await stateId("Todo");
		await expect(deleteState(context, todo, "nope")).rejects.toThrow(
			"isn't one of WEB's states",
		);
		await expect(deleteState(context, todo, todo)).rejects.toThrow(
			"can't move to",
		);
		await expect(deleteState(context, "nope")).rejects.toThrow(
			"There's no state nope.",
		);
	});
});

describe("issue reads", () => {
	test("getIssue assembles the page in one go", async () => {
		const parent = await createIssue(context, {
			team: "WEB",
			title: "Parent",
			body: "**Body**",
		});
		await createIssue(context, {
			team: "WEB",
			title: "Child",
			parentKey: "WEB-1",
			criteria: ["Child done"],
		});
		await addComment(context, "WEB-1", "Note");
		await linkIssue(context, "WEB-2", { target: "WEB-1", role: "blocks" });
		const [parentRow] = await context.db
			.select({ id: issues.id })
			.from(issues)
			.where(eq(issues.number, 1));
		await context.db.insert(leases).values({
			issueId: parent.id,
			credentialId: "c",
			holderId: "u-jane",
			label: "Claude Code",
			via: "Executor",
			previousStateId: "s",
			claimedAt: NOW,
			expiresAt: "2026-12-11T12:30:00.000Z",
		});
		const detail = await getIssue(context.db, "web-1", NOW);
		expect(detail).toMatchObject({
			key: "WEB-1",
			team: "WEB",
			title: "Parent",
			body: "**Body**",
			agentReady: false,
		});
		expect(detail.parent).toBeNull();
		expect(detail.subIssues).toEqual([
			expect.objectContaining({ key: "WEB-2", title: "Child" }),
		]);
		expect(detail.incoming).toEqual([
			expect.objectContaining({ key: "WEB-2", role: "blocks" }),
		]);
		expect(detail.lease).toEqual({
			holderId: "u-jane",
			label: "Claude Code",
			expiresAt: "2026-12-11T12:30:00.000Z",
		});
		// Newest events first, even when they share a timestamp.
		expect(detail.events.map((e) => e.kind)).toEqual([
			"commented",
			"created",
		]);
		const child = await getIssue(context.db, "WEB-2");
		expect(child.parent).toEqual({ key: "WEB-1", title: "Parent" });
		expect(child.criteria.map((c) => c.text)).toEqual(["Child done"]);
		expect(parentRow!.id).toBe(parent.id);

		// An expired lease reads as no lease.
		const later = await getIssue(
			context.db,
			"WEB-1",
			"2026-12-11T13:00:00.000Z",
		);
		expect(later.lease).toBeNull();
	});

	test("getIssue refusals name the key", async () => {
		await expect(getIssue(context.db, "WEB-9")).rejects.toThrow(
			"There's no issue WEB-9.",
		);
		await expect(getIssue(context.db, "nope")).rejects.toThrow(
			"isn't an issue key",
		);
	});

	test("listIssues: filters, ordering, pagination, closed, leases", async () => {
		const bug = await createLabel(context, "WEB", {
			name: "bug",
			color: "#d33f33",
		});
		const oqe = await createLabel(context, "WEB", {
			name: "idea",
			color: "#3333dd",
		});
		await createIssue(context, {
			team: "WEB",
			title: "Fix the Login Bug",
			priority: 2,
			assigneeId: "u-jane",
			labelIds: [bug.id],
			agentReady: true,
		});
		await createIssue(context, {
			team: "WEB",
			title: "Urgent login fix",
			priority: 1,
			agentReady: true,
		});
		await createIssue(context, {
			team: "WEB",
			title: "Nice to have",
			priority: 0,
			labelIds: [oqe.id],
		});
		const done = await stateId("Done");
		await createIssue(context, {
			team: "WEB",
			title: "Shipped login",
			priority: 1,
			stateId: done,
		});
		// Distinct updatedAt values, so the order below is about recency.
		const stamps: Record<number, string> = {
			1: "2026-12-11T10:00:00.000Z",
			2: "2026-12-11T11:00:00.000Z",
			3: "2026-12-11T09:00:00.000Z",
			4: "2026-12-11T11:30:00.000Z",
		};
		for (const [number, updatedAt] of Object.entries(stamps)) {
			await context.db
				.update(issues)
				.set({ updatedAt })
				.where(eq(issues.number, Number(number)));
		}
		const [first] = await context.db
			.select({ id: issues.id })
			.from(issues)
			.where(eq(issues.number, 1));
		await context.db.insert(leases).values({
			issueId: first!.id,
			credentialId: "c",
			holderId: "u-jane",
			label: "Claude Code",
			via: "Executor",
			previousStateId: "s",
			claimedAt: NOW,
			expiresAt: "2026-12-11T12:30:00.000Z",
		});

		const all = await listIssues(context.db, { team: "WEB" }, NOW);
		expect(all.map((i) => i.key)).toEqual(["WEB-2", "WEB-1", "WEB-3"]);
		expect(all[1]).toMatchObject({
			title: "Fix the Login Bug",
			category: "unstarted",
			labelIds: [bug.id],
			agentReady: true,
			lease: {
				label: "Claude Code",
				expiresAt: "2026-12-11T12:30:00.000Z",
			},
		});
		expect(all[0]!.lease).toBeNull();

		expect(
			(
				await listIssues(
					context.db,
					{ search: "LOGIN", closed: true },
					NOW,
				)
			).map((i) => i.key),
		).toEqual(["WEB-4", "WEB-2", "WEB-1"]);
		expect(
			(
				await listIssues(
					context.db,
					{ state: "done", closed: true },
					NOW,
				)
			).map((i) => i.key),
		).toEqual(["WEB-4"]);
		expect(
			(
				await listIssues(context.db, { state: done, closed: true }, NOW)
			).map((i) => i.key),
		).toEqual(["WEB-4"]);
		expect(
			(await listIssues(context.db, { agentReady: true }, NOW)).map(
				(i) => i.key,
			),
		).toEqual(["WEB-2", "WEB-1"]);
		expect(
			(await listIssues(context.db, { assigneeId: "u-jane" }, NOW)).map(
				(i) => i.key,
			),
		).toEqual(["WEB-1"]);
		expect(
			(await listIssues(context.db, { labelId: oqe.id }, NOW)).map(
				(i) => i.key,
			),
		).toEqual(["WEB-3"]);
		expect(
			(
				await listIssues(
					context.db,
					{ team: "WEB", limit: 2, offset: 2 },
					NOW,
				)
			).map((i) => i.key),
		).toEqual(["WEB-3"]);
		await expect(listIssues(context.db, { limit: 0 })).rejects.toThrow(
			"limit must be",
		);
		await expect(listIssues(context.db, { offset: -1 })).rejects.toThrow(
			"offset must be",
		);
	});
});

describe("views", () => {
	test("save and get round-trip, per person, with no team bump", async () => {
		await createIssue(context, { team: "WEB", title: "One" });
		const before = (await pull(null)).version;
		expect(await getView(context.db, "u-jane", "WEB")).toBeNull();
		const saved = await saveView(context, "web", {
			filter: { state: ["started"] },
			sort: "priority",
		});
		expect(saved).toEqual({
			filter: { state: ["started"] },
			sort: "priority",
		});
		expect(await getView(context.db, "u-jane", "WEB")).toEqual(saved);
		expect(await getView(context.db, "u-omar", "WEB")).toBeNull();
		expect((await pull(null)).version).toBe(before);

		await saveView(context, "WEB", { filter: {} });
		expect(await getView(context.db, "u-jane", "WEB")).toEqual({
			filter: {},
		});
		// Still untouched.
		expect((await pull(null)).version).toBe(before);
	});

	test("a view must be a JSON object", async () => {
		await expect(
			saveView(context, "WEB", [] as unknown as Record<string, unknown>),
		).rejects.toThrow("A view is a JSON object");
	});
});

describe("state moves keep issue timestamps honest", () => {
	test("moving to a closed state closes, keeping an earlier closedAt", async () => {
		const done = await stateId("Done");
		const canceled = await stateId("Canceled");
		const { id } = await createIssue(context, {
			team: "WEB",
			title: "Done once",
			stateId: done,
		});
		await deleteState(context, done, canceled);
		const [issue] = await context.db
			.select()
			.from(issues)
			.where(eq(issues.id, id));
		expect(issue!.closedAt).toBe(NOW);
		expect(issue!.stateId).toBe(canceled);
		// And updateIssue still governs single moves.
		await updateIssue(context, "WEB-1", { stateId: canceled });
	});
});
