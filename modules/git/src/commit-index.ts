import { chunk, invalid } from "@bolt-issues/core";
import { branchTip, withRepo, type ArtifactsWorkerBinding } from "./artifacts";
import {
	BLAME_VERSIONS,
	blameVersions,
	walkBlame,
	type FileVersion,
} from "./blame";
import { diffTrees, type GitRead } from "./changes";
import { walkLastChanges, walkPathHistory } from "./git-read";
import type {
	Blame,
	CommitStats,
	CommitSummary,
	LastChanges,
	PathChange,
	PathHistory,
} from "./schemas";

const LOG_PAGE = 1000;
const FILES_PER_COMMIT = 20_000;
export const INDEX_BATCH = 40;
const MESSAGE_CHARS = 8_000;
/** Rows per multi-row INSERT, staying well under D1's 100-parameter limit. */
const COMMIT_ROWS = 10;
const FILE_ROWS = 15;
/** Chunk `IN (...)` lists at 50 per AGENTS.md data rules. */
const IN_CHUNK = 50;

type CommitRow = {
	seq: number;
	hash: string;
	tree_hash: string;
	message: string;
	author_name: string;
	author_email: string;
	authored_at: number;
	added: number | null;
	modified: number | null;
	deleted: number | null;
};

type FileRow = CommitRow & {
	parent: string | null;
	status: "added" | "modified" | "deleted";
	old_oid: string | null;
	new_oid: string | null;
};

export type ChangeFilters = {
	authors?: readonly string[];
	excludeAuthors?: readonly string[];
	since?: number;
	until?: number;
	minFiles?: number;
	maxFiles?: number;
};

const marks = (count: number, each = "?") =>
	Array.from({ length: count }, () => each).join(", ");
const seconds = (value: number) =>
	value < 1e12 ? value : Math.floor(value / 1000);
const under = (folder: string) => [`${folder}/`, `${folder}0`] as const;

export const commitOf = (row: CommitRow): CommitSummary => ({
	hash: row.hash,
	message: row.message,
	authorName: row.author_name,
	authorEmail: row.author_email,
	authoredAt: new Date(row.authored_at * 1000).toISOString(),
});

const statsOf = (row: CommitRow): CommitStats | null =>
	row.added === null
		? null
		: {
				added: row.added,
				modified: row.modified ?? 0,
				deleted: row.deleted ?? 0,
			};

const cursorOf = (seq: number) => `s:${seq}`;
const PARENT = `(SELECT p.hash FROM commit_index p
	WHERE p.repo = c.repo AND p.seq = c.seq - 1) AS parent`;
const beforeSeq = (cursor: string | null) => {
	const match = cursor ? /^s:(\d{1,9})$/.exec(cursor) : null;
	return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
};

type Resolved =
	| { kind: "indexed"; seq: number }
	| { kind: "walk"; hash: string }
	| { kind: "indexing" }
	| { kind: "missing" };

const isWalk = (cursor: string | null) => cursor?.startsWith("w:") ?? false;

/**
 * First-parent commit index stored in D1 (`commit_index` + `commit_files`).
 * Answers path history, filtered commit search, author summaries, directory
 * last-changes, and line blame without walking Artifacts on every read.
 */
export class CommitIndex {
	constructor(
		readonly d1: D1Database,
		readonly artifacts: ArtifactsWorkerBinding,
	) {}

	private async query<T>(sql: string, params: unknown[]): Promise<T[]> {
		const result = await this.d1
			.prepare(sql)
			.bind(...params)
			.all<T>();
		return result.results ?? [];
	}

	private async runBatch(
		statements: readonly { sql: string; params: unknown[] }[],
	): Promise<void> {
		if (statements.length === 0) return;
		await this.d1.batch(
			statements.map((s) => this.d1.prepare(s.sql).bind(...s.params)),
		);
	}

