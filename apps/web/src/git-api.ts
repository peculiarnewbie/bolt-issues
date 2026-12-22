import {
	detailOf,
	requestJson,
	saved,
	type ApiResult,
	type MutationHeaders,
} from "@bolt-issues/client/api";

export { detailOf, saved };
export type { ApiResult, MutationHeaders };

// --- Domain types mirroring modules/git/src/schemas.ts ---

export type MemberRole = "writer" | "maintainer";
export type RepoAccess = "maintainer" | "writer" | "reader";
export type PrStatus = "open" | "merged" | "closed";
export type ReviewVerdict = "approve" | "request-changes";
export type PrEventKind =
	"opened" | "pushed" | "ready" | "drafted" | "review" | "closed" | "merged";
export type CheckState = "pending" | "passing" | "failing";
export type FileChangeStatus = "added" | "modified" | "deleted";
export type HistoryState = "ready" | "indexing" | "partial";
export type ReadinessReason =
	| "draft"
	| "empty"
	| "checks-pending"
	| "checks-failing"
	| "needs-approval"
	| "changes-requested";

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
	status: FileChangeStatus;
	oldOid: string | null;
	newOid: string | null;
};

export type RepoSettings = {
	repo: string;
	requiredChecks: string[];
	requiredApprovals: number;
	updatedBy: string | null;
	updatedAt: string | null;
};

export type RepoOverview = {
	name: string;
	description: string;
	defaultBranch: string;
	remote: string;
	cloneUrl: string;
	access: RepoAccess;
	mainCommit: string | null;
	openPrs: number;
	requiredChecks: string[];
	requiredApprovals: number;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
};

export type Contributor = {
	repo: string;
	userId: string;
	role: MemberRole;
	addedBy: string;
	createdAt: string;
};

export type TreeItem = {
	name: string;
	path: string;
	kind: "directory" | "file";
	oid: string;
};

export type RepoTree = {
	commit: string;
	path: string;
	items: TreeItem[];
};

export type RepoFile = {
	commit: string;
	path: string;
	oid: string;
	size: number;
	text: string | null;
	binary: boolean;
	tooLarge: boolean;
};

export type RefItem = {
	name: string;
	hash: string;
};

export type RepoRefs = {
	defaultBranch: string | null;
	branches: RefItem[];
	tags: RefItem[];
};

export type RepoCommits = {
	items: CommitSummary[];
	next: string | null;
	stats: Record<string, CommitStats>;
};

export type RepoCommitDetail = {
	commit: CommitSummary;
	parent: string | null;
	files: ChangedFile[];
	truncated: boolean;
};

export type PathChange = {
	commit: CommitSummary;
	parent: string | null;
	stats: CommitStats | null;
	status: FileChangeStatus | null;
	oldOid: string | null;
	newOid: string | null;
};

export type PathHistory = {
	state: HistoryState;
	items: PathChange[];
	next: string | null;
};

export type RepoAuthor = {
	email: string;
	name: string;
	commits: number;
};

export type RepoAuthors = {
	authors: RepoAuthor[];
};

export type LastChanges = {
	state: HistoryState;
	changes: { name: string; commit: CommitSummary }[];
};

export type BlameRange = {
	start: number;
	count: number;
	commit: string;
};

export type Blame = {
	state: HistoryState;
	ranges: BlameRange[];
	commits: CommitSummary[];
};

export type IndexResult = {
	indexed: number;
	pending: number;
};

export type PullRequest = {
	repo: string;
	number: number;
	title: string;
	body: string;
	authorId: string;
	baseBranch: string;
	baseCommit: string;
	ref: string;
	head: string | null;
	status: PrStatus;
	draft: boolean;
	mergeCommit: string | null;
	createdAt: string;
	updatedAt: string;
	closedAt: string | null;
	mergedAt: string | null;
};

export type PrComment = {
	id: string;
	repo: string;
	number: number;
	authorId: string;
	body: string;
	via: string;
	createdAt: string;
};

export type PrEvent = {
	id: string;
	kind: PrEventKind;
	actorId: string | null;
	via: string | null;
	head: string | null;
	detail: string;
	createdAt: string;
};

export type PrReview = {
	id: string;
	verdict: ReviewVerdict;
	head: string;
	body: string;
	authorId: string;
	via: string;
	current: boolean;
	createdAt: string;
};

export type PrChanges = {
	head: string | null;
	base: string;
	commits: CommitSummary[];
	files: ChangedFile[];
	truncated: boolean;
};

export type PrFile = {
	path: string;
	oldText: string | null;
	newText: string | null;
	binary: boolean;
	tooLarge: boolean;
};

export type PrReadinessCheck = {
	context: string;
	required: boolean;
	state: CheckState | null;
	url: string | null;
};

export type PrReadiness = {
	state: "ready" | "blocked";
	head: string | null;
	reasons: { reason: ReadinessReason; detail: string }[];
	approvals: number;
	requiredApprovals: number;
	changesRequested: number;
	checks: PrReadinessCheck[];
	behindMain: boolean;
};

