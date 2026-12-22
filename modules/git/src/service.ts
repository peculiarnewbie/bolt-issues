import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import {
	appendEvent,
	chunk,
	conflict,
	invalid,
	newId,
	notFound,
	Problem,
	type CodeActor,
	type CodeHost,
	type CodeReader,
	type CodeStore,
	type Consumer,
	type Ref,
	type RefProvider,
	type RefStatus,
	users,
} from "@bolt-issues/core";
import type { Permission } from "@bolt-issues/api";
import {
	artifactsErrorCode,
	branchTip,
	readRepoRefs,
	tokenSecret,
	withRepo,
	type ArtifactsWorkerBinding,
} from "./artifacts";
import { blobAt, blobText, diffTrees } from "./changes";
import { CommitIndex, type ChangeFilters } from "./commit-index";
import {
	commitView,
	readCommit,
	readFile,
	readFolder,
	readHistory,
} from "./git-read";
import {
	prChecks,
	prComments,
	prEvents,
	prPushers,
	prPushTokens,
	prReviews,
	pullRequests,
	repoContributors,
	repos,
	type CheckState,
	type MemberRole,
	type PrStatus,
	type ReviewVerdict,
} from "./git-sql";
import {
	CannotMerge,
	compareHistory,
	mergeTrees,
	objectId,
	pushRef,
	writeCommit,
} from "./merge";
import { prRange } from "./pr-range";
import {
	refusal,
	ZERO,
	type GitGrant,
	type GitPushed,
	type ReceivePackCommand,
} from "./git-proxy";
import type { ListRefs } from "./refs";
import {
	CHECK_CONTEXT_RE,
	COMMIT_SHA_RE,
	DEFAULT_CHANGES_LIMIT,
	DEFAULT_COMMIT_LIMIT,
	FORK_SUFFIX_RE,
	gitPath,
	isSafeDirectoryPath,
	isSafeRepoPath,
	MAX_CHANGES_LIMIT,
	MAX_COMMIT_LIMIT,
	MAX_REQUIRED_APPROVALS,
	MAX_REQUIRED_CHECKS,
	NEW_REPO_NAME_RE,
	PR_PUSH_TOKEN_PREFIX,
	prRef,
	REPO_NAME_RE,
} from "./schemas";

export type GitActor = {
	userId: string;
	credentialId: string;
	via: string;
	permissions: ReadonlySet<Permission>;
};

export type GitServiceDeps = {
	db: DrizzleD1Database;
	d1?: D1Database;
	artifacts: ArtifactsWorkerBinding;
	listRefs?: ListRefs;
	now?: () => Date;
	/** How a merge reaches Artifacts. */
	fetch?: (request: Request) => Promise<Response>;
};

const PUSH_TOKEN_TTL_SECONDS = 600;
const READ_TOKEN_TTL_SECONDS = 600;
const CHUNK_SIZE = 50;

const parseJsonArray = (raw: string): string[] => {
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed)
			? parsed.filter((item): item is string => typeof item === "string")
			: [];
	} catch {
		return [];
	}
};

async function sha256Hex(value: string): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(value),
	);
	return Array.from(new Uint8Array(digest), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");
}