	/** Adds new commits on `defaultBranch`, then indexes files for up to `limit`. */
	async update(
		repo: string,
		defaultBranch = "main",
		limit = INDEX_BATCH,
	): Promise<{ indexed: number; pending: number }> {
		const tip = await branchTip(this.artifacts, repo, defaultBranch);
		if (!tip) return { indexed: 0, pending: 0 };
		const [known] = await this.query<{ seq: number }>(
			"SELECT seq FROM commit_index WHERE repo = ? AND hash = ?",
			[repo, tip],
		);
		if (!known) await this.extend(repo, tip);
		const pending = await this.query<CommitRow>(
			`SELECT * FROM commit_index WHERE repo = ? AND added IS NULL
			ORDER BY seq LIMIT ?`,
			[repo, limit],
		);
		for (const row of pending) await this.indexFiles(repo, row);
		const [left] = await this.query<{ pending: number }>(
			`SELECT count(*) AS pending FROM commit_index
			WHERE repo = ? AND added IS NULL`,
			[repo],
		);
		return { indexed: pending.length, pending: left?.pending ?? 0 };
	}

	private async extend(repo: string, tip: string): Promise<void> {
		const chain: {
			hash: string;
			treeHash: string;
			message: string;
			author: { name: string; email: string };
			authoredAt: number;
		}[] = [];
		let anchor = 0;
		for (let offset = 0; ; offset += LOG_PAGE) {
			const page = await withRepo(this.artifacts, repo, (r) =>
				r.log({ ref: tip, limit: LOG_PAGE, offset }),
			);
			const seqs = new Map<string, number>();
			for (const part of chunk(
				page.map((commit) => commit.hash),
				IN_CHUNK,
			)) {
				const rows = await this.query<{ hash: string; seq: number }>(
					`SELECT hash, seq FROM commit_index
					WHERE repo = ? AND hash IN (${marks(part.length)})`,
					[repo, ...part],
				);
				for (const row of rows) seqs.set(row.hash, row.seq);
			}
			const found = page.findIndex((commit) => seqs.has(commit.hash));
			chain.push(...(found === -1 ? page : page.slice(0, found)));
			if (found !== -1) {
				anchor = seqs.get(page[found]!.hash)!;
				break;
			}
			if (page.length < LOG_PAGE) break;
		}
		await this.runBatch([
			{
				sql: "DELETE FROM commit_files WHERE repo = ? AND seq > ?",
				params: [repo, anchor],
			},
			{
				sql: "DELETE FROM commit_index WHERE repo = ? AND seq > ?",
				params: [repo, anchor],
			},
		]);
		const oldestFirst = chain
			.reverse()
			.map((commit, index) => [
				repo,
				anchor + index + 1,
				commit.hash,
				commit.treeHash,
				commit.message.trimEnd().slice(0, MESSAGE_CHARS),
				commit.author.name,
				commit.author.email.toLowerCase(),
				seconds(commit.authoredAt),
			]);
		const inserts = chunk(oldestFirst, COMMIT_ROWS).map((part) => ({
			sql: `INSERT OR IGNORE INTO commit_index
			(repo, seq, hash, tree_hash, message, author_name, author_email, authored_at)
			VALUES ${marks(part.length, "(?, ?, ?, ?, ?, ?, ?, ?)")}`,
			params: part.flat(),
		}));
		for (const group of chunk(inserts, 50)) await this.runBatch(group);
	}

	private async indexFiles(repo: string, row: CommitRow): Promise<void> {
		const [parent] = await this.query<{ tree_hash: string }>(
			"SELECT tree_hash FROM commit_index WHERE repo = ? AND seq = ?",
			[repo, row.seq - 1],
		);
		const diff = await withRepo(this.artifacts, repo, (r) =>
			diffTrees(
				r,
				parent?.tree_hash ?? null,
				row.tree_hash,
				FILES_PER_COMMIT,
			),
		);
		const count = (status: string) =>
			diff.files.filter((file) => file.status === status).length;
		const inserts = chunk(diff.files, FILE_ROWS).map((part) => ({
			sql: `INSERT OR IGNORE INTO commit_files
			(repo, path, seq, status, old_oid, new_oid)
			VALUES ${marks(part.length, "(?, ?, ?, ?, ?, ?)")}`,
			params: part.flatMap((file) => [
				repo,
				file.path,
				row.seq,
				file.status,
				file.oldOid,
				file.newOid,
			]),
		}));
		const counts = {
			sql: `UPDATE commit_index SET added = ?, modified = ?, deleted = ?,
			truncated = ? WHERE repo = ? AND seq = ? AND hash = ?`,
			params: [
				count("added"),
				count("modified"),
				count("deleted"),
				diff.truncated ? 1 : 0,
				repo,
				row.seq,
				row.hash,
			],
		};
		const groups = chunk(inserts, 50);
		for (const group of groups.slice(0, -1)) await this.runBatch(group);
		await this.runBatch([...(groups.at(-1) ?? []), counts]);
	}

