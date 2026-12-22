import { Elysia, t } from "elysia";
import type { Actor, ModuleContext, Services } from "@bolt-issues/api";
import { mutationHeaders, operations } from "@bolt-issues/api";
import { Problem } from "@bolt-issues/core";
import type { ArtifactsWorkerBinding } from "./artifacts";
import {
	BlameSchema,
	CheckSchema,
	CommitSha,
	ContributorSchema,
	HISTORY_CURSOR_RE,
	IndexResultSchema,
	LastChangesSchema,
	MAX_CHANGES_LIMIT,
	MAX_COMMIT_LIMIT,
	MAX_REQUIRED_APPROVALS,
	MAX_REQUIRED_CHECKS,
	MemberRoleSchema,
	NewRepoName,
	PathHistorySchema,
	PrChangesSchema,
	PrCommentSchema,
	PrCredentialSchema,
	PrEventSchema,
	PrFileSchema,
	PrInboxSchema,
	PrNumberParam,
	PrReadinessSchema,
	PrReviewSchema,
	PrStatusSchema,
	PullRequestSchema,
	RepoAuthorsSchema,
	RepoCommitDetailSchema,
	RepoCommitsSchema,
	RepoFileSchema,
	RepoNameParam,
	RepoOverviewSchema,
	RepoRefsSchema,
	RepoSettingsSchema,
	RepoTreeSchema,
	ReviewVerdictSchema,
	gitPath,
} from "./schemas";
import { GitService, type GitActor } from "./service";

export interface GitEnv {
	DB: D1Database;
	ARTIFACTS?: ArtifactsWorkerBinding;
}

export function gitServiceFor<Env extends GitEnv>(
	services: () => Pick<Services<Env>, "env" | "db">,
): GitService {
	const current = services();
	const artifacts = current.env.ARTIFACTS;
	if (!artifacts) {
		throw new Problem(
			404,
			"Git hosting is disabled. Ask the operator to configure the ARTIFACTS binding.",
		);
	}
	return new GitService({ db: current.db, d1: current.env.DB, artifacts });
}

const asGitActor = (actor: Actor): GitActor => ({
	userId: actor.userId,
	credentialId: actor.credential.id,
	via: actor.via,
	permissions: actor.permissions,
});

const parseCsv = (value: string | undefined): string[] | undefined => {
	if (!value) return undefined;
	const parts = value
		.split(",")
		.map((part) => part.trim())
		.filter(Boolean);
	return parts.length > 0 ? parts : undefined;
};

const cloneable = <R extends { name: string }>(repo: R, request: Request) => ({
	...repo,
	cloneUrl: new URL(request.url).origin + gitPath(repo.name),
});

const reposOp = operations("repos");
const codeOp = operations("code");
const pullsOp = operations("pulls");

