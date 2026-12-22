import { t } from "elysia";

export const REPO_NAME_RE = /^[a-z][a-z0-9-]{0,62}$/;
export const NEW_REPO_NAME_RE = /^[a-z](?:[a-z0-9-]{0,38}[a-z0-9])$/;
export const FORK_SUFFIX_RE = /-pr-\d+$/;
export const COMMIT_SHA_RE = /^[0-9a-f]{40}$/;
export const CHECK_CONTEXT_RE = /^[a-z0-9][a-z0-9._/-]{0,79}$/;
export const HISTORY_CURSOR_RE = /^[a-z0-9:]{1,80}$/;

export const PR_PUSH_TOKEN_PREFIX = "kuau_pr_";
export const MAX_REQUIRED_CHECKS = 10;
export const MAX_REQUIRED_APPROVALS = 5;
export const DEFAULT_COMMIT_LIMIT = 50;
export const MAX_COMMIT_LIMIT = 100;
export const DEFAULT_CHANGES_LIMIT = 50;
export const MAX_CHANGES_LIMIT = 100;

export const prRef = (number: number) => `refs/pr/${number}/head`;
/** Where Git clones a repository from and pushes to. */
export const gitPath = (repo: string) => `/api/git/${repo}.git`;

export const isSafeRepoPath = (path: string): boolean =>
	path.length > 0 &&
	path.length <= 1024 &&
	!path.startsWith("/") &&
	!/[\\\x00-\x1f\x7f]/.test(path) &&
	path
		.split("/")
		.every((part) => part !== "" && part !== "." && part !== "..");

export const isSafeDirectoryPath = (path: string): boolean =>
	path === "" || isSafeRepoPath(path);

// --- Shared TypeBox schemas ---

export const RepoNameParam = t.String({
	pattern: REPO_NAME_RE.source,
	description: "Repository name, like web or api.",
});

export const NewRepoName = t.String({
	pattern: NEW_REPO_NAME_RE.source,
	description:
		"2 to 40 lowercase letters, digits and hyphens, starting with a letter and not ending in a hyphen.",
});

export const CommitSha = t.String({
	pattern: COMMIT_SHA_RE.source,
	description: "40-character lowercase hex Git commit SHA.",
});

export const PrNumberParam = t.Integer({
	minimum: 1,
	maximum: 1_000_000,
	description: "Pull request number within the repository.",
});

export const MemberRoleSchema = t.Union([
	t.Literal("writer"),
	t.Literal("maintainer"),
]);

export const RepoAccessSchema = t.Union([
	t.Literal("maintainer"),
	t.Literal("writer"),
	t.Literal("reader"),
]);

export const PrStatusSchema = t.Union([
	t.Literal("open"),
	t.Literal("merged"),
	t.Literal("closed"),
]);

export const ReviewVerdictSchema = t.Union([
	t.Literal("approve"),
	t.Literal("request-changes"),
]);

export const PrEventKindSchema = t.Union([
	t.Literal("opened"),
	t.Literal("pushed"),
	t.Literal("ready"),
	t.Literal("drafted"),
	t.Literal("review"),
	t.Literal("closed"),
	t.Literal("merged"),
]);

export const CheckStateSchema = t.Union([
	t.Literal("pending"),
	t.Literal("passing"),
	t.Literal("failing"),
]);

export const CheckSchema = t.Object({
	commit: CommitSha,
	context: t.String({
		pattern: CHECK_CONTEXT_RE.source,
		description: "The check's name, as required checks spell it: ci/test.",
	}),
	state: CheckStateSchema,
	url: t.Union([t.String(), t.Null()]),
});

export const FileChangeStatusSchema = t.Union([
	t.Literal("added"),
	t.Literal("modified"),
	t.Literal("deleted"),
]);

export const HistoryStateSchema = t.Union([
	t.Literal("ready"),
	t.Literal("indexing"),
	t.Literal("partial"),
]);

export const ReadinessReasonSchema = t.Union([
	t.Literal("draft"),
	t.Literal("empty"),
	t.Literal("checks-pending"),
	t.Literal("checks-failing"),
	t.Literal("needs-approval"),
	t.Literal("changes-requested"),
]);

