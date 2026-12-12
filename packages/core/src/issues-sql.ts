import {
	index,
	integer,
	primaryKey,
	real,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { type LinkRole, type StateCategory } from "./wire";

export {
	isClosed,
	LINK_ROLES,
	STATE_CATEGORIES,
	type LinkRole,
	type StateCategory,
} from "./wire";

export const teams = sqliteTable("teams", {
	/** Upper-case letters and digits: `WEB`, issues are `WEB-12`. */
	key: text("key").primaryKey(),
	name: text("name").notNull(),
	/** Bumped by every write to the team's issues; see sync.ts. */
	version: integer("version").notNull().default(0),
	lastNumber: integer("last_number").notNull().default(0),
	createdAt: text("created_at").notNull(),
});

/** The repos a team works in, as refs (`github:acme/web`, `git:web`). */
export const teamRepos = sqliteTable(
	"team_repos",
	{
		team: text("team").notNull(),
		repo: text("repo").notNull(),
		position: integer("position").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.team, t.repo] }),
		uniqueIndex("team_repos_repo_idx").on(t.repo),
	],
);

export const states = sqliteTable(
	"states",
	{
		id: text("id").primaryKey(),
		team: text("team").notNull(),
		name: text("name").notNull(),
		category: text("category").$type<StateCategory>().notNull(),
		position: integer("position").notNull(),
		wipLimit: integer("wip_limit"),
	},
	(t) => [uniqueIndex("states_team_name_idx").on(t.team, t.name)],
);

export const labels = sqliteTable(
	"labels",
	{
		id: text("id").primaryKey(),
		team: text("team").notNull(),
		name: text("name").notNull(),
		color: text("color").notNull(),
		description: text("description").notNull().default(""),
	},
	(t) => [uniqueIndex("labels_team_name_idx").on(t.team, t.name)],
);

export const projects = sqliteTable("projects", {
	id: text("id").primaryKey(),
	slug: text("slug").notNull().unique(),
	name: text("name").notNull(),
	summary: text("summary").notNull().default(""),
	description: text("description").notNull().default(""),
	status: text("status")
		.$type<"planned" | "active" | "paused" | "done" | "canceled">()
		.notNull(),
	leadId: text("lead_id"),
	startDate: text("start_date"),
	targetDate: text("target_date"),
	createdBy: text("created_by").notNull(),
	createdAt: text("created_at").notNull(),
	updatedAt: text("updated_at").notNull(),
});

export const issues = sqliteTable(
	"issues",
	{
		id: text("id").primaryKey(),
		team: text("team").notNull(),
		number: integer("number").notNull(),
		title: text("title").notNull(),
		body: text("body").notNull().default(""),
		stateId: text("state_id").notNull(),
		/** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
		priority: integer("priority").notNull().default(0),
		assigneeId: text("assignee_id"),
		creatorId: text("creator_id").notNull(),
		/** Ready for an agent to pick up without asking anyone. */
		agentReady: integer("agent_ready", { mode: "boolean" })
			.notNull()
			.default(false),
		parentId: text("parent_id"),
		projectId: text("project_id"),
		/** `YYYY-MM-DD`. */
		startDate: text("start_date"),
		dueDate: text("due_date"),
		/** Manual order within a list; null sorts by priority, then age. */
		position: real("position"),
		stateChangedAt: text("state_changed_at").notNull(),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
		/** When it entered a done or canceled state; null while open. */
		closedAt: text("closed_at"),
		/** The team's version when this row, or anything listed with it, changed. */
		version: integer("version").notNull(),
	},
	(t) => [
		uniqueIndex("issues_team_number_idx").on(t.team, t.number),
		index("issues_team_version_idx").on(t.team, t.version),
		index("issues_team_state_idx").on(t.team, t.stateId),
		index("issues_team_closed_idx").on(t.team, t.closedAt),
		index("issues_parent_idx").on(t.parentId),
		index("issues_project_idx").on(t.projectId),
	],
);

