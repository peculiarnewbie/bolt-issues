import {
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";

export type MemberRole = "writer" | "maintainer";
export type PrStatus = "open" | "merged" | "closed";
export type ReviewVerdict = "approve" | "request-changes";
export type PrEventKind =
	"opened" | "pushed" | "ready" | "drafted" | "review" | "closed" | "merged";
export type CheckState = "pending" | "passing" | "failing";
export type FileChangeStatus = "added" | "modified" | "deleted";

export const repos = sqliteTable("repos", {
	name: text("name").primaryKey(),
	description: text("description").notNull().default(""),
	defaultBranch: text("default_branch").notNull().default("main"),
	remote: text("remote").notNull().default(""),
	createdBy: text("created_by").notNull(),
	createdAt: text("created_at").notNull(),
	updatedAt: text("updated_at").notNull(),
	/** JSON array of required check context names. */
	requiredChecks: text("required_checks").notNull().default("[]"),
	requiredApprovals: integer("required_approvals").notNull().default(1),
	settingsUpdatedBy: text("settings_updated_by"),
	settingsUpdatedAt: text("settings_updated_at"),
	/** Per-repo PR number counter; incremented atomically, never reused. */
	lastPrNumber: integer("last_pr_number").notNull().default(0),
});

export const repoContributors = sqliteTable(
	"repo_contributors",
	{
		repo: text("repo").notNull(),
		userId: text("user_id").notNull(),
		role: text("role").$type<MemberRole>().notNull().default("writer"),
		addedBy: text("added_by").notNull(),
		createdAt: text("created_at").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.repo, t.userId] }),
		index("repo_contributors_user_idx").on(t.userId),
	],
);

export const pullRequests = sqliteTable(
	"pull_requests",
	{
		repo: text("repo").notNull(),
		number: integer("number").notNull(),
		title: text("title").notNull(),
		body: text("body").notNull().default(""),
		authorId: text("author_id").notNull(),
		baseBranch: text("base_branch").notNull().default("main"),
		baseCommit: text("base_commit").notNull(),
		head: text("head"),
		mergeBase: text("merge_base"),
		status: text("status").$type<PrStatus>().notNull().default("open"),
		draft: integer("draft", { mode: "boolean" }).notNull().default(false),
		mergeCommit: text("merge_commit"),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
		closedAt: text("closed_at"),
		mergedAt: text("merged_at"),
	},
	(t) => [
		primaryKey({ columns: [t.repo, t.number] }),
		index("pull_requests_status_idx").on(t.repo, t.status, t.number),
		index("pull_requests_author_idx").on(t.authorId),
	],
);

export const prReviews = sqliteTable(
	"pr_reviews",
	{
		id: text("id").primaryKey(),
		repo: text("repo").notNull(),
		number: integer("number").notNull(),
		verdict: text("verdict").$type<ReviewVerdict>().notNull(),
		head: text("head").notNull(),
		body: text("body").notNull().default(""),
		authorId: text("author_id").notNull(),
		credentialId: text("credential_id").notNull(),
		via: text("via").notNull(),
		createdAt: text("created_at").notNull(),
	},
	(t) => [index("pr_reviews_pr_idx").on(t.repo, t.number, t.createdAt)],
);

/**
 * Credentials/sessions that opened a PR or minted a write/push credential
 * for it. None of them may approve the PR.
 */
export const prPushers = sqliteTable(
	"pr_pushers",
	{
		repo: text("repo").notNull(),
		number: integer("number").notNull(),
		credentialId: text("credential_id").notNull(),
		userId: text("user_id").notNull(),
		via: text("via").notNull(),
		firstAt: text("first_at").notNull(),
		lastAt: text("last_at").notNull(),
	},
	(t) => [primaryKey({ columns: [t.repo, t.number, t.credentialId] })],
);

export const prComments = sqliteTable(
	"pr_comments",
	{
		id: text("id").primaryKey(),
		repo: text("repo").notNull(),
		number: integer("number").notNull(),
		authorId: text("author_id").notNull(),
		body: text("body").notNull(),
		via: text("via").notNull(),
		createdAt: text("created_at").notNull(),
	},
	(t) => [index("pr_comments_pr_idx").on(t.repo, t.number, t.createdAt)],
);

export const prEvents = sqliteTable(
	"pr_events",
	{
		id: text("id").primaryKey(),
		repo: text("repo").notNull(),
		number: integer("number").notNull(),
		kind: text("kind").$type<PrEventKind>().notNull(),
		actorId: text("actor_id"),
		via: text("via"),
		head: text("head"),
		detail: text("detail").notNull().default(""),
		createdAt: text("created_at").notNull(),
	},
	(t) => [index("pr_events_pr_idx").on(t.repo, t.number, t.createdAt)],
);

/**
 * Short-lived scoped push credentials (`bolt_pr_...`), stored only as SHA-256
 * hex hashes. The push proxy trades a valid one for a single-request Artifacts
 * write token and enforces updates to `refs/pr/<n>/head` only.
 */
export const prPushTokens = sqliteTable(
	"pr_push_tokens",
	{
		id: text("id").primaryKey(),
		tokenHash: text("token_hash").notNull(),
		repo: text("repo").notNull(),
		number: integer("number").notNull(),
		userId: text("user_id").notNull(),
		credentialId: text("credential_id").notNull(),
		via: text("via").notNull(),
		expiresAt: text("expires_at").notNull(),
		revokedAt: text("revoked_at"),
		createdAt: text("created_at").notNull(),
	},
	(t) => [
		uniqueIndex("pr_push_tokens_hash_idx").on(t.tokenHash),
		index("pr_push_tokens_pr_idx").on(t.repo, t.number),
	],
);

export const prChecks = sqliteTable(
	"pr_checks",
	{
		repo: text("repo").notNull(),
		commit: text("commit").notNull(),
		context: text("context").notNull(),
		state: text("state").$type<CheckState>().notNull(),
		url: text("url"),
		updatedAt: text("updated_at").notNull(),
	},
	(t) => [primaryKey({ columns: [t.repo, t.commit, t.context] })],
);

/** First-parent commits on the default branch, numbered oldest-first (seq 1). */
export const commitIndex = sqliteTable(
	"commit_index",
	{
		repo: text("repo").notNull(),
		seq: integer("seq").notNull(),
		hash: text("hash").notNull(),
		treeHash: text("tree_hash").notNull(),
		message: text("message").notNull(),
		authorName: text("author_name").notNull(),
		authorEmail: text("author_email").notNull(),
		authoredAt: integer("authored_at").notNull(),
		added: integer("added"),
		modified: integer("modified"),
		deleted: integer("deleted"),
		truncated: integer("truncated", { mode: "boolean" })
			.notNull()
			.default(false),
	},
	(t) => [
		primaryKey({ columns: [t.repo, t.seq] }),
		uniqueIndex("commit_index_hash_idx").on(t.repo, t.hash),
		index("commit_index_author_idx").on(t.repo, t.authorEmail, t.seq),
	],
);

/** What each indexed commit changed against its first parent. */
export const commitFiles = sqliteTable(
	"commit_files",
	{
		repo: text("repo").notNull(),
		path: text("path").notNull(),
		seq: integer("seq").notNull(),
		status: text("status").$type<FileChangeStatus>().notNull(),
		oldOid: text("old_oid"),
		newOid: text("new_oid"),
	},
	(t) => [
		primaryKey({ columns: [t.repo, t.path, t.seq] }),
		index("commit_files_seq_idx").on(t.repo, t.seq),
	],
);