export const CommitSummarySchema = t.Object({
	hash: CommitSha,
	message: t.String(),
	authorName: t.String(),
	authorEmail: t.String(),
	authoredAt: t.String(),
});

export const CommitStatsSchema = t.Object({
	added: t.Integer(),
	modified: t.Integer(),
	deleted: t.Integer(),
});

export const ChangedFileSchema = t.Object({
	path: t.String(),
	status: FileChangeStatusSchema,
	oldOid: t.Union([t.String(), t.Null()]),
	newOid: t.Union([t.String(), t.Null()]),
});

export const RepoSettingsSchema = t.Object({
	repo: t.String(),
	requiredChecks: t.Array(t.String()),
	requiredApprovals: t.Integer(),
	updatedBy: t.Union([t.String(), t.Null()]),
	updatedAt: t.Union([t.String(), t.Null()]),
});

export const RepoOverviewSchema = t.Object({
	name: t.String(),
	description: t.String(),
	defaultBranch: t.String(),
	remote: t.String({
		description: "The repository's own address in Artifacts.",
	}),
	cloneUrl: t.String({
		description:
			"Clone from and push to this, with an access token as the password.",
	}),
	access: RepoAccessSchema,
	mainCommit: t.Union([t.String(), t.Null()]),
	openPrs: t.Integer(),
	requiredChecks: t.Array(t.String()),
	requiredApprovals: t.Integer(),
	createdBy: t.String(),
	createdAt: t.String(),
	updatedAt: t.String(),
});

export const ContributorSchema = t.Object({
	repo: t.String(),
	userId: t.String(),
	role: MemberRoleSchema,
	addedBy: t.String(),
	createdAt: t.String(),
});

export const TreeItemSchema = t.Object({
	name: t.String(),
	path: t.String(),
	kind: t.Union([t.Literal("directory"), t.Literal("file")]),
	oid: t.String(),
});

export const RepoTreeSchema = t.Object({
	commit: t.String(),
	path: t.String(),
	items: t.Array(TreeItemSchema),
});

export const RepoFileSchema = t.Object({
	commit: t.String(),
	path: t.String(),
	oid: t.String(),
	size: t.Integer(),
	text: t.Union([t.String(), t.Null()]),
	binary: t.Boolean(),
	tooLarge: t.Boolean(),
});

export const RefItemSchema = t.Object({
	name: t.String(),
	hash: t.String(),
});

export const RepoRefsSchema = t.Object({
	defaultBranch: t.Union([t.String(), t.Null()]),
	branches: t.Array(RefItemSchema),
	tags: t.Array(RefItemSchema),
});

export const RepoCommitsSchema = t.Object({
	items: t.Array(CommitSummarySchema),
	next: t.Union([t.String(), t.Null()]),
	stats: t.Record(t.String(), CommitStatsSchema),
});

export const RepoCommitDetailSchema = t.Object({
	commit: CommitSummarySchema,
	parent: t.Union([t.String(), t.Null()]),
	files: t.Array(ChangedFileSchema),
	truncated: t.Boolean(),
});

export const PathChangeSchema = t.Object({
	commit: CommitSummarySchema,
	parent: t.Union([t.String(), t.Null()]),
	stats: t.Union([CommitStatsSchema, t.Null()]),
	status: t.Union([FileChangeStatusSchema, t.Null()]),
	oldOid: t.Union([t.String(), t.Null()]),
	newOid: t.Union([t.String(), t.Null()]),
});

export const PathHistorySchema = t.Object({
	state: HistoryStateSchema,
	items: t.Array(PathChangeSchema),
	next: t.Union([t.String(), t.Null()]),
});

export const RepoAuthorsSchema = t.Object({
	authors: t.Array(
		t.Object({
			email: t.String(),
			name: t.String(),
			commits: t.Integer(),
		}),
	),
});

export const LastChangesSchema = t.Object({
	state: HistoryStateSchema,
	changes: t.Array(
		t.Object({
			name: t.String(),
			commit: CommitSummarySchema,
		}),
	),
});

export const BlameSchema = t.Object({
	state: HistoryStateSchema,
	ranges: t.Array(
		t.Object({
			start: t.Integer(),
			count: t.Integer(),
			commit: t.String(),
		}),
	),
	commits: t.Array(CommitSummarySchema),
});