export const issueLabels = sqliteTable(
	"issue_labels",
	{
		issueId: text("issue_id").notNull(),
		labelId: text("label_id").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.issueId, t.labelId] }),
		index("issue_labels_label_idx").on(t.labelId),
	],
);

/** Acceptance criteria: what "done" means, ticked off one by one. */
export const criteria = sqliteTable(
	"criteria",
	{
		id: text("id").primaryKey(),
		issueId: text("issue_id").notNull(),
		text: text("text").notNull(),
		done: integer("done", { mode: "boolean" }).notNull().default(false),
		doneBy: text("done_by"),
		doneAt: text("done_at"),
		position: integer("position").notNull(),
	},
	(t) => [index("criteria_issue_idx").on(t.issueId, t.position)],
);

export const comments = sqliteTable(
	"comments",
	{
		id: text("id").primaryKey(),
		issueId: text("issue_id").notNull(),
		body: text("body").notNull(),
		authorId: text("author_id").notNull(),
		/** The client it came through: `web`, `cli`, an OAuth app's name. */
		via: text("via").notNull(),
		/** The lease label when an agent wrote it: "Claude Code". */
		label: text("label"),
		createdAt: text("created_at").notNull(),
		editedAt: text("edited_at"),
	},
	(t) => [index("comments_issue_idx").on(t.issueId, t.createdAt)],
);

/** The issue's history: every change, who made it and through what. */
export const issueEvents = sqliteTable(
	"issue_events",
	{
		id: text("id").primaryKey(),
		issueId: text("issue_id").notNull(),
		kind: text("kind").notNull(),
		actorId: text("actor_id"),
		via: text("via").notNull(),
		label: text("label"),
		detail: text("detail", { mode: "json" })
			.$type<Record<string, unknown>>()
			.notNull(),
		createdAt: text("created_at").notNull(),
	},
	(t) => [index("issue_events_issue_idx").on(t.issueId, t.createdAt)],
);

/** A link from an issue to a ref: another issue, a URL, a pull request. */
export const links = sqliteTable(
	"links",
	{
		issueId: text("issue_id").notNull(),
		target: text("target").notNull(),
		role: text("role").$type<LinkRole>().notNull(),
		createdBy: text("created_by"),
		createdAt: text("created_at").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.issueId, t.target] }),
		index("links_target_idx").on(t.target),
	],
);

/**
 * Someone working on an issue. Taken or renewed in one statement, so two
 * holders can't both have it. When it expires, the issue goes back to
 * `previousStateId`.
 */
export const leases = sqliteTable(
	"leases",
	{
		issueId: text("issue_id").primaryKey(),
		/**
		 * The session or token that took it. Writes through the same
		 * credential renew the lease and carry its label.
		 */
		credentialId: text("credential_id").notNull(),
		holderId: text("holder_id").notNull(),
		/** What is working on it: "Claude Code". Null for a person. */
		label: text("label"),
		via: text("via").notNull(),
		previousStateId: text("previous_state_id").notNull(),
		claimedAt: text("claimed_at").notNull(),
		expiresAt: text("expires_at").notNull(),
	},
	(t) => [index("leases_expires_idx").on(t.expiresAt)],
);

/** A person's views of a team's list. `name` "" is the last one used. */
export const views = sqliteTable(
	"views",
	{
		userId: text("user_id").notNull(),
		team: text("team").notNull(),
		name: text("name").notNull().default(""),
		view: text("view", { mode: "json" })
			.$type<Record<string, unknown>>()
			.notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(t) => [primaryKey({ columns: [t.userId, t.team, t.name] })],
);

/** Deleted issues, so delta pulls drop them from browser caches. */
export const tombstones = sqliteTable(
	"tombstones",
	{
		team: text("team").notNull(),
		issueId: text("issue_id").notNull(),
		version: integer("version").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.team, t.issueId] }),
		index("tombstones_team_version_idx").on(t.team, t.version),
	],
);