	private async resolve(
		repo: string,
		at: string | null,
		defaultBranch = "main",
	): Promise<Resolved> {
		const hash =
			at ?? (await branchTip(this.artifacts, repo, defaultBranch));
		if (!hash) return { kind: "missing" };
		const [row] = await this.query<{ seq: number }>(
			"SELECT seq FROM commit_index WHERE repo = ? AND hash = ?",
			[repo, hash],
		);
		if (!row) {
			const [commit] = await withRepo(this.artifacts, repo, (r) =>
				r.log({ ref: hash, limit: 1 }),
			);
			if (!commit) return { kind: "missing" };
			const resolvedHash = commit.hash;
			const [byResolved] = await this.query<{ seq: number }>(
				"SELECT seq FROM commit_index WHERE repo = ? AND hash = ?",
				[repo, resolvedHash],
			);
			if (byResolved) {
				const [gap] = await this.query<{ seq: number }>(
					`SELECT seq FROM commit_index
					WHERE repo = ? AND seq <= ? AND added IS NULL LIMIT 1`,
					[repo, byResolved.seq],
				);
				return gap
					? { kind: "indexing" }
					: { kind: "indexed", seq: byResolved.seq };
			}
			const tip = await branchTip(this.artifacts, repo, defaultBranch);
			const [current] = tip
				? await this.query<{ caught: number }>(
						`SELECT (SELECT count(*) FROM commit_index
							WHERE repo = ? AND hash = ? AND added IS NOT NULL) AS caught
						WHERE NOT EXISTS (SELECT 1 FROM commit_index
							WHERE repo = ? AND added IS NULL)`,
						[repo, tip, repo],
					)
				: [];
			return current?.caught
				? { kind: "walk", hash: resolvedHash }
				: { kind: "indexing" };
		}
		const [gap] = await this.query<{ seq: number }>(
			`SELECT seq FROM commit_index
			WHERE repo = ? AND seq <= ? AND added IS NULL LIMIT 1`,
			[repo, row.seq],
		);
		return gap ? { kind: "indexing" } : { kind: "indexed", seq: row.seq };
	}

	async stats(
		repo: string,
		hashes: readonly string[],
	): Promise<Record<string, CommitStats>> {
		const found: Record<string, CommitStats> = {};
		for (const part of chunk(hashes, IN_CHUNK)) {
			const rows = await this.query<CommitRow>(
				`SELECT * FROM commit_index
				WHERE repo = ? AND hash IN (${marks(part.length)})`,
				[repo, ...part],
			);
			for (const row of rows) {
				const s = statsOf(row);
				if (s) found[row.hash] = s;
			}
		}
		return found;
	}