export type PrInbox = {
	authored: PullRequest[];
	reviewNeeded: PullRequest[];
};

export type PrCredential = {
	mode: "read" | "write";
	remote: string;
	ref: string;
	token: string;
	expiresAt: string;
};

// --- HTTP client covering all 33 modules/git operations ---

const enc = (value: string) => encodeURIComponent(value);

const mutationHeaders = (options?: MutationHeaders): Record<string, string> =>
	options?.headers ?? { "mutation-id": crypto.randomUUID() };

export const gitApi = {
	// 1. listRepos
	listRepos: () => requestJson<{ repos: RepoOverview[] }>("/api/v1/repos"),

	// 2. createRepo
	createRepo: (
		body: { name: string; description?: string; defaultBranch?: string },
		options?: MutationHeaders,
	) =>
		requestJson<RepoOverview>("/api/v1/repos", {
			method: "POST",
			body,
			headers: mutationHeaders(options),
		}),

	// 3. getRepo
	getRepo: (repo: string) =>
		requestJson<RepoOverview>(`/api/v1/repos/${enc(repo)}`),

	// 4. getRepoSettings
	getRepoSettings: (repo: string) =>
		requestJson<RepoSettings>(`/api/v1/repos/${enc(repo)}/settings`),

	// 5. updateRepoSettings
	updateRepoSettings: (
		repo: string,
		body: { requiredChecks?: string[]; requiredApprovals?: number },
		options?: MutationHeaders,
	) =>
		requestJson<RepoSettings>(`/api/v1/repos/${enc(repo)}/settings`, {
			method: "PATCH",
			body,
			headers: mutationHeaders(options),
		}),

	// 6. listContributors
	listContributors: (repo: string) =>
		requestJson<{ contributors: Contributor[] }>(
			`/api/v1/repos/${enc(repo)}/contributors`,
		),

	// 7. addContributor
	addContributor: (
		repo: string,
		body: { userId: string; role?: MemberRole },
		options?: MutationHeaders,
	) =>
		requestJson<Contributor>(`/api/v1/repos/${enc(repo)}/contributors`, {
			method: "POST",
			body,
			headers: mutationHeaders(options),
		}),

	// 8. removeContributor
	removeContributor: (
		repo: string,
		userId: string,
		options?: MutationHeaders,
	) =>
		requestJson<{ removed: boolean }>(
			`/api/v1/repos/${enc(repo)}/contributors/${enc(userId)}`,
			{
				method: "DELETE",
				headers: mutationHeaders(options),
			},
		),

	// 9. getRepoTree
	getRepoTree: (
		repo: string,
		query?: { ref?: string | undefined; path?: string | undefined },
	) =>
		requestJson<RepoTree>(`/api/v1/repos/${enc(repo)}/tree`, {
			...(query && { query }),
		}),

	// 10. getRepoFile
	getRepoFile: (
		repo: string,
		query: { path: string; ref?: string | undefined },
	) => requestJson<RepoFile>(`/api/v1/repos/${enc(repo)}/file`, { query }),

	// 11. getRepoRefs
	getRepoRefs: (repo: string) =>
		requestJson<RepoRefs>(`/api/v1/repos/${enc(repo)}/refs`),

	// 12. listRepoCommits
	listRepoCommits: (
		repo: string,
		query?: { ref?: string | undefined; limit?: number | undefined },
	) =>
		requestJson<RepoCommits>(`/api/v1/repos/${enc(repo)}/commits`, {
			...(query && { query }),
		}),

	// 13. getRepoCommit
	getRepoCommit: (repo: string, sha: string) =>
		requestJson<RepoCommitDetail>(
			`/api/v1/repos/${enc(repo)}/commits/${enc(sha)}`,
		),

	// 14. listRepoChanges
	listRepoChanges: (
		repo: string,
		query?: {
			ref?: string | undefined;
			path?: string | undefined;
			kind?: "file" | "folder" | undefined;
			authors?: string | undefined;
			excludeAuthors?: string | undefined;
			since?: number | undefined;
			until?: number | undefined;
			minFiles?: number | undefined;
			maxFiles?: number | undefined;
			cursor?: string | undefined;
			limit?: number | undefined;
		},
	) =>
		requestJson<PathHistory>(`/api/v1/repos/${enc(repo)}/changes`, {
			...(query && { query }),
		}),

	// 15. listRepoAuthors
	listRepoAuthors: (repo: string) =>
		requestJson<RepoAuthors>(`/api/v1/repos/${enc(repo)}/authors`),

	// 16. getRepoLastChanges
	getRepoLastChanges: (
		repo: string,
		query?: { ref?: string | undefined; path?: string | undefined },
	) =>
		requestJson<LastChanges>(`/api/v1/repos/${enc(repo)}/last-changes`, {
			...(query && { query }),
		}),

	// 17. getRepoBlame
	getRepoBlame: (
		repo: string,
		query: { path: string; ref?: string | undefined },
	) => requestJson<Blame>(`/api/v1/repos/${enc(repo)}/blame`, { query }),

	// 18. indexRepoCommits
	indexRepoCommits: (
		repo: string,
		body: { limit?: number } = {},
		options?: MutationHeaders,
	) =>
		requestJson<IndexResult>(`/api/v1/repos/${enc(repo)}/index`, {
			method: "POST",
			body,
			headers: mutationHeaders(options),
		}),

	// 19. getPrInbox
	getPrInbox: (repo?: string) =>
		requestJson<PrInbox>("/api/v1/pulls/inbox", {
			...(repo && { query: { repo } }),
		}),

	// 20. listPullRequests
	listPullRequests: (
		repo: string,
		query?: { status?: PrStatus; draft?: boolean; authorId?: string },
	) =>
		requestJson<{ pulls: PullRequest[] }>(
			`/api/v1/repos/${enc(repo)}/pulls`,
			{ ...(query && { query }) },
		),

	// 21. createPullRequest
	createPullRequest: (
		repo: string,
		body: {
			title: string;
			body?: string;
			draft?: boolean;
			baseBranch?: string;
		},
		options?: MutationHeaders,
	) =>
		requestJson<PullRequest>(`/api/v1/repos/${enc(repo)}/pulls`, {
			method: "POST",
			body,
			headers: mutationHeaders(options),
		}),

	// 22. getPullRequest
	getPullRequest: (repo: string, number: number) =>
		requestJson<PullRequest>(`/api/v1/repos/${enc(repo)}/pulls/${number}`),

	// 23. updatePullRequest
	updatePullRequest: (
		repo: string,
		number: number,
		body: { title?: string; body?: string; draft?: boolean },
		options?: MutationHeaders,
	) =>
		requestJson<PullRequest>(`/api/v1/repos/${enc(repo)}/pulls/${number}`, {
			method: "PATCH",
			body,
			headers: mutationHeaders(options),
		}),

	// 24. closePullRequest
	closePullRequest: (
		repo: string,
		number: number,
		options?: MutationHeaders,
	) =>
		requestJson<PullRequest>(
			`/api/v1/repos/${enc(repo)}/pulls/${number}/close`,
			{
				method: "POST",
				headers: mutationHeaders(options),
			},
		),

	mergePullRequest: (
		repo: string,
		number: number,
		head: string,
		options?: MutationHeaders,
	) =>
		requestJson<PullRequest>(
			`/api/v1/repos/${enc(repo)}/pulls/${number}/merge`,
			{
				method: "POST",
				body: { head },
				headers: mutationHeaders(options),
			},
		),

	// 25. listPrComments
	listPrComments: (repo: string, number: number) =>
		requestJson<{ comments: PrComment[] }>(
			`/api/v1/repos/${enc(repo)}/pulls/${number}/comments`,
		),

	// 26. addPrComment
	addPrComment: (
		repo: string,
		number: number,
		body: string,
		options?: MutationHeaders,
	) =>
		requestJson<PrComment>(
			`/api/v1/repos/${enc(repo)}/pulls/${number}/comments`,
			{
				method: "POST",
				body: { body },
				headers: mutationHeaders(options),
			},
		),

	// 27. listPrEvents
	listPrEvents: (repo: string, number: number) =>
		requestJson<{ events: PrEvent[] }>(
			`/api/v1/repos/${enc(repo)}/pulls/${number}/events`,
		),

	// 28. getPrChanges
	getPrChanges: (repo: string, number: number) =>
		requestJson<PrChanges>(
			`/api/v1/repos/${enc(repo)}/pulls/${number}/changes`,
		),

	// 29. getPrFile
	getPrFile: (repo: string, number: number, path: string) =>
		requestJson<PrFile>(`/api/v1/repos/${enc(repo)}/pulls/${number}/file`, {
			query: { path },
		}),

	// 30. listPrReviews
	listPrReviews: (repo: string, number: number) =>
		requestJson<{ reviews: PrReview[] }>(
			`/api/v1/repos/${enc(repo)}/pulls/${number}/reviews`,
		),

	// 31. submitPrReview
	submitPrReview: (
		repo: string,
		number: number,
		body: { verdict: ReviewVerdict; head: string; body?: string },
		options?: MutationHeaders,
	) =>
		requestJson<PrReview>(
			`/api/v1/repos/${enc(repo)}/pulls/${number}/reviews`,
			{
				method: "POST",
				body,
				headers: mutationHeaders(options),
			},
		),

	// 32. getPrReadiness
	getPrReadiness: (repo: string, number: number) =>
		requestJson<PrReadiness>(
			`/api/v1/repos/${enc(repo)}/pulls/${number}/readiness`,
		),

	// 33. createPrCredential
	createPrCredential: (
		repo: string,
		number: number,
		mode: "read" | "write",
		options?: MutationHeaders,
	) =>
		requestJson<PrCredential>(
			`/api/v1/repos/${enc(repo)}/pulls/${number}/credential`,
			{
				method: "POST",
				body: { mode },
				headers: mutationHeaders(options),
			},
		),
};
