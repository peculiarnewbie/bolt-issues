import { t } from "elysia";
import { Id, IssueKey, TeamKey, VersionField } from "./schemas";

const text = t.String();
const number = t.Integer();
const nullable = t.Union([text, t.Null()]);
const category = t.Union([
	t.Literal("backlog"),
	t.Literal("unstarted"),
	t.Literal("started"),
	t.Literal("review"),
	t.Literal("done"),
	t.Literal("canceled"),
]);
const role = t.Union([
	t.Literal("fixes"),
	t.Literal("mentions"),
	t.Literal("blocks"),
	t.Literal("blocked_by"),
	t.Literal("related"),
	t.Literal("duplicate_of"),
]);
const lease = { label: nullable, expiresAt: text };
const summary = {
	title: text,
	stateId: Id,
	priority: number,
	assigneeId: nullable,
	labelIds: t.Array(Id),
	agentReady: t.Boolean(),
	updatedAt: text,
};
const row = {
	...summary,
	id: Id,
	number,
	creatorId: Id,
	parentId: nullable,
	projectId: nullable,
	startDate: nullable,
	dueDate: nullable,
	position: t.Union([t.Number(), t.Null()]),
	stateChangedAt: text,
	createdAt: text,
	closedAt: nullable,
	version: VersionField,
	links: t.Array(t.Object({ target: text, role })),
	lease: t.Union([t.Object({ ...lease, holderId: Id }), t.Null()]),
};
const team = t.Object({ key: TeamKey, name: text });

export const Teams = t.Array(
	t.Object({
		key: TeamKey,
		name: text,
		open: t.Optional(number),
		inProgress: t.Optional(number),
		inReview: t.Optional(number),
		agentReady: t.Optional(number),
		yours: t.Optional(number),
	}),
);
export const Summaries = t.Array(
	t.Object({
		...summary,
		key: IssueKey,
		category,
		lease: t.Union([t.Object(lease), t.Null()]),
	}),
);
export const Comments = t.Array(
	t.Object({
		id: Id,
		body: text,
		authorId: Id,
		via: text,
		label: nullable,
		createdAt: text,
		editedAt: nullable,
	}),
);
const history = {
	nextBefore: t.Optional(Id),
	events: t.Array(
		t.Object({
			id: Id,
			issueId: Id,
			kind: text,
			actorId: nullable,
			via: text,
			label: nullable,
			detail: t.Record(text, t.Unknown()),
			createdAt: text,
		}),
	),
};
export const History = t.Object(history);
export const Detail = t.Object({
	...history,
	...row,
	key: IssueKey,
	team: TeamKey,
	body: text,
	criteria: t.Array(
		t.Object({
			id: Id,
			issueId: Id,
			text,
			done: t.Boolean(),
			doneBy: nullable,
			doneAt: nullable,
			position: number,
		}),
	),
	incoming: t.Array(t.Object({ key: IssueKey, issueId: Id, role })),
	parent: t.Union([t.Object({ key: IssueKey, title: text }), t.Null()]),
	subIssues: t.Array(t.Object({ key: IssueKey, title: text, stateId: Id })),
});
export const Pull = t.Object({
	nextAfter: t.Optional(t.Integer()),
	mode: t.Union([t.Literal("snapshot"), t.Literal("delta")]),
	version: VersionField,
	team,
	states: t.Array(
		t.Object({
			id: Id,
			name: text,
			category,
			position: number,
			wipLimit: t.Union([number, t.Null()]),
		}),
	),
	labels: t.Array(
		t.Object({ id: Id, name: text, color: text, description: text }),
	),
	issues: t.Array(
		t.Object({
			...row,
			subIssues: t.Object({ done: number, total: number }),
		}),
	),
	deletes: t.Array(Id),
	refs: t.Array(
		t.Object({
			ref: text,
			url: text,
			title: text,
			state: t.Union([
				t.Literal("open"),
				t.Literal("draft"),
				t.Literal("merged"),
				t.Literal("closed"),
			]),
			checks: t.Optional(
				t.Object({
					state: t.Union([
						t.Literal("pending"),
						t.Literal("passing"),
						t.Literal("failing"),
					]),
					passed: number,
					total: number,
				}),
			),
			review: t.Optional(
				t.Object({
					approvals: number,
					required: number,
					changesRequested: t.Boolean(),
				}),
			),
			blockers: t.Optional(t.Array(text)),
		}),
	),
});