	async pathHistory(
		repo: string,
		at: string | null,
		path: string,
		kind: "file" | "folder",
		cursor: string | null,
		limit: number,
		defaultBranch = "main",
	): Promise<PathHistory | { kind: "indexing" | "missing" }> {
		const resolved = isWalk(cursor)
			? ({ kind: "walk", hash: at ?? "" } as const)
			: await this.resolve(repo, at, defaultBranch);
		if (resolved.kind === "walk") {
			return this.walk(repo, (r) =>
				walkPathHistory(
					r,
					at,
					path,
					kind,
					cursor,
					limit,
					defaultBranch,
				),
			);
		}
		if (resolved.kind !== "indexed") return resolved;
		const before = beforeSeq(cursor);
		if (kind === "folder") {
			return this.changes(
				repo,
				resolved.seq,
				path ? [path] : [],
				{},
				before,
				limit,
			);
		}
		const found = await this.query<FileRow>(
			`SELECT c.*, f.status, f.old_oid, f.new_oid, ${PARENT}
			FROM commit_files f
			JOIN commit_index c ON c.repo = f.repo AND c.seq = f.seq
			WHERE f.repo = ? AND f.path = ? AND f.seq <= ? AND f.seq < ?
			ORDER BY f.seq DESC LIMIT ?`,
			[repo, path, resolved.seq, before, limit + 1],
		);
		return page(found, limit, (row) => ({
			commit: commitOf(row),
			parent: row.parent,
			stats: statsOf(row),
			status: row.status,
			oldOid: row.old_oid,
			newOid: row.new_oid,
		}));
	}

	async filtered(
		repo: string,
		at: string | null,
		paths: readonly string[],
		filters: ChangeFilters,
		cursor: string | null,
		limit: number,
		defaultBranch = "main",
	): Promise<PathHistory | { kind: "indexing" | "missing" }> {
		const filtering =
			paths.filter(Boolean).length > 1 ||
			Object.values(filters).some((v) =>
				Array.isArray(v) ? v.length > 0 : v !== undefined,
			);
		const resolved = isWalk(cursor)
			? ({ kind: "walk", hash: at ?? "" } as const)
			: await this.resolve(repo, at, defaultBranch);
		if (resolved.kind === "walk") {
			if (filtering) {
				throw invalid(
					"Filters work on indexed default-branch commits; this ref isn't indexed.",
				);
			}
			return this.walk(repo, (r) =>
				walkPathHistory(
					r,
					at,
					paths[0] ?? "",
					"folder",
					cursor,
					limit,
					defaultBranch,
				),
			);
		}
		if (resolved.kind !== "indexed") return resolved;
		return this.changes(
			repo,
			resolved.seq,
			paths,
			filters,
			beforeSeq(cursor),
			limit,
		);
	}

	private async changes(
		repo: string,
		seq: number,
		paths: readonly string[],
		filters: ChangeFilters,
		before: number,
		limit: number,
	): Promise<PathHistory> {
		const where = ["c.repo = ?", "c.seq <= ?", "c.seq < ?"];
		const params: unknown[] = [repo, seq, before];
		if (filters.authors?.length) {
			const list = filters.authors.slice(0, 20);
			where.push(`c.author_email IN (${marks(list.length)})`);
			params.push(...list.map((email) => email.toLowerCase()));
		}
		if (filters.excludeAuthors?.length) {
			const list = filters.excludeAuthors.slice(0, 20);
			where.push(`c.author_email NOT IN (${marks(list.length)})`);
			params.push(...list.map((email) => email.toLowerCase()));
		}
		if (filters.since !== undefined) {
			where.push("c.authored_at >= ?");
			params.push(filters.since);
		}
		if (filters.until !== undefined) {
			where.push("c.authored_at <= ?");
			params.push(filters.until);
		}
		const files = "(c.added + c.modified + c.deleted)";
		if (filters.minFiles !== undefined) {
			where.push(`${files} >= ?`);
			params.push(filters.minFiles);
		}
		if (filters.maxFiles !== undefined) {
			where.push(`${files} <= ?`);
			params.push(filters.maxFiles);
		}
		const scoped = paths.filter(Boolean);
		if (scoped.length > 0) {
			where.push(
				`c.seq IN (SELECT seq FROM commit_files WHERE repo = ?
				AND (${scoped.map(() => "path = ? OR (path >= ? AND path < ?)").join(" OR ")}))`,
			);
			params.push(
				repo,
				...scoped.flatMap((path) => [path, ...under(path)]),
			);
		}
		params.push(limit + 1);
		const found = await this.query<CommitRow & { parent: string | null }>(
			`SELECT c.*, ${PARENT} FROM commit_index c
			WHERE ${where.join(" AND ")} ORDER BY c.seq DESC LIMIT ?`,
			params,
		);
		return page(found, limit, (row) => ({
			commit: commitOf(row),
			parent: row.parent,
			stats: statsOf(row),
			status: null,
			oldOid: null,
			newOid: null,
		}));
	}

