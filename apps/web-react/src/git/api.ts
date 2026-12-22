import {
	requestJson,
	type ApiResult,
	type MutationHeaders,
} from "@bolt-issues/client/api";

export const NEW_REPO_NAME_PATTERN = "^[a-z](?:[a-z0-9-]{0,38}[a-z0-9])$";
export const CHECK_CONTEXT_PATTERN = "^[a-z0-9][a-z0-9._/-]{0,79}$";
export const MAX_REQUIRED_CHECKS = 10;
export const MAX_REQUIRED_APPROVALS = 5;

export type RepoAccess = "maintainer" | "writer" | "reader";
export type MemberRole = "writer" | "maintainer";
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

export type PrReadiness = {
	state: "ready" | "blocked";
	head: string | null;
	reasons: { reason: ReadinessReason; detail: string }[];
	approvals: number;
	requiredApprovals: number;
	changesRequested: number;
	checks: {
		context: string;
		required: boolean;
		state: CheckState | null;
		url: string | null;
	}[];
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

export type ListChangesQuery = {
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
};

export type ListPullsQuery = {
	status?: PrStatus | undefined;
	draft?: boolean | undefined;
	authorId?: string | undefined;
};

function mutationHeadersOf(options?: MutationHeaders): Record<string, string> {
	return options?.headers ?? { "mutation-id": crypto.randomUUID() };
}

export function createGitApiClient(origin?: string, fetchImpl?: typeof fetch) {
	const call = <T>(
		path: string,
		options?: Omit<
			Parameters<typeof requestJson<T>>[1],
			"origin" | "fetchImpl"
		>,
	): Promise<ApiResult<T>> =>
		requestJson<T>(path, {
			...options,
			...(origin !== undefined && { origin }),
			...(fetchImpl !== undefined && { fetchImpl }),
		});

	const enc = (part: string) => encodeURIComponent(part);

	return {
		listRepos: () => call<{ repos: RepoOverview[] }>("/api/v1/repos"),

		createRepo: (
			input: {
				name: string;
				description?: string | undefined;
				defaultBranch?: string | undefined;
			},
			options?: MutationHeaders,
		) =>
			call<RepoOverview>("/api/v1/repos", {
				method: "POST",
				body: input,
				headers: mutationHeadersOf(options),
			}),

		getRepo: (repo: string) =>
			call<RepoOverview>(`/api/v1/repos/${enc(repo)}`),

		getRepoSettings: (repo: string) =>
			call<RepoSettings>(`/api/v1/repos/${enc(repo)}/settings`),

		updateRepoSettings: (
			repo: string,
			input: {
				requiredChecks?: string[] | undefined;
				requiredApprovals?: number | undefined;
			},
			options?: MutationHeaders,
		) =>
			call<RepoSettings>(`/api/v1/repos/${enc(repo)}/settings`, {
				method: "PATCH",
				body: input,
				headers: mutationHeadersOf(options),
			}),

		listContributors: (repo: string) =>
			call<{ contributors: Contributor[] }>(
				`/api/v1/repos/${enc(repo)}/contributors`,
			),

		addContributor: (
			repo: string,
			input: { userId: string; role?: MemberRole | undefined },
			options?: MutationHeaders,
		) =>
			call<Contributor>(`/api/v1/repos/${enc(repo)}/contributors`, {
				method: "POST",
				body: input,
				headers: mutationHeadersOf(options),
			}),

		removeContributor: (
			repo: string,
			userId: string,
			options?: MutationHeaders,
		) =>
			call<{ removed: boolean }>(
				`/api/v1/repos/${enc(repo)}/contributors/${enc(userId)}`,
				{
					method: "DELETE",
					headers: mutationHeadersOf(options),
				},
			),

		getRepoTree: (
			repo: string,
			query?: { ref?: string | undefined; path?: string | undefined },
		) => call<RepoTree>(`/api/v1/repos/${enc(repo)}/tree`, { query }),

		getRepoFile: (
			repo: string,
			query: { path: string; ref?: string | undefined },
		) => call<RepoFile>(`/api/v1/repos/${enc(repo)}/file`, { query }),

		getRepoRefs: (repo: string) =>
			call<RepoRefs>(`/api/v1/repos/${enc(repo)}/refs`),

		listRepoCommits: (
			repo: string,
			query?: { ref?: string | undefined; limit?: number | undefined },
		) => call<RepoCommits>(`/api/v1/repos/${enc(repo)}/commits`, { query }),

		getRepoCommit: (repo: string, sha: string) =>
			call<RepoCommitDetail>(
				`/api/v1/repos/${enc(repo)}/commits/${enc(sha)}`,
			),

		listRepoChanges: (repo: string, query?: ListChangesQuery) =>
			call<PathHistory>(`/api/v1/repos/${enc(repo)}/changes`, { query }),

		listRepoAuthors: (repo: string) =>
			call<RepoAuthors>(`/api/v1/repos/${enc(repo)}/authors`),

		getRepoLastChanges: (
			repo: string,
			query?: { ref?: string | undefined; path?: string | undefined },
		) =>
			call<LastChanges>(`/api/v1/repos/${enc(repo)}/last-changes`, {
				query,
			}),

		getRepoBlame: (
			repo: string,
			query: { path: string; ref?: string | undefined },
		) => call<Blame>(`/api/v1/repos/${enc(repo)}/blame`, { query }),

		indexRepoCommits: (
			repo: string,
			body: { limit?: number | undefined } = {},
			options?: MutationHeaders,
		) =>
			call<IndexResult>(`/api/v1/repos/${enc(repo)}/index`, {
				method: "POST",
				body,
				headers: mutationHeadersOf(options),
			}),

		getPrInbox: (repo?: string) =>
			call<PrInbox>("/api/v1/pulls/inbox", {
				query: repo ? { repo } : undefined,
			}),

		listPullRequests: (repo: string, query?: ListPullsQuery) =>
			call<{ pulls: PullRequest[] }>(`/api/v1/repos/${enc(repo)}/pulls`, {
				query,
			}),

		createPullRequest: (
			repo: string,
			input: {
				title: string;
				body?: string | undefined;
				draft?: boolean | undefined;
				baseBranch?: string | undefined;
			},
			options?: MutationHeaders,
		) =>
			call<PullRequest>(`/api/v1/repos/${enc(repo)}/pulls`, {
				method: "POST",
				body: input,
				headers: mutationHeadersOf(options),
			}),

		getPullRequest: (repo: string, number: number) =>
			call<PullRequest>(`/api/v1/repos/${enc(repo)}/pulls/${number}`),

		updatePullRequest: (
			repo: string,
			number: number,
			input: {
				title?: string | undefined;
				body?: string | undefined;
				draft?: boolean | undefined;
			},
			options?: MutationHeaders,
		) =>
			call<PullRequest>(`/api/v1/repos/${enc(repo)}/pulls/${number}`, {
				method: "PATCH",
				body: input,
				headers: mutationHeadersOf(options),
			}),

		closePullRequest: (
			repo: string,
			number: number,
			options?: MutationHeaders,
		) =>
			call<PullRequest>(
				`/api/v1/repos/${enc(repo)}/pulls/${number}/close`,
				{
					method: "POST",
					headers: mutationHeadersOf(options),
				},
			),

		listPrComments: (repo: string, number: number) =>
			call<{ comments: PrComment[] }>(
				`/api/v1/repos/${enc(repo)}/pulls/${number}/comments`,
			),

		addPrComment: (
			repo: string,
			number: number,
			body: string,
			options?: MutationHeaders,
		) =>
			call<PrComment>(
				`/api/v1/repos/${enc(repo)}/pulls/${number}/comments`,
				{
					method: "POST",
					body: { body },
					headers: mutationHeadersOf(options),
				},
			),

		listPrEvents: (repo: string, number: number) =>
			call<{ events: PrEvent[] }>(
				`/api/v1/repos/${enc(repo)}/pulls/${number}/events`,
			),

		getPrChanges: (repo: string, number: number) =>
			call<PrChanges>(
				`/api/v1/repos/${enc(repo)}/pulls/${number}/changes`,
			),

		getPrFile: (repo: string, number: number, path: string) =>
			call<PrFile>(`/api/v1/repos/${enc(repo)}/pulls/${number}/file`, {
				query: { path },
			}),

		listPrReviews: (repo: string, number: number) =>
			call<{ reviews: PrReview[] }>(
				`/api/v1/repos/${enc(repo)}/pulls/${number}/reviews`,
			),

		submitPrReview: (
			repo: string,
			number: number,
			input: {
				verdict: ReviewVerdict;
				head: string;
				body?: string | undefined;
			},
			options?: MutationHeaders,
		) =>
			call<PrReview>(
				`/api/v1/repos/${enc(repo)}/pulls/${number}/reviews`,
				{
					method: "POST",
					body: input,
					headers: mutationHeadersOf(options),
				},
			),

		getPrReadiness: (repo: string, number: number) =>
			call<PrReadiness>(
				`/api/v1/repos/${enc(repo)}/pulls/${number}/readiness`,
			),

		createPrCredential: (
			repo: string,
			number: number,
			mode: "read" | "write",
			options?: MutationHeaders,
		) =>
			call<PrCredential>(
				`/api/v1/repos/${enc(repo)}/pulls/${number}/credential`,
				{
					method: "POST",
					body: { mode },
					headers: mutationHeadersOf(options),
				},
			),
	};
}

export type GitApiClient = ReturnType<typeof createGitApiClient>;

export const defaultGitApi = createGitApiClient();