function randomHex(byteCount = 32): string {
	const bytes = new Uint8Array(byteCount);
	crypto.getRandomValues(bytes);
	return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The commit that brought `head` in as a merged parent. */
const mergeOf = (
	commits: readonly { hash: string; parents?: readonly string[] }[],
	head: string,
) => commits.find((c) => c.parents?.slice(1).includes(head))?.hash;

function prView(row: typeof pullRequests.$inferSelect) {
	return {
		repo: row.repo,
		number: row.number,
		title: row.title,
		body: row.body,
		authorId: row.authorId,
		baseBranch: row.baseBranch,
		baseCommit: row.baseCommit,
		ref: prRef(row.number),
		head: row.head,
		status: row.status,
		draft: row.draft,
		mergeCommit: row.mergeCommit,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		closedAt: row.closedAt,
		mergedAt: row.mergedAt,
	};
}

export class GitService {
	readonly db: DrizzleD1Database;
	readonly artifacts: ArtifactsWorkerBinding;
	readonly index: CommitIndex;
	private readonly listRefs: ListRefs | undefined;
	private readonly now: () => Date;
	private readonly fetch: (request: Request) => Promise<Response>;

	constructor(deps: GitServiceDeps) {
		this.db = deps.db;
		this.artifacts = deps.artifacts;
		this.listRefs = deps.listRefs;
		this.now = deps.now ?? (() => new Date());
		this.fetch = deps.fetch ?? ((request) => fetch(request));
		const d1 =
			deps.d1 ?? (deps.db as unknown as { $client: D1Database }).$client;
		this.index = new CommitIndex(d1, deps.artifacts);
	}

	private isoNow(): string {
		return this.now().toISOString();
	}

	private async requireRepo(name: string) {
		const [row] = await this.db
			.select()
			.from(repos)
			.where(eq(repos.name, name));
		if (!row) throw notFound(`There's no repository "${name}".`);
		return row;
	}

	private async requirePr(repo: string, number: number) {
		const [row] = await this.db
			.select()
			.from(pullRequests)
			.where(
				and(
					eq(pullRequests.repo, repo),
					eq(pullRequests.number, number),
				),
			);
		if (!row)
			throw notFound(
				`There's no pull request #${number} in repository "${repo}".`,
			);
		return row;
	}

	async resolveAccess(
		repo: string,
		actor: GitActor,
	): Promise<"maintainer" | "writer" | "reader"> {
		if (actor.permissions.has("repos.admin")) return "maintainer";
		// A read-only token stays read-only on its owner's own repositories.
		if (!actor.permissions.has("repos.write")) return "reader";
		const [row] = await this.db
			.select({ role: repoContributors.role })
			.from(repoContributors)
			.where(
				and(
					eq(repoContributors.repo, repo),
					eq(repoContributors.userId, actor.userId),
				),
			);
		return row?.role ?? "writer";
	}

	// --- Repositories, settings, contributors ---

	async listRepos(actor: GitActor) {
		const allRepos = await this.db
			.select()
			.from(repos)
			.orderBy(asc(repos.name));
		if (allRepos.length === 0) return { repos: [] };

		const names = allRepos.map((r) => r.name);
		const openCounts = new Map<string, number>();
		const memberRoles = new Map<string, MemberRole>();

		for (const part of chunk(names, CHUNK_SIZE)) {
			const prs = await this.db
				.select({ repo: pullRequests.repo })
				.from(pullRequests)
				.where(
					and(
						inArray(pullRequests.repo, part),
						eq(pullRequests.status, "open"),
					),
				);
			for (const pr of prs) {
				openCounts.set(pr.repo, (openCounts.get(pr.repo) ?? 0) + 1);
			}
			const members = await this.db
				.select({
					repo: repoContributors.repo,
					role: repoContributors.role,
				})
				.from(repoContributors)
				.where(
					and(
						inArray(repoContributors.repo, part),
						eq(repoContributors.userId, actor.userId),
					),
				);
			for (const m of members) memberRoles.set(m.repo, m.role);
		}

		const isAdmin = actor.permissions.has("repos.admin");
		const canWrite = actor.permissions.has("repos.write");

		const results = await Promise.all(
			allRepos.map(async (row) => {
				const mainCommit = await branchTip(
					this.artifacts,
					row.name,
					row.defaultBranch,
				).catch(() => null);
				const access: "maintainer" | "writer" | "reader" = isAdmin
					? "maintainer"
					: canWrite
						? (memberRoles.get(row.name) ?? "writer")
						: "reader";
				return {
					name: row.name,
					description: row.description,
					defaultBranch: row.defaultBranch,
					remote: row.remote,
					access,
					mainCommit,
					openPrs: openCounts.get(row.name) ?? 0,
					requiredChecks: parseJsonArray(row.requiredChecks),
					requiredApprovals: row.requiredApprovals,
					createdBy: row.createdBy,
					createdAt: row.createdAt,
					updatedAt: row.updatedAt,
				};
			}),
		);
		return { repos: results };
	}

	async getRepo(actor: GitActor, name: string) {
		const row = await this.requireRepo(name);
		const [access, mainCommit, openPrRows] = await Promise.all([
			this.resolveAccess(name, actor),
			branchTip(this.artifacts, row.name, row.defaultBranch).catch(
				() => null,
			),
			this.db
				.select({ number: pullRequests.number })
				.from(pullRequests)
				.where(
					and(
						eq(pullRequests.repo, name),
						eq(pullRequests.status, "open"),
					),
				),
		]);
		return {
			name: row.name,
			description: row.description,
			defaultBranch: row.defaultBranch,
			remote: row.remote,
			access,
			mainCommit,
			openPrs: openPrRows.length,
			requiredChecks: parseJsonArray(row.requiredChecks),
			requiredApprovals: row.requiredApprovals,
			createdBy: row.createdBy,
			createdAt: row.createdAt,
			updatedAt: row.updatedAt,
		};
	}

	async createRepo(
		actor: GitActor,
		input: { name: string; description?: string; defaultBranch?: string },
		requiredApprovals = 1,
	) {
		const name = input.name.trim();
		if (!NEW_REPO_NAME_RE.test(name) || FORK_SUFFIX_RE.test(name)) {
			throw invalid(
				"Repository names must be 2-40 lowercase letters, digits or hyphens, start with a letter, not end with a hyphen, and not end with -pr-<n>.",
			);
		}
		const [existing] = await this.db
			.select({ name: repos.name })
			.from(repos)
			.where(eq(repos.name, name));
		if (existing) {
			throw conflict(`There's already a repository "${name}".`);
		}
		const defaultBranch = input.defaultBranch?.trim() || "main";
		const description = input.description?.trim() ?? "";

		let created: { remote: string; defaultBranch?: string };
		try {
			created = await this.artifacts.create(name, {
				description,
				setDefaultBranch: defaultBranch,
			});
		} catch (error) {
			if (artifactsErrorCode(error) === "ALREADY_EXISTS") {
				throw conflict(
					`Repository "${name}" already exists in Artifacts.`,
				);
			}
			throw new Problem(
				409,
				`Could not create repository "${name}" in Artifacts; try again.`,
			);
		}

		const now = this.isoNow();
		const remote = created.remote ?? "";
		const branch = created.defaultBranch || defaultBranch;

		await this.db.batch([
			this.db.insert(repos).values({
				name,
				description,
				defaultBranch: branch,
				remote,
				createdBy: actor.userId,
				createdAt: now,
				updatedAt: now,
				requiredChecks: "[]",
				requiredApprovals,
				lastPrNumber: 0,
			}),
			this.db
				.insert(repoContributors)
				.values({
					repo: name,
					userId: actor.userId,
					role: "maintainer",
					addedBy: actor.userId,
					createdAt: now,
				})
				.onConflictDoNothing(),
		]);

		return {
			name,
			description,
			defaultBranch: branch,
			remote,
			access: "maintainer" as const,
			mainCommit: null,
			openPrs: 0,
			requiredChecks: [] as string[],
			requiredApprovals,
			createdBy: actor.userId,
			createdAt: now,
			updatedAt: now,
		};
	}

	async getRepoSettings(name: string) {
		const row = await this.requireRepo(name);
		return {
			repo: row.name,
			requiredChecks: parseJsonArray(row.requiredChecks),
			requiredApprovals: row.requiredApprovals,
			updatedBy: row.settingsUpdatedBy,
			updatedAt: row.settingsUpdatedAt,
		};
	}

	async updateRepoSettings(
		actor: GitActor,
		name: string,
		patch: { requiredChecks?: string[]; requiredApprovals?: number },
	) {
		const row = await this.requireRepo(name);
		let requiredChecks = parseJsonArray(row.requiredChecks);
		if (patch.requiredChecks !== undefined) {
			const deduped = [
				...new Set(patch.requiredChecks.map((c) => c.trim())),
			];
			if (deduped.length > MAX_REQUIRED_CHECKS) {
				throw invalid(
					`At most ${MAX_REQUIRED_CHECKS} required checks are allowed.`,
				);
			}
			for (const check of deduped) {
				if (!CHECK_CONTEXT_RE.test(check)) {
					throw invalid(
						`Invalid check context "${check}". Use lowercase letters, digits, dots, underscores, slashes or hyphens.`,
					);
				}
			}
			requiredChecks = deduped;
		}
		let requiredApprovals = row.requiredApprovals;
		if (patch.requiredApprovals !== undefined) {
			if (
				!Number.isInteger(patch.requiredApprovals) ||
				patch.requiredApprovals < 0 ||
				patch.requiredApprovals > MAX_REQUIRED_APPROVALS
			) {
				throw invalid(
					`requiredApprovals must be an integer between 0 and ${MAX_REQUIRED_APPROVALS}.`,
				);
			}
			requiredApprovals = patch.requiredApprovals;
		}
		const now = this.isoNow();
		await this.db
			.update(repos)
			.set({
				requiredChecks: JSON.stringify(requiredChecks),
				requiredApprovals,
				settingsUpdatedBy: actor.userId,
				settingsUpdatedAt: now,
				updatedAt: now,
			})
			.where(eq(repos.name, name));
		return {
			repo: name,
			requiredChecks,
			requiredApprovals,
			updatedBy: actor.userId,
			updatedAt: now,
		};
	}

	async listContributors(name: string) {
		await this.requireRepo(name);
		const rows = await this.db
			.select()
			.from(repoContributors)
			.where(eq(repoContributors.repo, name))
			.orderBy(asc(repoContributors.createdAt));
		return { contributors: rows };
	}

	async addContributor(
		actor: GitActor,
		name: string,
		input: { userId: string; role?: MemberRole },
	) {
		await this.requireRepo(name);
		const now = this.isoNow();
		const [existing] = await this.db
			.select()
			.from(repoContributors)
			.where(
				and(
					eq(repoContributors.repo, name),
					eq(repoContributors.userId, input.userId),
				),
			);
		if (existing) {
			const nextRole = input.role ?? existing.role;
			if (nextRole !== existing.role) {
				await this.db
					.update(repoContributors)
					.set({ role: nextRole })
					.where(
						and(
							eq(repoContributors.repo, name),
							eq(repoContributors.userId, input.userId),
						),
					);
			}
			return { ...existing, role: nextRole };
		}
		const entry = {
			repo: name,
			userId: input.userId,
			role: input.role ?? ("writer" as const),
			addedBy: actor.userId,
			createdAt: now,
		};
		await this.db.insert(repoContributors).values(entry);
		return entry;
	}

	async removeContributor(name: string, userId: string) {
		await this.requireRepo(name);
		const [existing] = await this.db
			.select({ userId: repoContributors.userId })
			.from(repoContributors)
			.where(
				and(
					eq(repoContributors.repo, name),
					eq(repoContributors.userId, userId),
				),
			);
		if (!existing) return { removed: false };
		await this.db
			.delete(repoContributors)
			.where(
				and(
					eq(repoContributors.repo, name),
					eq(repoContributors.userId, userId),
				),
			);
		return { removed: true };
	}

	// --- Code browsing, commit index, blame ---

	private async resolveRefHash(
		repoName: string,
		defaultBranch: string,
		ref?: string,
	): Promise<string | null> {
		if (!ref || ref === "HEAD") return null;
		if (COMMIT_SHA_RE.test(ref)) return ref;
		return withRepo(this.artifacts, repoName, async (r) => {
			const [commit] = await r.log({ ref, limit: 1 });
			return commit?.hash ?? null;
		});
	}

	async getTree(repoName: string, ref?: string, path = "") {
		const row = await this.requireRepo(repoName);
		if (!isSafeDirectoryPath(path)) {
			throw invalid(`Invalid directory path "${path}".`);
		}
		const target = ref
			? await this.resolveRefHash(repoName, row.defaultBranch, ref)
			: null;
		if (ref && !target) {
			throw notFound(`Ref "${ref}" was not found in "${repoName}".`);
		}
		const tree = await withRepo(this.artifacts, repoName, (r) =>
			readFolder(r, target, path, row.defaultBranch),
		);
		if (!tree) {
			throw notFound(
				`Directory "${path || "/"}" was not found in "${repoName}".`,
			);
		}
		return tree;
	}

	async getFile(repoName: string, path: string, ref?: string) {
		const row = await this.requireRepo(repoName);
		if (!isSafeRepoPath(path)) {
			throw invalid(`Invalid file path "${path}".`);
		}
		const target = ref
			? await this.resolveRefHash(repoName, row.defaultBranch, ref)
			: null;
		if (ref && !target) {
			throw notFound(`Ref "${ref}" was not found in "${repoName}".`);
		}
		const file = await withRepo(this.artifacts, repoName, (r) =>
			readFile(r, target, path, row.defaultBranch),
		);
		if (!file) {
			throw notFound(`File "${path}" was not found in "${repoName}".`);
		}
		return file;
	}

	async getRefs(repoName: string) {
		await this.requireRepo(repoName);
		const refs = await readRepoRefs(
			this.artifacts,
			repoName,
			this.listRefs,
		);
		return {
			defaultBranch: refs.defaultBranch,
			branches: refs.branches,
			tags: refs.tags,
		};
	}

	async listCommits(
		repoName: string,
		ref?: string,
		limit = DEFAULT_COMMIT_LIMIT,
	) {
		const row = await this.requireRepo(repoName);
		const clamped = Math.min(Math.max(1, limit), MAX_COMMIT_LIMIT);
		const log = await withRepo(this.artifacts, repoName, (r) =>
			readHistory(r, ref ?? null, clamped, row.defaultBranch),
		);
		if (!log) {
			throw notFound(`Ref "${ref}" was not found in "${repoName}".`);
		}
		const stats =
			log.items.length > 0
				? await this.index.stats(
						repoName,
						log.items.map((c) => c.hash),
					)
				: {};
		return { items: log.items, next: log.next, stats };
	}

	async getCommit(repoName: string, sha: string) {
		await this.requireRepo(repoName);
		if (!COMMIT_SHA_RE.test(sha)) {
			throw invalid(`Invalid commit SHA "${sha}".`);
		}
		const detail = await withRepo(this.artifacts, repoName, (r) =>
			readCommit(r, sha),
		);
		if (!detail) {
			throw notFound(`Commit ${sha} was not found in "${repoName}".`);
		}
		return detail;
	}

	async listChanges(
		repoName: string,
		opts: {
			ref?: string | undefined;
			path?: string | undefined;
			kind?: "file" | "folder" | undefined;
			authors?: string[] | undefined;
			excludeAuthors?: string[] | undefined;
			since?: number | undefined;
			until?: number | undefined;
			minFiles?: number | undefined;
			maxFiles?: number | undefined;
			cursor?: string | undefined;
			limit?: number | undefined;
		},
	) {
		const row = await this.requireRepo(repoName);
		const path = opts.path ?? "";
		if (opts.kind === "file") {
			if (!isSafeRepoPath(path))
				throw invalid(`Invalid file path "${path}".`);
		} else if (!isSafeDirectoryPath(path)) {
			throw invalid(`Invalid directory path "${path}".`);
		}
		const limit = Math.min(
			Math.max(1, opts.limit ?? DEFAULT_CHANGES_LIMIT),
			MAX_CHANGES_LIMIT,
		);
		const filters: ChangeFilters = {
			...(opts.authors?.length && { authors: opts.authors }),
			...(opts.excludeAuthors?.length && {
				excludeAuthors: opts.excludeAuthors,
			}),
			...(opts.since !== undefined && { since: opts.since }),
			...(opts.until !== undefined && { until: opts.until }),
			...(opts.minFiles !== undefined && { minFiles: opts.minFiles }),
			...(opts.maxFiles !== undefined && { maxFiles: opts.maxFiles }),
		};
		const hasFilters = Object.keys(filters).length > 0;
		const result =
			opts.kind === "file" && !hasFilters
				? await this.index.pathHistory(
						repoName,
						opts.ref ?? null,
						path,
						"file",
						opts.cursor ?? null,
						limit,
						row.defaultBranch,
					)
				: await this.index.filtered(
						repoName,
						opts.ref ?? null,
						path ? [path] : [],
						filters,
						opts.cursor ?? null,
						limit,
						row.defaultBranch,
					);
		if ("kind" in result) {
			if (result.kind === "indexing") {
				return { state: "indexing" as const, items: [], next: null };
			}
			throw notFound(
				`History for "${path || "/"}" was not found in "${repoName}".`,
			);
		}
		return result;
	}

	async listAuthors(repoName: string) {
		await this.requireRepo(repoName);
		return { authors: await this.index.authors(repoName) };
	}

	async getLastChanges(repoName: string, ref?: string, path = "") {
		const row = await this.requireRepo(repoName);
		if (!isSafeDirectoryPath(path)) {
			throw invalid(`Invalid directory path "${path}".`);
		}
		const result = await this.index.lastChanges(
			repoName,
			ref ?? null,
			path,
			row.defaultBranch,
		);
		if ("kind" in result) {
			if (result.kind === "indexing") {
				return { state: "indexing" as const, changes: [] };
			}
			throw notFound(
				`Directory "${path || "/"}" was not found in "${repoName}".`,
			);
		}
		return result;
	}

	async getBlame(repoName: string, path: string, ref?: string) {
		const row = await this.requireRepo(repoName);
		if (!isSafeRepoPath(path)) {
			throw invalid(`Invalid file path "${path}".`);
		}
		const result = await this.index.blame(
			repoName,
			ref ?? null,
			path,
			row.defaultBranch,
		);
		if ("kind" in result) {
			if (result.kind === "indexing") {
				return { state: "indexing" as const, ranges: [], commits: [] };
			}
			throw notFound(`File "${path}" was not found in "${repoName}".`);
		}
		return result;
	}

	async indexCommits(repoName: string, limit?: number) {
		const row = await this.requireRepo(repoName);
		return this.index.update(repoName, row.defaultBranch, limit);
	}

	// --- Pull Requests ---

	private async resolvePrRefHead(
		repoName: string,
		number: number,
	): Promise<string | null> {
		const ref = prRef(number);
		return withRepo(this.artifacts, repoName, async (r) => {
			const [commit] = await r.log({ ref, limit: 1 });
			if (commit) return commit.hash;
			if (r.listRefs) {
				const listed = await r.listRefs({ prefix: ref, limit: 10 });
				const exact = listed.refs.find((item) => item.name === ref);
				if (exact) return exact.hash;
			}
			if (this.listRefs) {
				const info = await r.info();
				if (info.remote) {
					const tok = await r.createToken("read", 60);
					try {
						const advertised = await this.listRefs(
							info.remote,
							tokenSecret(tok),
						);
						return advertised.get(ref) ?? null;
					} finally {
						await r.revokeToken(tok.id).catch(() => {});
					}
				}
			}
			return null;
		}).catch(() => null);
	}

	private async refreshPrHead(
		pr: typeof pullRequests.$inferSelect,
	): Promise<typeof pullRequests.$inferSelect> {
		if (pr.status !== "open") return pr;
		const head = await this.resolvePrRefHead(pr.repo, pr.number);
		if (!head || head === pr.head) return pr;
		const now = this.isoNow();
		await this.db.batch([
			this.db
				.update(pullRequests)
				.set({ head, updatedAt: now })
				.where(
					and(
						eq(pullRequests.repo, pr.repo),
						eq(pullRequests.number, pr.number),
					),
				),
			this.db.insert(prEvents).values({
				id: newId(),
				repo: pr.repo,
				number: pr.number,
				kind: "pushed",
				actorId: null,
				via: null,
				head,
				detail: "",
				createdAt: now,
			}),
			appendEvent(this.db, {
				id: `git:pr.pushed:${pr.repo}#${pr.number}:${head}`,
				source: "git",
				kind: "pr.pushed",
				subject: `git:${pr.repo}#${pr.number}`,
				payload: { sha: head },
				at: now,
			}),
		]);
		return { ...pr, head, updatedAt: now };
	}

	async listPullRequests(
		repoName: string,
		opts: { status?: PrStatus; draft?: boolean; authorId?: string } = {},
	) {
		await this.requireRepo(repoName);
		const conditions = [eq(pullRequests.repo, repoName)];
		if (opts.status !== undefined) {
			conditions.push(eq(pullRequests.status, opts.status));
		}
		if (opts.draft !== undefined) {
			conditions.push(eq(pullRequests.draft, opts.draft));
		}
		if (opts.authorId !== undefined) {
			conditions.push(eq(pullRequests.authorId, opts.authorId));
		}
		const rows = await this.db
			.select()
			.from(pullRequests)
			.where(and(...conditions))
			.orderBy(desc(pullRequests.number));
		return { pulls: rows.map(prView) };
	}

	async getPullRequest(repoName: string, number: number) {
		await this.requireRepo(repoName);
		const pr = await this.refreshPrHead(
			await this.requirePr(repoName, number),
		);
		return prView(pr);
	}

	async createPullRequest(
		actor: GitActor,
		repoName: string,
		input: {
			title: string;
			body?: string;
			draft?: boolean;
			baseBranch?: string;
		},
	) {
		const repoRow = await this.requireRepo(repoName);
		const baseBranch = input.baseBranch?.trim() || repoRow.defaultBranch;
		const baseCommit = await branchTip(
			this.artifacts,
			repoName,
			baseBranch,
		);
		if (!baseCommit) {
			throw invalid(
				`Push at least one commit to "${baseBranch}" before opening a pull request.`,
			);
		}
		const title = input.title.trim();
		const body = input.body ?? "";
		const draft = input.draft ?? false;
		const now = this.isoNow();

		const [counter] = await this.db
			.update(repos)
			.set({
				lastPrNumber: sql`${repos.lastPrNumber} + 1`,
				updatedAt: now,
			})
			.where(eq(repos.name, repoName))
			.returning({ number: repos.lastPrNumber });
		if (!counter) throw notFound(`There's no repository "${repoName}".`);
		const number = counter.number;

		const row: typeof pullRequests.$inferInsert = {
			repo: repoName,
			number,
			title,
			body,
			authorId: actor.userId,
			baseBranch,
			baseCommit,
			head: null,
			mergeBase: baseCommit,
			status: "open",
			draft,
			mergeCommit: null,
			createdAt: now,
			updatedAt: now,
			closedAt: null,
			mergedAt: null,
		};

		await this.db.batch([
			this.db.insert(pullRequests).values(row),
			this.db
				.insert(prPushers)
				.values({
					repo: repoName,
					number,
					credentialId: actor.credentialId,
					userId: actor.userId,
					via: actor.via,
					firstAt: now,
					lastAt: now,
				})
				.onConflictDoNothing(),
			this.db.insert(prEvents).values({
				id: newId(),
				repo: repoName,
				number,
				kind: "opened",
				actorId: actor.userId,
				via: actor.via,
				head: null,
				detail: draft ? "Opened as draft" : "Opened",
				createdAt: now,
			}),
			appendEvent(this.db, {
				id: `git:pr.opened:${repoName}#${number}`,
				source: "git",
				kind: "pr.opened",
				subject: `git:${repoName}#${number}`,
				payload: {
					title,
					body,
					url: `/repos/${repoName}/pulls/${number}`,
					head: "",
					base: baseCommit,
					author: actor.userId,
					draft,
				},
				at: now,
			}),
		]);

		return prView(row as typeof pullRequests.$inferSelect);
	}

	async updatePullRequest(
		actor: GitActor,
		repoName: string,
		number: number,
		patch: { title?: string; body?: string; draft?: boolean },
	) {
		await this.requireRepo(repoName);
		const pr = await this.requirePr(repoName, number);
		if (pr.status !== "open") {
			throw conflict(`Pull request #${number} is ${pr.status}.`);
		}
		const access = await this.resolveAccess(repoName, actor);
		if (pr.authorId !== actor.userId && access !== "maintainer") {
			throw new Problem(
				403,
				"Only the pull request author or a repository maintainer can update it.",
			);
		}
		const title = patch.title !== undefined ? patch.title.trim() : pr.title;
		const body = patch.body !== undefined ? patch.body : pr.body;
		const draft = patch.draft !== undefined ? patch.draft : pr.draft;
		const now = this.isoNow();

		const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			this.db
				.update(pullRequests)
				.set({ title, body, draft, updatedAt: now })
				.where(
					and(
						eq(pullRequests.repo, repoName),
						eq(pullRequests.number, number),
					),
				),
		];

		if (pr.draft && !draft) {
			const eventId = newId();
			statements.push(
				this.db.insert(prEvents).values({
					id: eventId,
					repo: repoName,
					number,
					kind: "ready",
					actorId: actor.userId,
					via: actor.via,
					head: pr.head,
					detail: "Marked ready for review",
					createdAt: now,
				}),
				appendEvent(this.db, {
					id: `git:pr.ready:${repoName}#${number}:${eventId}`,
					source: "git",
					kind: "pr.ready",
					subject: `git:${repoName}#${number}`,
					payload: {
						title,
						body,
						url: `/repos/${repoName}/pulls/${number}`,
						head: pr.head ?? "",
						base: pr.baseCommit,
						author: pr.authorId,
					},
					at: now,
				}),
			);
		} else if (!pr.draft && draft) {
			const eventId = newId();
			statements.push(
				this.db.insert(prEvents).values({
					id: eventId,
					repo: repoName,
					number,
					kind: "drafted",
					actorId: actor.userId,
					via: actor.via,
					head: pr.head,
					detail: "Converted to draft",
					createdAt: now,
				}),
				appendEvent(this.db, {
					id: `git:pr.drafted:${repoName}#${number}:${eventId}`,
					source: "git",
					kind: "pr.drafted",
					subject: `git:${repoName}#${number}`,
					payload: {
						title,
						body,
						url: `/repos/${repoName}/pulls/${number}`,
						head: pr.head ?? "",
						base: pr.baseCommit,
						author: pr.authorId,
					},
					at: now,
				}),
			);
		} else if (title !== pr.title || body !== pr.body) {
			statements.push(
				appendEvent(this.db, {
					id: `git:pr.edited:${repoName}#${number}:${newId()}`,
					source: "git",
					kind: "pr.edited",
					subject: `git:${repoName}#${number}`,
					payload: {
						title,
						body,
						url: `/repos/${repoName}/pulls/${number}`,
						head: pr.head ?? "",
						base: pr.baseCommit,
						author: pr.authorId,
						draft,
					},
					at: now,
				}),
			);
		}

		await this.db.batch(statements);
		return prView({ ...pr, title, body, draft, updatedAt: now });
	}

	async closePullRequest(actor: GitActor, repoName: string, number: number) {
		await this.requireRepo(repoName);
		const pr = await this.requirePr(repoName, number);
		if (pr.status !== "open") {
			throw conflict(`Pull request #${number} is already ${pr.status}.`);
		}
		const access = await this.resolveAccess(repoName, actor);
		if (pr.authorId !== actor.userId && access !== "maintainer") {
			throw new Problem(
				403,
				"Only the pull request author or a repository maintainer can close it.",
			);
		}
		const now = this.isoNow();
		await this.db.batch([
			this.db
				.update(pullRequests)
				.set({ status: "closed", closedAt: now, updatedAt: now })
				.where(
					and(
						eq(pullRequests.repo, repoName),
						eq(pullRequests.number, number),
					),
				),
			this.db
				.update(prPushTokens)
				.set({ revokedAt: now })
				.where(
					and(
						eq(prPushTokens.repo, repoName),
						eq(prPushTokens.number, number),
						isNull(prPushTokens.revokedAt),
					),
				),
			this.db.insert(prEvents).values({
				id: newId(),
				repo: repoName,
				number,
				kind: "closed",
				actorId: actor.userId,
				via: actor.via,
				head: pr.head,
				detail: "Closed",
				createdAt: now,
			}),
			appendEvent(this.db, {
				id: `git:pr.closed:${repoName}#${number}`,
				source: "git",
				kind: "pr.closed",
				subject: `git:${repoName}#${number}`,
				payload: {
					title: pr.title,
					body: pr.body,
					url: `/repos/${repoName}/pulls/${number}`,
					head: pr.head ?? "",
					base: pr.baseCommit,
					author: pr.authorId,
				},
				at: now,
			}),
		]);
		return prView({
			...pr,
			status: "closed",
			closedAt: now,
			updatedAt: now,
		});
	}

	// --- Comments & Events ---

	async listPrComments(repoName: string, number: number) {
		await this.requirePr(repoName, number);
		const comments = await this.db
			.select()
			.from(prComments)
			.where(
				and(
					eq(prComments.repo, repoName),
					eq(prComments.number, number),
				),
			)
			.orderBy(asc(prComments.createdAt));
		return { comments };
	}

	async addPrComment(
		actor: GitActor,
		repoName: string,
		number: number,
		body: string,
	) {
		await this.requirePr(repoName, number);
		const entry = {
			id: newId(),
			repo: repoName,
			number,
			authorId: actor.userId,
			body,
			via: actor.via,
			createdAt: this.isoNow(),
		};
		await this.db.insert(prComments).values(entry);
		return entry;
	}

	async listPrEvents(repoName: string, number: number) {
		await this.requirePr(repoName, number);
		const rows = await this.db
			.select()
			.from(prEvents)
			.where(
				and(eq(prEvents.repo, repoName), eq(prEvents.number, number)),
			)
			.orderBy(asc(prEvents.createdAt));
		return {
			events: rows.map((row) => ({
				id: row.id,
				kind: row.kind,
				actorId: row.actorId,
				via: row.via,
				head: row.head,
				detail: row.detail,
				createdAt: row.createdAt,
			})),
		};
	}

	// --- PR Diff & File ---

	async getPrChanges(repoName: string, number: number) {
		const repoRow = await this.requireRepo(repoName);
		const pr = await this.refreshPrHead(
			await this.requirePr(repoName, number),
		);
		if (!pr.head) {
			return {
				head: null,
				base: pr.baseCommit,
				commits: [],
				files: [],
				truncated: false,
			};
		}
		return withRepo(this.artifacts, repoName, async (r) => {
			const [headLog, mainLog] = await Promise.all([
				r.log({ ref: pr.head!, limit: 200 }),
				r.log({
					ref: pr.baseBranch || repoRow.defaultBranch,
					limit: 200,
				}),
			]);
			const range = prRange(
				headLog,
				new Set(mainLog.map((c) => c.hash)),
				pr.baseCommit,
			);
			const baseCommit = await r.readCommit(range.base);
			const headCommit = headLog[0] ?? (await r.readCommit(pr.head!));
			const diff = await diffTrees(
				r,
				baseCommit?.treeHash ?? null,
				headCommit?.treeHash ?? null,
			);
			return {
				head: pr.head,
				base: range.base,
				commits: headLog.slice(0, range.own).map(commitView),
				files: diff.files,
				truncated: diff.truncated || !range.found,
			};
		});
	}

	async getPrFile(repoName: string, number: number, path: string) {
		if (!isSafeRepoPath(path)) {
			throw invalid(`Invalid file path "${path}".`);
		}
		const repoRow = await this.requireRepo(repoName);
		const pr = await this.refreshPrHead(
			await this.requirePr(repoName, number),
		);
		return withRepo(this.artifacts, repoName, async (r) => {
			let baseHash = pr.baseCommit;
			if (pr.head) {
				const [headLog, mainLog] = await Promise.all([
					r.log({ ref: pr.head, limit: 200 }),
					r.log({
						ref: pr.baseBranch || repoRow.defaultBranch,
						limit: 200,
					}),
				]);
				baseHash = prRange(
					headLog,
					new Set(mainLog.map((c) => c.hash)),
					pr.baseCommit,
				).base;
			}
			const [baseCommit, headCommit] = await Promise.all([
				r.readCommit(baseHash),
				pr.head ? r.readCommit(pr.head) : null,
			]);
			const [oldOid, newOid] = await Promise.all([
				baseCommit ? blobAt(r, baseCommit.treeHash, path) : null,
				headCommit ? blobAt(r, headCommit.treeHash, path) : null,
			]);
			const [oldBlob, newBlob] = await Promise.all([
				blobText(r, oldOid),
				blobText(r, newOid),
			]);
			return {
				path,
				oldText: oldBlob.text,
				newText: newBlob.text,
				binary: oldBlob.binary || newBlob.binary,
				tooLarge: oldBlob.tooLarge || newBlob.tooLarge,
			};
		});
	}

	// --- Reviews & Readiness ---

	async listPrReviews(repoName: string, number: number) {
		const pr = await this.refreshPrHead(
			await this.requirePr(repoName, number),
		);
		const rows = await this.db
			.select()
			.from(prReviews)
			.where(
				and(eq(prReviews.repo, repoName), eq(prReviews.number, number)),
			)
			.orderBy(asc(prReviews.createdAt));
		return {
			reviews: rows.map((row) => ({
				id: row.id,
				verdict: row.verdict,
				head: row.head,
				body: row.body,
				authorId: row.authorId,
				via: row.via,
				current: pr.head !== null && row.head === pr.head,
				createdAt: row.createdAt,
			})),
		};
	}

	async submitPrReview(
		actor: GitActor,
		repoName: string,
		number: number,
		input: { verdict: ReviewVerdict; head: string; body?: string },
	) {
		await this.requireRepo(repoName);
		const access = await this.resolveAccess(repoName, actor);
		if (access !== "maintainer") {
			throw new Problem(
				403,
				`Only maintainers of "${repoName}" can submit reviews.`,
			);
		}
		if (!COMMIT_SHA_RE.test(input.head)) {
			throw invalid(`Invalid head commit SHA "${input.head}".`);
		}
		const pr = await this.refreshPrHead(
			await this.requirePr(repoName, number),
		);
		if (pr.status !== "open") {
			throw conflict(`Pull request #${number} is ${pr.status}.`);
		}
		if (!pr.head) {
			throw conflict(
				`Pull request #${number} has no pushed commits yet; push commits before reviewing.`,
			);
		}
		if (input.head !== pr.head) {
			throw conflict(
				`Pull request #${number} is now at ${pr.head}; review the current head.`,
			);
		}
		if (input.verdict === "approve") {
			const [pusher] = await this.db
				.select({ credentialId: prPushers.credentialId })
				.from(prPushers)
				.where(
					and(
						eq(prPushers.repo, repoName),
						eq(prPushers.number, number),
						eq(prPushers.credentialId, actor.credentialId),
					),
				);
			const [tokenHolder] = pusher
				? [pusher]
				: await this.db
						.select({ credentialId: prPushTokens.credentialId })
						.from(prPushTokens)
						.where(
							and(
								eq(prPushTokens.repo, repoName),
								eq(prPushTokens.number, number),
								eq(
									prPushTokens.credentialId,
									actor.credentialId,
								),
							),
						);
			if (pusher || tokenHolder) {
				throw new Problem(
					403,
					`This session opened or pushed to pull request #${number}, so it can't approve it. Review from another session or ask another maintainer.`,
				);
			}
		}

		const id = newId();
		const now = this.isoNow();
		const body = input.body ?? "";

		await this.db.batch([
			this.db.insert(prReviews).values({
				id,
				repo: repoName,
				number,
				verdict: input.verdict,
				head: pr.head,
				body,
				authorId: actor.userId,
				credentialId: actor.credentialId,
				via: actor.via,
				createdAt: now,
			}),
			this.db.insert(prEvents).values({
				id: newId(),
				repo: repoName,
				number,
				kind: "review",
				actorId: actor.userId,
				via: actor.via,
				head: pr.head,
				detail:
					input.verdict === "approve"
						? "Approved"
						: "Requested changes",
				createdAt: now,
			}),
		]);

		return {
			id,
			verdict: input.verdict,
			head: pr.head,
			body,
			authorId: actor.userId,
			via: actor.via,
			current: true,
			createdAt: now,
		};
	}

	private async computeReadiness(
		repoRow: typeof repos.$inferSelect,
		pr: typeof pullRequests.$inferSelect,
	) {
		const requiredChecks = parseJsonArray(repoRow.requiredChecks);
		const requiredApprovals = repoRow.requiredApprovals;

		const [reviews, pushers, tokenPushers, checkRows, mainHead] =
			await Promise.all([
				pr.head
					? this.db
							.select()
							.from(prReviews)
							.where(
								and(
									eq(prReviews.repo, pr.repo),
									eq(prReviews.number, pr.number),
									eq(prReviews.head, pr.head),
								),
							)
							.orderBy(asc(prReviews.createdAt))
					: Promise.resolve([]),
				this.db
					.select({ credentialId: prPushers.credentialId })
					.from(prPushers)
					.where(
						and(
							eq(prPushers.repo, pr.repo),
							eq(prPushers.number, pr.number),
						),
					),
				this.db
					.select({ credentialId: prPushTokens.credentialId })
					.from(prPushTokens)
					.where(
						and(
							eq(prPushTokens.repo, pr.repo),
							eq(prPushTokens.number, pr.number),
						),
					),
				pr.head
					? this.db
							.select()
							.from(prChecks)
							.where(
								and(
									eq(prChecks.repo, pr.repo),
									eq(prChecks.commit, pr.head),
								),
							)
					: Promise.resolve([]),
				branchTip(
					this.artifacts,
					repoRow.name,
					pr.baseBranch || repoRow.defaultBranch,
				).catch(() => null),
			]);

		const pusherSet = new Set([
			...pushers.map((p) => p.credentialId),
			...tokenPushers.map((p) => p.credentialId),
		]);

		// Keep each credential's latest review on the current head.
		const latestByCredential = new Map<string, ReviewVerdict>();
		for (const review of reviews) {
			latestByCredential.set(review.credentialId, review.verdict);
		}
		let approvals = 0;
		let changesRequested = 0;
		for (const [credentialId, verdict] of latestByCredential) {
			if (verdict === "request-changes") {
				changesRequested++;
			} else if (verdict === "approve" && !pusherSet.has(credentialId)) {
				approvals++;
			}
		}

		const checkByContext = new Map(checkRows.map((c) => [c.context, c]));
		const checks: {
			context: string;
			required: boolean;
			state: CheckState | null;
			url: string | null;
		}[] = [];
		for (const context of requiredChecks) {
			const row = checkByContext.get(context);
			checks.push({
				context,
				required: true,
				state: row?.state ?? null,
				url: row?.url ?? null,
			});
		}
		for (const row of checkRows) {
			if (requiredChecks.includes(row.context)) continue;
			checks.push({
				context: row.context,
				required: false,
				state: row.state,
				url: row.url ?? null,
			});
		}

		const reasons: {
			reason:
				| "draft"
				| "empty"
				| "checks-pending"
				| "checks-failing"
				| "needs-approval"
				| "changes-requested";
			detail: string;
		}[] = [];

		if (pr.draft) {
			reasons.push({
				reason: "draft",
				detail: "Pull request is still a draft.",
			});
		}
		if (!pr.head) {
			reasons.push({
				reason: "empty",
				detail: "No commits have been pushed to this pull request yet.",
			});
		}

		const requiredCheckStates = checks.filter((c) => c.required);
		const failing = requiredCheckStates.filter(
			(c) => c.state === "failing",
		);
		const pending = requiredCheckStates.filter(
			(c) => c.state === null || c.state === "pending",
		);
		if (failing.length > 0) {
			reasons.push({
				reason: "checks-failing",
				detail: `Required checks failing: ${failing.map((c) => c.context).join(", ")}.`,
			});
		} else if (pending.length > 0) {
			reasons.push({
				reason: "checks-pending",
				detail: `Waiting for required checks: ${pending.map((c) => c.context).join(", ")}.`,
			});
		}

		if (changesRequested > 0) {
			reasons.push({
				reason: "changes-requested",
				detail: "Changes were requested on the current head.",
			});
		}
		if (approvals < requiredApprovals) {
			const need = requiredApprovals - approvals;
			reasons.push({
				reason: "needs-approval",
				detail: `Needs ${need} more approval${need === 1 ? "" : "s"} on the current head.`,
			});
		}

		const behindMain = mainHead !== null && mainHead !== pr.baseCommit;

		return {
			state:
				reasons.length === 0
					? ("ready" as const)
					: ("blocked" as const),
			head: pr.head,
			reasons,
			approvals,
			requiredApprovals,
			changesRequested,
			checks,
			behindMain,
		};
	}

	async getPrReadiness(repoName: string, number: number) {
		const repoRow = await this.requireRepo(repoName);
		const pr = await this.refreshPrHead(
			await this.requirePr(repoName, number),
		);
		if (pr.status !== "open") {
			throw conflict(`Pull request #${number} is ${pr.status}.`);
		}
		return this.computeReadiness(repoRow, pr);
	}

	async getPrInbox(actor: GitActor, repoFilter?: string) {
		const conditions = [eq(pullRequests.status, "open")];
		if (repoFilter) {
			await this.requireRepo(repoFilter);
			conditions.push(eq(pullRequests.repo, repoFilter));
		}
		const openPrs = await this.db
			.select()
			.from(pullRequests)
			.where(and(...conditions))
			.orderBy(desc(pullRequests.updatedAt));

		const authored = openPrs
			.filter((pr) => pr.authorId === actor.userId)
			.map(prView);
		const candidates = openPrs.filter(
			(pr) => pr.authorId !== actor.userId && !pr.draft,
		);

		const reviewNeeded: ReturnType<typeof prView>[] = [];
		for (const pr of candidates) {
			if (pr.head) {
				const callerReviews = await this.db
					.select({ verdict: prReviews.verdict })
					.from(prReviews)
					.where(
						and(
							eq(prReviews.repo, pr.repo),
							eq(prReviews.number, pr.number),
							eq(prReviews.head, pr.head),
							eq(prReviews.authorId, actor.userId),
						),
					)
					.orderBy(desc(prReviews.createdAt));
				if (callerReviews[0]?.verdict === "approve") continue;
			}
			reviewNeeded.push(prView(pr));
		}
		return { authored, reviewNeeded };
	}

	// --- Scoped Push Credentials & Proxy ---

	async createPrCredential(
		actor: GitActor,
		repoName: string,
		number: number,
		mode: "read" | "write",
		origin: string,
	) {
		const repoRow = await this.requireRepo(repoName);
		const pr = await this.requirePr(repoName, number);
		const ref = prRef(number);

		if (mode === "read") {
			const minted = await withRepo(
				this.artifacts,
				repoName,
				async (r) => {
					const [info, tok] = await Promise.all([
						r.info(),
						r.createToken("read", READ_TOKEN_TTL_SECONDS),
					]);
					return {
						remote: repoRow.remote || info.remote || "",
						token: tokenSecret(tok),
						expiresAt: tok.expiresAt,
					};
				},
			);
			return {
				mode: "read" as const,
				remote: minted.remote,
				ref,
				token: minted.token,
				expiresAt: minted.expiresAt,
			};
		}

		if (!actor.permissions.has("repos.write")) {
			throw new Problem(403, "This needs the repos.write permission.");
		}
		if (pr.status !== "open") {
			throw conflict(`Pull request #${number} is ${pr.status}.`);
		}
		const access = await this.resolveAccess(repoName, actor);
		if (pr.authorId !== actor.userId && access !== "maintainer") {
			throw new Problem(
				403,
				"Only the pull request author or a repository maintainer can mint a push credential.",
			);
		}

		const token = `${PR_PUSH_TOKEN_PREFIX}${randomHex(32)}`;
		const tokenHash = await sha256Hex(token);
		const nowDate = this.now();
		const now = nowDate.toISOString();
		const expiresAt = new Date(
			nowDate.getTime() + PUSH_TOKEN_TTL_SECONDS * 1000,
		).toISOString();

		await this.db.batch([
			this.db.insert(prPushTokens).values({
				id: newId(),
				tokenHash,
				repo: repoName,
				number,
				userId: actor.userId,
				credentialId: actor.credentialId,
				via: actor.via,
				expiresAt,
				revokedAt: null,
				createdAt: now,
			}),
			this.db
				.insert(prPushers)
				.values({
					repo: repoName,
					number,
					credentialId: actor.credentialId,
					userId: actor.userId,
					via: actor.via,
					firstAt: now,
					lastAt: now,
				})
				.onConflictDoUpdate({
					target: [
						prPushers.repo,
						prPushers.number,
						prPushers.credentialId,
					],
					set: { lastAt: now },
				}),
		]);

		return {
			mode: "write" as const,
			remote: `${origin.replace(/\/$/, "")}${gitPath(repoName)}`,
			ref,
			token,
			expiresAt,
		};
	}

	/** The holder of a pull request's push credential, while it's good. */
	private async prPushHolder(repoName: string, token: string) {
		const [row] = await this.db
			.select({ grant: prPushTokens, disabledAt: users.disabledAt })
			.from(prPushTokens)
			.leftJoin(users, eq(users.id, prPushTokens.userId))
			.where(eq(prPushTokens.tokenHash, await sha256Hex(token)));
		if (
			!row ||
			row.disabledAt ||
			row.grant.repo !== repoName ||
			row.grant.revokedAt !== null ||
			row.grant.expiresAt <= this.isoNow()
		) {
			throw new Problem(
				401,
				"This push credential is wrong, expired or for another repository. Ask for a new one.",
			);
		}
		return row.grant;
	}

	/**
	 * Lets one Git request through to Artifacts. `caller` is a person or
	 * their token, or the secret of a pull request's push credential.
	 */
	async openGit(
		repoName: string,
		mode: "read" | "write",
		caller: GitActor | { pushToken: string },
	): Promise<GitGrant> {
		const holder =
			"pushToken" in caller
				? await this.prPushHolder(repoName, caller.pushToken)
				: null;
		const actor = "pushToken" in caller ? null : caller;
		const need = mode === "write" ? "repos.write" : "repos.read";
		if (actor && !actor.permissions.has(need)) {
			throw new Problem(
				403,
				`This needs the ${need} permission. Use a token that carries it.`,
			);
		}
		const repoRow = await this.requireRepo(repoName);
		if (holder) {
			const pr = await this.requirePr(repoName, holder.number);
			if (pr.status !== "open")
				throw conflict(`Pull request #${pr.number} is ${pr.status}.`);
		}
		const minted = await withRepo(this.artifacts, repoName, async (r) => {
			const [info, tok] = await Promise.all([
				r.info(),
				r.createToken(
					mode,
					mode === "write"
						? PUSH_TOKEN_TTL_SECONDS
						: READ_TOKEN_TTL_SECONDS,
				),
			]);
			return {
				remote: repoRow.remote || info.remote || "",
				artifactsToken: tokenSecret(tok),
				artifactsTokenId: mode === "write" ? tok.id : null,
			};
		});
		return {
			...minted,
			userId: holder?.userId ?? actor!.userId,
			via: holder?.via ?? actor!.via,
			refuse: async (commands) =>
				holder
					? refusal(commands, prRef(holder.number))
					: this.refusePush(repoRow, actor!, commands),
		};
	}

	/** Why a person can't push these updates, or null when they can. */
	private async refusePush(
		repoRow: typeof repos.$inferSelect,
		actor: GitActor,
		commands: readonly ReceivePackCommand[],
	): Promise<string | null> {
		const { name, defaultBranch } = repoRow;
		const maintainer =
			(await this.resolveAccess(name, actor)) === "maintainer";
		const numbers: number[] = [];
		for (const command of commands) {
			const { ref } = command;
			const number = Number(/^refs\/pr\/(\d{1,7})\/head$/.exec(ref)?.[1]);
			if (number) {
				const refused = refusal([command], ref);
				if (refused !== null) return refused;
				const [pr] = await this.db
					.select()
					.from(pullRequests)
					.where(
						and(
							eq(pullRequests.repo, name),
							eq(pullRequests.number, number),
						),
					);
				if (!pr) return `There's no pull request #${number}.`;
				if (pr.status !== "open")
					return `Pull request #${number} is ${pr.status}.`;
				if (pr.authorId !== actor.userId && !maintainer)
					return `Only its author or a maintainer can push to pull request #${number}.`;
				numbers.push(number);
				continue;
			}
			if (!/^refs\/(heads|tags)\/./.test(ref))
				return `${ref} can't be pushed. Push to a branch, a tag or refs/pr/<number>/head.`;
			if (!maintainer)
				return `Only maintainers can push to ${ref}. Open a pull request and push to refs/pr/<number>/head.`;
			if (ref !== `refs/heads/${defaultBranch}`) continue;
			if (command.new === ZERO)
				return `${defaultBranch} is the default branch and can't be deleted.`;
			const guarded =
				repoRow.requiredApprovals > 0 ||
				parseJsonArray(repoRow.requiredChecks).length > 0;
			// The first push is how a repository gets its code.
			if (
				guarded &&
				(await branchTip(this.artifacts, name, defaultBranch)) !== null
			)
				return `${defaultBranch} needs approvals or checks, so it doesn't take direct pushes. Open a pull request, or have an admin set both to none in the repository's settings.`;
		}
		// Whoever pushes to a pull request can't also approve it.
		const now = this.isoNow();
		for (const number of numbers) {
			await this.db
				.insert(prPushers)
				.values({
					repo: name,
					number,
					credentialId: actor.credentialId,
					userId: actor.userId,
					via: actor.via,
					firstAt: now,
					lastAt: now,
				})
				.onConflictDoUpdate({
					target: [
						prPushers.repo,
						prPushers.number,
						prPushers.credentialId,
					],
					set: { lastAt: now },
				});
		}
		return null;
	}

	/** Ends a push: its Artifacts token first, then what it changed. */
	async completePush(input: GitPushed): Promise<void> {
		const { repo, artifactsTokenId, pushed } = input;
		if (artifactsTokenId !== null)
			await withRepo(this.artifacts, repo, (r) =>
				r.revokeToken(artifactsTokenId),
			).catch(() => {});
		for (const { ref, old, new: head } of pushed) {
			const number = Number(/^refs\/pr\/(\d+)\/head$/.exec(ref)?.[1]);
			if (number)
				await this.recordPrPush({
					repo,
					number,
					head,
					previousHead: old === ZERO ? null : old,
					actorId: input.userId,
					via: input.via,
				});
		}
		for (const { ref, old, new: tip } of pushed)
			if (ref.startsWith("refs/heads/") && old !== ZERO && tip !== ZERO)
				await this.recordPushedMerges(input, ref.slice(11), old, tip);
		if (pushed.some(({ ref }) => ref.startsWith("refs/heads/")))
			await this.db
				.update(repos)
				.set({ updatedAt: this.isoNow() })
				.where(eq(repos.name, repo));
	}

	/** Pull requests whose commits someone merged and pushed themselves. */
	private async recordPushedMerges(
		by: Pick<GitPushed, "repo" | "userId" | "via">,
		branch: string,
		old: string,
		tip: string,
	): Promise<void> {
		const open = await this.db
			.select()
			.from(pullRequests)
			.where(
				and(
					eq(pullRequests.repo, by.repo),
					eq(pullRequests.baseBranch, branch),
					eq(pullRequests.status, "open"),
				),
			);
		if (!open.some((pr) => pr.head)) return;
		const { ahead } = await withRepo(this.artifacts, by.repo, (r) =>
			compareHistory(r, tip, old),
		);
		for (const pr of open)
			if (pr.head && ahead.has(pr.head))
				await this.recordMerge(
					pr,
					mergeOf([...ahead.values()], pr.head) ?? pr.head,
					by,
				);
	}

	private async recordPrPush(input: {
		repo: string;
		number: number;
		head: string;
		previousHead: string | null;
		actorId: string;
		via: string;
	}): Promise<void> {
		const pr = await this.requirePr(input.repo, input.number);
		if (pr.status !== "open") return;

		let nextHead = input.head;
		if (input.previousHead !== pr.head) {
			const live = await this.resolvePrRefHead(input.repo, input.number);
			if (live) nextHead = live;
		}
		if (nextHead === pr.head) return;

		const now = this.isoNow();
		await this.db.batch([
			this.db
				.update(pullRequests)
				.set({ head: nextHead, updatedAt: now })
				.where(
					and(
						eq(pullRequests.repo, input.repo),
						eq(pullRequests.number, input.number),
					),
				),
			this.db.insert(prEvents).values({
				id: newId(),
				repo: input.repo,
				number: input.number,
				kind: "pushed",
				actorId: input.actorId,
				via: input.via,
				head: nextHead,
				detail: "",
				createdAt: now,
			}),
			appendEvent(this.db, {
				id: `git:pr.pushed:${input.repo}#${input.number}:${nextHead}`,
				source: "git",
				kind: "pr.pushed",
				subject: `git:${input.repo}#${input.number}`,
				payload: { sha: nextHead },
				at: now,
			}),
		]);
	}

	// --- Merging ---

	/**
	 * Merges a pull request that's ready. The merge commit is pushed only
	 * while the branch is where this read it, so two merges, or a merge and a
	 * push, can't lose each other's work.
	 */
	async mergePullRequest(
		actor: GitActor,
		repoName: string,
		number: number,
		head: string,
	) {
		const repoRow = await this.requireRepo(repoName);
		if ((await this.resolveAccess(repoName, actor)) !== "maintainer")
			throw new Problem(
				403,
				"Only the repository's maintainers can merge. Ask one of them, or ask an admin to make you one.",
			);
		const pr = await this.refreshPrHead(
			await this.requirePr(repoName, number),
		);
		// The answer to a merge may have been lost, so asking again is fine.
		if (pr.status === "merged" && pr.head === head) return prView(pr);
		if (pr.status !== "open")
			throw conflict(`Pull request #${number} is already ${pr.status}.`);
		if (pr.head !== head)
			throw conflict(
				pr.head
					? `Pull request #${number} is at ${pr.head} now, not ${head}. Read it again before merging.`
					: `Nothing has been pushed to pull request #${number} yet.`,
			);
		const readiness = await this.computeReadiness(repoRow, pr);
		if (readiness.state !== "ready")
			throw conflict(
				`Pull request #${number} can't be merged yet. ${readiness.reasons.map((r) => r.detail).join(" ")}`,
			);

		const [person] = await this.db
			.select({ name: users.name, email: users.email })
			.from(users)
			.where(eq(users.id, actor.userId));
		const mergeCommit = await withRepo(
			this.artifacts,
			repoName,
			async (r) => {
				const main = await r.log({ ref: pr.baseBranch, limit: 100 });
				const [tip] = main;
				const [theirs] = await r.log({ ref: head, limit: 1 });
				if (!tip || theirs?.hash !== head)
					throw conflict(
						"The branches couldn't be read from Artifacts. Try again.",
					);
				const { bases } = await compareHistory(r, tip.hash, head);
				if (bases.length !== 1)
					throw new CannotMerge(
						bases.length
							? `The two branches were merged into each other more than once. Merge ${pr.baseBranch} into the pull request, push it, and try again.`
							: `The pull request doesn't share any history with ${pr.baseBranch}.`,
					);
				const base = bases[0]!;
				if (base === head) {
					// Merged already, but it wasn't recorded.
					const merged = mergeOf(main, head);
					if (merged) return merged;
					throw new CannotMerge(
						`${pr.baseBranch} already has these commits, so there's nothing to merge. Close the pull request.`,
					);
				}
				const [from] =
					base === tip.hash
						? [tip]
						: await r.log({ ref: base, limit: 1 });
				if (from?.hash !== base)
					throw conflict(
						"The branches couldn't be read from Artifacts. Try again.",
					);
				const merged =
					base === tip.hash
						? {
								tree: theirs.treeHash,
								objects: new Map(),
								conflicts: [],
							}
						: await mergeTrees(
								r,
								from.treeHash,
								tip.treeHash,
								theirs.treeHash,
							);
				if (merged.conflicts.length) {
					const listed = merged.conflicts.slice(0, 10).join(", ");
					const more = merged.conflicts.length - 10;
					throw new CannotMerge(
						`${pr.baseBranch} and the pull request both changed ${listed}${more > 0 ? ` and ${more} more` : ""}. Merge ${pr.baseBranch} into the pull request, push it, and try again.`,
					);
				}
				const commit = writeCommit({
					tree: merged.tree,
					parents: [tip.hash, head],
					author: person ?? { name: "Unknown", email: "" },
					at: this.now(),
					message: `${pr.title} (#${number})\n\n${pr.body}`,
				});
				const id = await objectId(commit);
				const [info, token] = await Promise.all([
					r.info(),
					r.createToken("write", 60),
				]);
				try {
					const moved = await pushRef({
						remote: repoRow.remote || info.remote || "",
						token: tokenSecret(token),
						ref: `refs/heads/${pr.baseBranch}`,
						old: tip.hash,
						new: id,
						objects: [commit, ...merged.objects.values()],
						fetch: this.fetch,
					});
					if (!moved)
						throw conflict(
							`${pr.baseBranch} moved while this was merging, or Artifacts refused it. Try again.`,
						);
				} finally {
					await r.revokeToken(token.id).catch(() => {});
				}
				return id;
			},
		).catch((error) => {
			if (error instanceof CannotMerge) throw conflict(error.message);
			throw error;
		});
		return prView(await this.recordMerge(pr, mergeCommit, actor));
	}

	private async recordMerge(
		pr: typeof pullRequests.$inferSelect,
		mergeCommit: string,
		by: { userId: string; via: string },
	): Promise<typeof pullRequests.$inferSelect> {
		const { repo, number } = pr;
		const now = this.isoNow();
		const merged = {
			status: "merged" as const,
			mergeCommit,
			mergedAt: now,
			updatedAt: now,
		};
		await this.db.batch([
			this.db
				.update(pullRequests)
				.set(merged)
				.where(
					and(
						eq(pullRequests.repo, repo),
						eq(pullRequests.number, number),
						ne(pullRequests.status, "merged"),
					),
				),
			this.db
				.update(prPushTokens)
				.set({ revokedAt: now })
				.where(
					and(
						eq(prPushTokens.repo, repo),
						eq(prPushTokens.number, number),
						isNull(prPushTokens.revokedAt),
					),
				),
			this.db
				.update(repos)
				.set({ updatedAt: now })
				.where(eq(repos.name, repo)),
			this.db
				.insert(prEvents)
				.values({
					// One merge, however many times it's recorded.
					id: `merged:${repo}#${number}`,
					repo,
					number,
					kind: "merged",
					actorId: by.userId,
					via: by.via,
					head: mergeCommit,
					detail: `Merged into ${pr.baseBranch}`,
					createdAt: now,
				})
				.onConflictDoNothing(),
			appendEvent(this.db, {
				id: `git:pr.merged:${repo}#${number}`,
				source: "git",
				kind: "pr.merged",
				subject: `git:${repo}#${number}`,
				payload: {
					title: pr.title,
					body: pr.body,
					url: `/repos/${repo}/pulls/${number}`,
					head: pr.head ?? "",
					base: pr.baseCommit,
					author: pr.authorId,
					sha: mergeCommit,
				},
				at: now,
			}),
		]);
		return this.requirePr(repo, number);
	}

	// --- Checks & Core Ports ---

	/**
	 * A result from outside, such as a CI service. It can let a merge through,
	 * so like an approval it can't come from who pushed the commit.
	 */
	async reportCheck(
		actor: GitActor,
		repoName: string,
		commit: string,
		input: { context: string; state: CheckState; url?: string },
	) {
		await this.requireRepo(repoName);
		if ((await this.resolveAccess(repoName, actor)) !== "maintainer")
			throw new Problem(
				403,
				"Only the repository's maintainers can report checks. Use a maintainer's token.",
			);
		const url = input.url ?? null;
		if (url !== null && !/^https?:\/\//.test(url))
			throw invalid("Send an http or https address as the url.");
		const found = await withRepo(this.artifacts, repoName, (r) =>
			r.log({ ref: commit, limit: 1 }),
		);
		if (found[0]?.hash !== commit)
			throw notFound(
				`Commit ${commit} was not found in "${repoName}". Push it first.`,
			);
		const [pushedIt] = await this.db
			.select({ number: pullRequests.number })
			.from(pullRequests)
			.innerJoin(
				prPushers,
				and(
					eq(prPushers.repo, pullRequests.repo),
					eq(prPushers.number, pullRequests.number),
				),
			)
			.where(
				and(
					eq(pullRequests.repo, repoName),
					eq(pullRequests.head, commit),
					eq(prPushers.credentialId, actor.credentialId),
				),
			)
			.limit(1);
		if (pushedIt)
			throw new Problem(
				403,
				`This session or token pushed to pull request #${pushedIt.number}, so it can't report its checks. Use another token.`,
			);
		const { context, state } = input;
		await this.recordCheck(repoName, commit, context, state, url);
		return { commit, context, state, url };
	}

	async recordCheck(
		repoName: string,
		commit: string,
		context: string,
		state: CheckState,
		url: string | null = null,
	) {
		const now = this.isoNow();
		await this.db
			.insert(prChecks)
			.values({
				repo: repoName,
				commit,
				context,
				state,
				url,
				updatedAt: now,
			})
			.onConflictDoUpdate({
				target: [prChecks.repo, prChecks.commit, prChecks.context],
				set: { state, url, updatedAt: now },
			});
	}

	checkConsumer(): Consumer {
		return async (event) => {
			if (event.kind !== "check") return;
			if (!event.subject.startsWith("git:")) return;
			const match = /^git:([a-z][a-z0-9-]{0,62})(?:[#@].*)?$/.exec(
				event.subject,
			);
			if (!match) return;
			const repoName = match[1]!;
			const [repoRow] = await this.db
				.select({ name: repos.name })
				.from(repos)
				.where(eq(repos.name, repoName));
			if (!repoRow) return;
			await this.recordCheck(
				repoName,
				event.payload.sha,
				event.payload.name,
				event.payload.state,
				event.payload.url ?? null,
			);
		};
	}

	refProvider(): RefProvider {
		return {
			prefix: "git",
			parse: (text: string): Ref | null => {
				const trimmed = text.trim();
				const direct = /^git:([a-z][a-z0-9-]{0,62})#(\d+)$/.exec(
					trimmed,
				);
				if (direct) return `git:${direct[1]}#${direct[2]}`;
				const url =
					/\/repos\/([a-z][a-z0-9-]{0,62})\/pulls\/(\d+)(?:[/?#].*)?$/.exec(
						trimmed,
					);
				if (url) return `git:${url[1]}#${url[2]}`;
				return null;
			},
			describe: async (refs: readonly Ref[]): Promise<RefStatus[]> => {
				const statuses: RefStatus[] = [];
				for (const ref of refs) {
					const match = /^git:([a-z][a-z0-9-]{0,62})#(\d+)$/.exec(
						ref,
					);
					if (!match) continue;
					const repoName = match[1]!;
					const number = Number(match[2]);
					const [repoRow] = await this.db
						.select()
						.from(repos)
						.where(eq(repos.name, repoName));
					if (!repoRow) continue;
					const [pr] = await this.db
						.select()
						.from(pullRequests)
						.where(
							and(
								eq(pullRequests.repo, repoName),
								eq(pullRequests.number, number),
							),
						);
					if (!pr) continue;
					const state: RefStatus["state"] =
						pr.status === "open"
							? pr.draft
								? "draft"
								: "open"
							: pr.status;
					if (pr.status !== "open") {
						statuses.push({
							ref,
							url: `/repos/${repoName}/pulls/${number}`,
							title: pr.title,
							state,
						});
						continue;
					}
					const readiness = await this.computeReadiness(repoRow, pr);
					const total = readiness.checks.length;
					const passed = readiness.checks.filter(
						(c) => c.state === "passing",
					).length;
					const hasFail = readiness.checks.some(
						(c) => c.state === "failing",
					);
					statuses.push({
						ref,
						url: `/repos/${repoName}/pulls/${number}`,
						title: pr.title,
						state,
						...(total > 0 && {
							checks: {
								state: hasFail
									? "failing"
									: passed === total
										? "passing"
										: "pending",
								passed,
								total,
							},
						}),
						review: {
							approvals: readiness.approvals,
							required: readiness.requiredApprovals,
							changesRequested: readiness.changesRequested > 0,
						},
						...(readiness.reasons.length > 0 && {
							blockers: readiness.reasons.map((r) => r.detail),
						}),
					});
				}
				return statuses;
			},
		};
	}

	codeHost(): CodeHost {
		return {
			prefix: "git",
			access: async (repoName: string, mode: "read" | "write") => {
				if (mode === "write") {
					throw new Problem(
						403,
						"Direct write tokens for repositories are disabled; mint a pull request push credential instead.",
					);
				}
				if (!REPO_NAME_RE.test(repoName)) {
					throw invalid(`Invalid repository name "${repoName}".`);
				}
				const repoRow = await this.requireRepo(repoName);
				const minted = await withRepo(
					this.artifacts,
					repoName,
					async (r) => {
						const [info, tok] = await Promise.all([
							r.info(),
							r.createToken("read", READ_TOKEN_TTL_SECONDS),
						]);
						return {
							url: repoRow.remote || info.remote || "",
							username: "git",
							password: tokenSecret(tok),
							expiresAt: tok.expiresAt,
						};
					},
				);
				return minted;
			},
			startWork: (issueKey: string, repoName: string) => {
				const branch = `issue/${issueKey.toLowerCase()}`;
				return {
					branch,
					commands: [
						`git checkout -b ${branch}`,
						`# Open a PR in ${repoName} referencing ${issueKey}, then push to refs/pr/<n>/head`,
					],
				};
			},
		};
	}

	/** What the module that runs apps needs from their repositories. */
	codeStore(): CodeStore {
		const asGit = (actor: CodeActor): GitActor => ({
			...actor,
			permissions: actor.permissions as ReadonlySet<Permission>,
		});
		return {
			create: async (actor, repo, description) => {
				await this.createRepo(
					asGit(actor),
					{ name: repo, description },
					0,
				);
			},
			maintains: async (actor, repo) => {
				await this.requireRepo(repo);
				return (
					(await this.resolveAccess(repo, asGit(actor))) ===
					"maintainer"
				);
			},
			read: async (repo, read) => {
				const { defaultBranch } = await this.requireRepo(repo);
				return withRepo(this.artifacts, repo, (open) => {
					const reader: CodeReader = {
						async commits(from, limit) {
							try {
								const found = await open.log({
									ref: from ?? defaultBranch,
									limit,
								});
								return found.map((commit) => {
									const { hash, message, ...view } =
										commitView(commit);
									return {
										hash,
										tree: commit.treeHash,
										message,
										authorName: view.authorName,
										authoredAt: view.authoredAt,
									};
								});
							} catch (error) {
								if (artifactsErrorCode(error) === "NOT_FOUND")
									return [];
								throw error;
							}
						},
						async tree(id) {
							const entries = await open.readTree(id);
							// Not an empty one: callers keep what they read.
							if (!entries)
								throw new Error(
									`${repo} has no folder with the id ${id}.`,
								);
							return entries
								.filter(({ type }) =>
									["tree", "blob", "exec"].includes(type),
								)
								.map(({ name, hash, type }) => ({
									name,
									id: hash,
									kind: type === "tree" ? "folder" : "file",
								}));
						},
						file: (id) => open.readBlob(id),
					};
					return read(reader);
				});
			},
		};
	}
}