	async lastChanges(
		repo: string,
		at: string | null,
		folder: string,
		defaultBranch = "main",
	): Promise<LastChanges | { kind: "indexing" | "missing" }> {
		const resolved = await this.resolve(repo, at, defaultBranch);
		if (resolved.kind === "walk") {
			return this.walk(repo, (r) =>
				walkLastChanges(r, resolved.hash, folder, defaultBranch),
			);
		}
		if (resolved.kind !== "indexed") return resolved;
		const prefix = folder ? `${folder}/` : "";
		const start = prefix.length + 1;
		const rest = `substr(path, ${start})`;
		const name = `CASE WHEN instr(${rest}, '/') > 0
			THEN substr(path, ${start}, instr(${rest}, '/') - 1)
			ELSE ${rest} END`;
		const range = folder
			? {
					sql: "AND path >= ? AND path < ?",
					params: [...under(folder)],
				}
			: { sql: "", params: [] };
		const newest = await this.query<{ name: string; seq: number }>(
			`SELECT ${name} AS name, max(seq) AS seq FROM commit_files
			WHERE repo = ? ${range.sql} AND seq <= ? GROUP BY name`,
			[repo, ...range.params, resolved.seq],
		);
		const commits = new Map<number, CommitSummary>();
		for (const part of chunk(
			[...new Set(newest.map((row) => row.seq))],
			IN_CHUNK,
		)) {
			const rows = await this.query<CommitRow>(
				`SELECT * FROM commit_index
				WHERE repo = ? AND seq IN (${marks(part.length)})`,
				[repo, ...part],
			);
			for (const row of rows) commits.set(row.seq, commitOf(row));
		}
		return {
			state: "ready",
			changes: newest.flatMap((row) => {
				const commit = commits.get(row.seq);
				return commit ? [{ name: row.name, commit }] : [];
			}),
		};
	}

	async blame(
		repo: string,
		at: string | null,
		path: string,
		defaultBranch = "main",
	): Promise<Blame | { kind: "indexing" | "missing" }> {
		const resolved = await this.resolve(repo, at, defaultBranch);
		if (resolved.kind === "walk") {
			return this.walk(repo, (r) =>
				walkBlame(r, resolved.hash, path, defaultBranch),
			);
		}
		if (resolved.kind !== "indexed") return resolved;
		const history = await this.pathHistory(
			repo,
			at,
			path,
			"file",
			null,
			BLAME_VERSIONS,
			defaultBranch,
		);
		if ("kind" in history) return history;
		const versions: FileVersion[] = history.items.map((item) => ({
			commit: item.commit,
			status: item.status!,
			oid: item.newOid,
		}));
		const blame = await withRepo(this.artifacts, repo, (r) =>
			blameVersions(r, versions, "ready"),
		);
		return blame ?? { kind: "missing" };
	}

	async authors(
		repo: string,
	): Promise<{ email: string; name: string; commits: number }[]> {
		return this.query<{ email: string; name: string; commits: number }>(
			`SELECT author_email AS email, max(author_name) AS name,
			count(*) AS commits FROM commit_index WHERE repo = ?
			GROUP BY author_email ORDER BY commits DESC LIMIT 200`,
			[repo],
		);
	}

	private async walk<A>(
		repo: string,
		read: (r: GitRead) => Promise<A | null>,
	): Promise<A | { kind: "missing" }> {
		const value = await withRepo(this.artifacts, repo, read);
		return value ?? { kind: "missing" };
	}
}

function page<R extends CommitRow>(
	found: readonly R[],
	limit: number,
	view: (row: R) => PathChange,
): PathHistory {
	const items = found.slice(0, limit);
	return {
		state: "ready",
		items: items.map(view),
		next: found.length > limit ? cursorOf(items.at(-1)!.seq) : null,
	};
}