export const IndexResultSchema = t.Object({
	indexed: t.Integer(),
	pending: t.Integer(),
});

export const PullRequestSchema = t.Object({
	repo: t.String(),
	number: t.Integer(),
	title: t.String(),
	body: t.String(),
	authorId: t.String(),
	baseBranch: t.String(),
	baseCommit: t.String(),
	ref: t.String(),
	head: t.Union([t.String(), t.Null()]),
	status: PrStatusSchema,
	draft: t.Boolean(),
	mergeCommit: t.Union([t.String(), t.Null()]),
	createdAt: t.String(),
	updatedAt: t.String(),
	closedAt: t.Union([t.String(), t.Null()]),
	mergedAt: t.Union([t.String(), t.Null()]),
});

export const PrCommentSchema = t.Object({
	id: t.String(),
	repo: t.String(),
	number: t.Integer(),
	authorId: t.String(),
	body: t.String(),
	via: t.String(),
	createdAt: t.String(),
});

export const PrEventSchema = t.Object({
	id: t.String(),
	kind: PrEventKindSchema,
	actorId: t.Union([t.String(), t.Null()]),
	via: t.Union([t.String(), t.Null()]),
	head: t.Union([t.String(), t.Null()]),
	detail: t.String(),
	createdAt: t.String(),
});

export const PrReviewSchema = t.Object({
	id: t.String(),
	verdict: ReviewVerdictSchema,
	head: t.String(),
	body: t.String(),
	authorId: t.String(),
	via: t.String(),
	current: t.Boolean(),
	createdAt: t.String(),
});

export const PrChangesSchema = t.Object({
	head: t.Union([t.String(), t.Null()]),
	base: t.String(),
	commits: t.Array(CommitSummarySchema),
	files: t.Array(ChangedFileSchema),
	truncated: t.Boolean(),
});

export const PrFileSchema = t.Object({
	path: t.String(),
	oldText: t.Union([t.String(), t.Null()]),
	newText: t.Union([t.String(), t.Null()]),
	binary: t.Boolean(),
	tooLarge: t.Boolean(),
});

export const PrReadinessSchema = t.Object({
	state: t.Union([t.Literal("ready"), t.Literal("blocked")]),
	head: t.Union([t.String(), t.Null()]),
	reasons: t.Array(
		t.Object({
			reason: ReadinessReasonSchema,
			detail: t.String(),
		}),
	),
	approvals: t.Integer(),
	requiredApprovals: t.Integer(),
	changesRequested: t.Integer(),
	checks: t.Array(
		t.Object({
			context: t.String(),
			required: t.Boolean(),
			state: t.Union([CheckStateSchema, t.Null()]),
			url: t.Union([t.String(), t.Null()]),
		}),
	),
	behindMain: t.Boolean(),
});

export const PrInboxSchema = t.Object({
	authored: t.Array(PullRequestSchema),
	reviewNeeded: t.Array(PullRequestSchema),
});

export const PrCredentialSchema = t.Object({
	mode: t.Union([t.Literal("read"), t.Literal("write")]),
	remote: t.String(),
	ref: t.String(),
	token: t.String(),
	expiresAt: t.String(),
});

export type CommitSummary = {
	hash: string;
	message: string;
	authorName: string;
	authorEmail: string;
	authoredAt: string;
};

export type CommitStats = {
	added: number;
	modified: number;
	deleted: number;
};

export type ChangedFile = {
	path: string;
	status: "added" | "modified" | "deleted";
	oldOid: string | null;
	newOid: string | null;
};

export type HistoryState = "ready" | "indexing" | "partial";

export type PathChange = {
	commit: CommitSummary;
	parent: string | null;
	stats: CommitStats | null;
	status: "added" | "modified" | "deleted" | null;
	oldOid: string | null;
	newOid: string | null;
};

export type PathHistory = {
	state: HistoryState;
	items: PathChange[];
	next: string | null;
};

export type LastChanges = {
	state: HistoryState;
	changes: { name: string; commit: CommitSummary }[];
};

export type Blame = {
	state: HistoryState;
	ranges: { start: number; count: number; commit: string }[];
	commits: CommitSummary[];
};