export const gitRoutes = <Env extends GitEnv>({
	auth,
	services,
}: ModuleContext<Env>) =>
	new Elysia()
		.use(auth)
		// --- Repositories, settings, contributors ---
		.get(
			"/repos",
			{
				...reposOp({
					id: "listRepos",
					summary: "List repositories",
					description:
						"Lists every repository in this deployment with its default branch, " +
						"current tip commit, open pull request count, and your access role. " +
						"Call getRepo or getRepoTree next to inspect a repository.",
					permission: "repos.read",
					agent: "read",
				}),
				response: t.Object({ repos: t.Array(RepoOverviewSchema) }),
			},
			async ({ actor, request }) => {
				const { repos } = await gitServiceFor(services).listRepos(
					asGitActor(actor),
				);
				return { repos: repos.map((repo) => cloneable(repo, request)) };
			},
		)
		.post(
			"/repos",
			{
				headers: mutationHeaders,
				...reposOp({
					id: "createRepo",
					summary: "Create a repository",
					description:
						"Creates a new Git repository in Cloudflare Artifacts and registers " +
						"it in D1 with the caller as its maintainer. Push the first commits " +
						"to `cloneUrl`.",
					permission: "repos.admin",
					agent: "write",
				}),
				body: t.Object({
					name: NewRepoName,
					description: t.Optional(t.String({ maxLength: 500 })),
					defaultBranch: t.Optional(
						t.String({ minLength: 1, maxLength: 100 }),
					),
				}),
				response: RepoOverviewSchema,
			},
			async ({ actor, body, request }) =>
				cloneable(
					await gitServiceFor(services).createRepo(
						asGitActor(actor),
						body,
					),
					request,
				),
		)
		.get(
			"/repos/:repo",
			{
				...reposOp({
					id: "getRepo",
					summary: "Get repository overview",
					description:
						"Returns metadata, default branch, current tip commit, open pull " +
						"request count, required checks and approvals, and your access role.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({ repo: RepoNameParam }),
				response: RepoOverviewSchema,
			},
			async ({ actor, params, request }) =>
				cloneable(
					await gitServiceFor(services).getRepo(
						asGitActor(actor),
						params.repo,
					),
					request,
				),
		)
		.get(
			"/repos/:repo/settings",
			{
				...reposOp({
					id: "getRepoSettings",
					summary: "Get repository merge settings",
					description:
						"Returns the repository's required checks and required approvals.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({ repo: RepoNameParam }),
				response: RepoSettingsSchema,
			},
			({ params }) =>
				gitServiceFor(services).getRepoSettings(params.repo),
		)
		.patch(
			"/repos/:repo/settings",
			{
				headers: mutationHeaders,
				...reposOp({
					id: "updateRepoSettings",
					summary: "Update repository merge settings",
					description:
						"Changes the required check contexts and minimum required approvals " +
						"for pull requests in this repository.",
					permission: "repos.admin",
					agent: "write",
				}),
				params: t.Object({ repo: RepoNameParam }),
				body: t.Object({
					requiredChecks: t.Optional(
						t.Array(t.String({ minLength: 1, maxLength: 80 }), {
							maxItems: MAX_REQUIRED_CHECKS,
						}),
					),
					requiredApprovals: t.Optional(
						t.Integer({
							minimum: 0,
							maximum: MAX_REQUIRED_APPROVALS,
						}),
					),
				}),
				response: RepoSettingsSchema,
			},
			({ actor, params, body }) =>
				gitServiceFor(services).updateRepoSettings(
					asGitActor(actor),
					params.repo,
					body,
				),
		)
		.get(
			"/repos/:repo/contributors",
			{
				...reposOp({
					id: "listContributors",
					summary: "List repository contributors",
					description:
						"Lists every explicit writer and maintainer configured on this repository.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({ repo: RepoNameParam }),
				response: t.Object({
					contributors: t.Array(ContributorSchema),
				}),
			},
			({ params }) =>
				gitServiceFor(services).listContributors(params.repo),
		)
		.post(
			"/repos/:repo/contributors",
			{
				headers: mutationHeaders,
				...reposOp({
					id: "addContributor",
					summary: "Add or update a repository contributor",
					description:
						"Grants a user the writer or maintainer role on this repository. " +
						"Calling again with a new role updates it; omitting role preserves the existing role.",
					permission: "repos.admin",
					agent: "write",
				}),
				params: t.Object({ repo: RepoNameParam }),
				body: t.Object({
					userId: t.String({ minLength: 1, maxLength: 64 }),
					role: t.Optional(MemberRoleSchema),
				}),
				response: ContributorSchema,
			},
			({ actor, params, body }) =>
				gitServiceFor(services).addContributor(
					asGitActor(actor),
					params.repo,
					body,
				),
		)
		.delete(
			"/repos/:repo/contributors/:userId",
			{
				headers: mutationHeaders,
				...reposOp({
					id: "removeContributor",
					summary: "Remove a repository contributor",
					description:
						"Removes a user's explicit contributor role from this repository.",
					permission: "repos.admin",
					agent: "destructive",
				}),
				params: t.Object({
					repo: RepoNameParam,
					userId: t.String({ minLength: 1, maxLength: 64 }),
				}),
				response: t.Object({ removed: t.Boolean() }),
			},
			({ params }) =>
				gitServiceFor(services).removeContributor(
					params.repo,
					params.userId,
				),
		)
		// --- Code browsing, history, blame, commit index ---
		.get(
			"/repos/:repo/tree",
			{
				...codeOp({
					id: "getRepoTree",
					summary: "List directory entries",
					description:
						"Lists files and subdirectories at a path and ref (defaulting to the " +
						"repository's default branch root). Call getRepoFile to read a file.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({ repo: RepoNameParam }),
				query: t.Object({
					ref: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
					path: t.Optional(t.String({ maxLength: 1024 })),
				}),
				response: RepoTreeSchema,
			},
			({ params, query }) =>
				gitServiceFor(services).getTree(
					params.repo,
					query.ref,
					query.path ?? "",
				),
		)
		.get(
			"/repos/:repo/file",
			{
				...codeOp({
					id: "getRepoFile",
					summary: "Read a file",
					description:
						"Reads one file at a ref (defaulting to the default branch). Returns " +
						"UTF-8 text, or flags binary or oversized files.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({ repo: RepoNameParam }),
				query: t.Object({
					path: t.String({ minLength: 1, maxLength: 1024 }),
					ref: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
				}),
				response: RepoFileSchema,
			},
			({ params, query }) =>
				gitServiceFor(services).getFile(
					params.repo,
					query.path,
					query.ref,
				),
		)
		.get(
			"/repos/:repo/refs",
			{
				...codeOp({
					id: "getRepoRefs",
					summary: "List branches and tags",
					description:
						"Returns the repository's real default branch, branches, and tags.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({ repo: RepoNameParam }),
				response: RepoRefsSchema,
			},
			({ params }) => gitServiceFor(services).getRefs(params.repo),
		)
		.get(
			"/repos/:repo/commits",
			{
				...codeOp({
					id: "listRepoCommits",
					summary: "List commit history",
					description:
						"Returns first-parent commits newest-first starting at ref (default " +
						"branch when omitted), plus indexed file-change counts when available.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({ repo: RepoNameParam }),
				query: t.Object({
					ref: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
					limit: t.Optional(
						t.Integer({ minimum: 1, maximum: MAX_COMMIT_LIMIT }),
					),
				}),
				response: RepoCommitsSchema,
			},
			({ params, query }) =>
				gitServiceFor(services).listCommits(
					params.repo,
					query.ref,
					query.limit,
				),
		)
		.get(
			"/repos/:repo/commits/:sha",
			{
				...codeOp({
					id: "getRepoCommit",
					summary: "Get commit detail",
					description:
						"Returns a commit's metadata, first parent, and changed files.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({ repo: RepoNameParam, sha: CommitSha }),
				response: RepoCommitDetailSchema,
			},
			({ params }) =>
				gitServiceFor(services).getCommit(params.repo, params.sha),
		)
		.get(
			"/repos/:repo/changes",
			{
				...codeOp({
					id: "listRepoChanges",
					summary: "Search indexed commit history by path and author",
					description:
						"Returns commits touching a file or directory, optionally filtered by " +
						"comma-separated author emails, time range, or changed-file counts. " +
						"Call indexRepoCommits first if state is 'indexing'.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({ repo: RepoNameParam }),
				query: t.Object({
					ref: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
					path: t.Optional(t.String({ maxLength: 1024 })),
					kind: t.Optional(
						t.Union([t.Literal("file"), t.Literal("folder")]),
					),
					authors: t.Optional(t.String({ maxLength: 1000 })),
					excludeAuthors: t.Optional(t.String({ maxLength: 1000 })),
					since: t.Optional(t.Integer({ minimum: 0 })),
					until: t.Optional(t.Integer({ minimum: 0 })),
					minFiles: t.Optional(t.Integer({ minimum: 0 })),
					maxFiles: t.Optional(t.Integer({ minimum: 0 })),
					cursor: t.Optional(
						t.String({ pattern: HISTORY_CURSOR_RE.source }),
					),
					limit: t.Optional(
						t.Integer({ minimum: 1, maximum: MAX_CHANGES_LIMIT }),
					),
				}),
				response: PathHistorySchema,
			},
			({ params, query }) =>
				gitServiceFor(services).listChanges(params.repo, {
					ref: query.ref,
					path: query.path,
					kind: query.kind,
					authors: parseCsv(query.authors),
					excludeAuthors: parseCsv(query.excludeAuthors),
					since: query.since,
					until: query.until,
					minFiles: query.minFiles,
					maxFiles: query.maxFiles,
					cursor: query.cursor,
					limit: query.limit,
				}),
		)
		.get(
			"/repos/:repo/authors",
			{
				...codeOp({
					id: "listRepoAuthors",
					summary: "List indexed commit authors",
					description:
						"Lists commit authors from the repository's D1 commit index, most commits first.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({ repo: RepoNameParam }),
				response: RepoAuthorsSchema,
			},
			({ params }) => gitServiceFor(services).listAuthors(params.repo),
		)
		.get(
			"/repos/:repo/last-changes",
			{
				...codeOp({
					id: "getRepoLastChanges",
					summary: "Get last commit per directory entry",
					description:
						"Returns the most recent commit touching each entry in a directory.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({ repo: RepoNameParam }),
				query: t.Object({
					ref: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
					path: t.Optional(t.String({ maxLength: 1024 })),
				}),
				response: LastChangesSchema,
			},
			({ params, query }) =>
				gitServiceFor(services).getLastChanges(
					params.repo,
					query.ref,
					query.path ?? "",
				),
		)
		.get(
			"/repos/:repo/blame",
			{
				...codeOp({
					id: "getRepoBlame",
					summary: "Get line-by-line blame for a file",
					description:
						"Returns 1-based line ranges attributed to the commit that last modified each line.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({ repo: RepoNameParam }),
				query: t.Object({
					path: t.String({ minLength: 1, maxLength: 1024 }),
					ref: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
				}),
				response: BlameSchema,
			},
			({ params, query }) =>
				gitServiceFor(services).getBlame(
					params.repo,
					query.path,
					query.ref,
				),
		)
		.post(
			"/repos/:repo/index",
			{
				headers: mutationHeaders,
				...codeOp({
					id: "indexRepoCommits",
					summary: "Index repository commits into D1",
					description:
						"Indexes default-branch commits and changed files into D1 so path history, " +
						"author search, last-changes, and blame answer immediately.",
					permission: "repos.write",
					agent: "write",
				}),
				params: t.Object({ repo: RepoNameParam }),
				body: t.Object({
					limit: t.Optional(t.Integer({ minimum: 1, maximum: 200 })),
				}),
				response: IndexResultSchema,
			},
			({ params, body }) =>
				gitServiceFor(services).indexCommits(params.repo, body.limit),
		)
		// --- Pull Requests ---
		.get(
			"/pulls/inbox",
			{
				...pullsOp({
					id: "getPrInbox",
					summary: "Get pull request inbox",
					description:
						"Returns your open pull requests and open non-draft pull requests " +
						"from others waiting for your review.",
					permission: "repos.read",
					agent: "read",
				}),
				query: t.Object({
					repo: t.Optional(RepoNameParam),
				}),
				response: PrInboxSchema,
			},
			({ actor, query }) =>
				gitServiceFor(services).getPrInbox(
					asGitActor(actor),
					query.repo,
				),
		)
		.get(
			"/repos/:repo/pulls",
			{
				...pullsOp({
					id: "listPullRequests",
					summary: "List pull requests",
					description:
						"Lists pull requests in a repository, newest first, optionally filtered " +
						"by status, draft flag, or authorId.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({ repo: RepoNameParam }),
				query: t.Object({
					status: t.Optional(PrStatusSchema),
					draft: t.Optional(t.Boolean()),
					authorId: t.Optional(
						t.String({ minLength: 1, maxLength: 64 }),
					),
				}),
				response: t.Object({ pulls: t.Array(PullRequestSchema) }),
			},
			({ params, query }) =>
				gitServiceFor(services).listPullRequests(params.repo, query),
		)
		.post(
			"/repos/:repo/pulls",
			{
				headers: mutationHeaders,
				...pullsOp({
					id: "createPullRequest",
					summary: "Open a pull request",
					description:
						"Opens a pull request targeting refs/pr/<n>/head in this repository. " +
						"Call createPrCredential with mode 'write' next to push commits to it.",
					permission: "repos.write",
					agent: "write",
				}),
				params: t.Object({ repo: RepoNameParam }),
				body: t.Object({
					title: t.String({ minLength: 1, maxLength: 200 }),
					body: t.Optional(t.String({ maxLength: 20_000 })),
					draft: t.Optional(t.Boolean()),
					baseBranch: t.Optional(
						t.String({ minLength: 1, maxLength: 100 }),
					),
				}),
				response: PullRequestSchema,
			},
			({ actor, params, body }) =>
				gitServiceFor(services).createPullRequest(
					asGitActor(actor),
					params.repo,
					body,
				),
		)
		.get(
			"/repos/:repo/pulls/:number",
			{
				...pullsOp({
					id: "getPullRequest",
					summary: "Get a pull request",
					description:
						"Returns pull request metadata and refreshes its current head SHA from Artifacts.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({
					repo: RepoNameParam,
					number: PrNumberParam,
				}),
				response: PullRequestSchema,
			},
			({ params }) =>
				gitServiceFor(services).getPullRequest(
					params.repo,
					params.number,
				),
		)
		.patch(
			"/repos/:repo/pulls/:number",
			{
				headers: mutationHeaders,
				...pullsOp({
					id: "updatePullRequest",
					summary: "Update a pull request",
					description:
						"Updates a pull request's title, body, or draft state (set draft: false " +
						"to mark ready for review). Only the author or a maintainer may edit it.",
					permission: "repos.write",
					agent: "write",
				}),
				params: t.Object({
					repo: RepoNameParam,
					number: PrNumberParam,
				}),
				body: t.Object({
					title: t.Optional(
						t.String({ minLength: 1, maxLength: 200 }),
					),
					body: t.Optional(t.String({ maxLength: 20_000 })),
					draft: t.Optional(t.Boolean()),
				}),
				response: PullRequestSchema,
			},
			({ actor, params, body }) =>
				gitServiceFor(services).updatePullRequest(
					asGitActor(actor),
					params.repo,
					params.number,
					body,
				),
		)
		.post(
			"/repos/:repo/pulls/:number/merge",
			{
				headers: mutationHeaders,
				...pullsOp({
					id: "mergePullRequest",
					summary: "Merge a pull request",
					description:
						"Merges a ready pull request into its base branch with a merge " +
						"commit. Maintainers only. Call getPrReadiness first and send the " +
						"`head` you checked: a 409 says what's in the way, such as a newer " +
						"push, a missing approval or files that both sides changed. An app's " +
						"repository goes live with the merge.",
					permission: "repos.write",
					agent: "destructive",
				}),
				params: t.Object({
					repo: RepoNameParam,
					number: PrNumberParam,
				}),
				body: t.Object({ head: CommitSha }),
				response: PullRequestSchema,
			},
			({ actor, params, body }) =>
				gitServiceFor(services).mergePullRequest(
					asGitActor(actor),
					params.repo,
					params.number,
					body.head,
				),
		)
		.post(
			"/repos/:repo/commits/:commit/checks",
			{
				headers: mutationHeaders,
				...pullsOp({
					id: "reportCheck",
					summary: "Report a check on a commit",
					description:
						"Records the result of a check, such as a CI run, on a commit. " +
						"Reporting the same `context` again replaces it. A pull request that " +
						"requires the check can merge once it's passing on its head. " +
						"Maintainers only, and not with a session or token that pushed the " +
						"pull request.",
					permission: "repos.write",
					agent: "write",
				}),
				params: t.Object({ repo: RepoNameParam, commit: CommitSha }),
				body: t.Object({
					context: CheckSchema.properties.context,
					state: CheckSchema.properties.state,
					url: t.Optional(t.String({ maxLength: 2000 })),
				}),
				response: CheckSchema,
			},
			({ actor, params, body }) =>
				gitServiceFor(services).reportCheck(
					asGitActor(actor),
					params.repo,
					params.commit,
					body,
				),
		)
		.post(
			"/repos/:repo/pulls/:number/close",
			{
				headers: mutationHeaders,
				...pullsOp({
					id: "closePullRequest",
					summary: "Close a pull request",
					description:
						"Closes an open pull request and revokes its active push credentials.",
					permission: "repos.write",
					agent: "destructive",
				}),
				params: t.Object({
					repo: RepoNameParam,
					number: PrNumberParam,
				}),
				response: PullRequestSchema,
			},
			({ actor, params }) =>
				gitServiceFor(services).closePullRequest(
					asGitActor(actor),
					params.repo,
					params.number,
				),
		)
		.get(
			"/repos/:repo/pulls/:number/comments",
			{
				...pullsOp({
					id: "listPrComments",
					summary: "List pull request comments",
					description:
						"Returns comments on a pull request in chronological order.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({
					repo: RepoNameParam,
					number: PrNumberParam,
				}),
				response: t.Object({ comments: t.Array(PrCommentSchema) }),
			},
			({ params }) =>
				gitServiceFor(services).listPrComments(
					params.repo,
					params.number,
				),
		)
		.post(
			"/repos/:repo/pulls/:number/comments",
			{
				headers: mutationHeaders,
				...pullsOp({
					id: "addPrComment",
					summary: "Comment on a pull request",
					description: "Posts a Markdown comment on a pull request.",
					permission: "repos.write",
					agent: "write",
				}),
				params: t.Object({
					repo: RepoNameParam,
					number: PrNumberParam,
				}),
				body: t.Object({
					body: t.String({ minLength: 1, maxLength: 20_000 }),
				}),
				response: PrCommentSchema,
			},
			({ actor, params, body }) =>
				gitServiceFor(services).addPrComment(
					asGitActor(actor),
					params.repo,
					params.number,
					body.body,
				),
		)
		.get(
			"/repos/:repo/pulls/:number/events",
			{
				...pullsOp({
					id: "listPrEvents",
					summary: "List pull request timeline events",
					description:
						"Returns the chronological timeline of opens, pushes, reviews, draft changes, and closes.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({
					repo: RepoNameParam,
					number: PrNumberParam,
				}),
				response: t.Object({ events: t.Array(PrEventSchema) }),
			},
			({ params }) =>
				gitServiceFor(services).listPrEvents(
					params.repo,
					params.number,
				),
		)
		.get(
			"/repos/:repo/pulls/:number/changes",
			{
				...pullsOp({
					id: "getPrChanges",
					summary: "List pull request commits and changed files",
					description:
						"Computes the pull request's commits and changed files against its base. " +
						"Call getPrFile to inspect a changed file's before/after contents.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({
					repo: RepoNameParam,
					number: PrNumberParam,
				}),
				response: PrChangesSchema,
			},
			({ params }) =>
				gitServiceFor(services).getPrChanges(
					params.repo,
					params.number,
				),
		)
		.get(
			"/repos/:repo/pulls/:number/file",
			{
				...pullsOp({
					id: "getPrFile",
					summary: "Get before/after contents of a pull request file",
					description:
						"Returns oldText and newText for one changed file in a pull request.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({
					repo: RepoNameParam,
					number: PrNumberParam,
				}),
				query: t.Object({
					path: t.String({ minLength: 1, maxLength: 1024 }),
				}),
				response: PrFileSchema,
			},
			({ params, query }) =>
				gitServiceFor(services).getPrFile(
					params.repo,
					params.number,
					query.path,
				),
		)
		.get(
			"/repos/:repo/pulls/:number/reviews",
			{
				...pullsOp({
					id: "listPrReviews",
					summary: "List pull request reviews",
					description:
						"Lists reviews submitted on this pull request, marking whether each " +
						"matches the current head commit.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({
					repo: RepoNameParam,
					number: PrNumberParam,
				}),
				response: t.Object({ reviews: t.Array(PrReviewSchema) }),
			},
			({ params }) =>
				gitServiceFor(services).listPrReviews(
					params.repo,
					params.number,
				),
		)
		.post(
			"/repos/:repo/pulls/:number/reviews",
			{
				headers: mutationHeaders,
				...pullsOp({
					id: "submitPrReview",
					summary: "Submit a head-pinned pull request review",
					description:
						"Submits an approval or request for changes pinned to the PR's current head SHA. " +
						"Rejects stale heads (409) and refuses self-approval from any session that opened " +
						"or took a push credential for the PR (403).",
					permission: "repos.write",
					agent: "write",
				}),
				params: t.Object({
					repo: RepoNameParam,
					number: PrNumberParam,
				}),
				body: t.Object({
					verdict: ReviewVerdictSchema,
					head: CommitSha,
					body: t.Optional(t.String({ maxLength: 20_000 })),
				}),
				response: PrReviewSchema,
			},
			({ actor, params, body }) =>
				gitServiceFor(services).submitPrReview(
					asGitActor(actor),
					params.repo,
					params.number,
					body,
				),
		)
		.get(
			"/repos/:repo/pulls/:number/readiness",
			{
				...pullsOp({
					id: "getPrReadiness",
					summary: "Check pull request merge readiness",
					description:
						"Evaluates approvals, change requests, required checks, draft status, " +
						"and blockers for an open pull request.",
					permission: "repos.read",
					agent: "read",
				}),
				params: t.Object({
					repo: RepoNameParam,
					number: PrNumberParam,
				}),
				response: PrReadinessSchema,
			},
			({ params }) =>
				gitServiceFor(services).getPrReadiness(
					params.repo,
					params.number,
				),
		)
		.post(
			"/repos/:repo/pulls/:number/credential",
			{
				headers: mutationHeaders,
				...pullsOp({
					id: "createPrCredential",
					summary: "Mint a short-lived pull request Git credential",
					description:
						"Mints a short-lived read token directly for Artifacts, or a scoped " +
						"write credential for this deployment's Git address (refs/pr/<n>/head " +
						"only). An access token with repos.write can push there too.",
					permission: "repos.read",
					agent: "write",
				}),
				params: t.Object({
					repo: RepoNameParam,
					number: PrNumberParam,
				}),
				body: t.Object({
					mode: t.Union([t.Literal("read"), t.Literal("write")]),
				}),
				response: PrCredentialSchema,
			},
			({ actor, params, body, request }) =>
				gitServiceFor(services).createPrCredential(
					asGitActor(actor),
					params.repo,
					params.number,
					body.mode,
					new URL(request.url).origin,
				),
		);
