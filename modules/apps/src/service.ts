import { and, asc, eq, isNull, lt } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import {
	commit,
	conflict,
	newId,
	notFound,
	Problem,
	users,
	type CodeActor,
	type CodeStore,
	type Receipt,
	type StoredCommit,
} from "@bolt-issues/core";
import { apps, appSessions } from "./apps-sql";
import { APP_BASE_PATH } from "./paths";
import type { AppRunnerStub, LogLine } from "./runner-types";
import { snapshotOf, type SnapshotStore } from "./snapshot";

type AppRow = typeof apps.$inferSelect;
export const LIVE = "live";
const HOUR = 3_600_000;
/** A person's tab lives through a working day; a token's address is brief. */
const SESSION_MS = { session: 12 * HOUR, token: HOUR };

export type AppActor = CodeActor & { kind: "session" | "token" };

/** What one opening of an app may see, and who opened it. */
export type AppSession = {
	appId: string;
	name: string;
	data: string;
	commit: string;
	tree: string;
	user: { id: string; name: string; email: string; role: string };
	expiresAt: string;
};

const view = (row: AppRow) => ({
	name: row.name,
	title: row.title,
	pinned: row.pinnedCommit
		? { commit: row.pinnedCommit, by: row.pinnedBy!, at: row.pinnedAt! }
		: null,
	createdBy: row.createdBy,
	createdAt: row.createdAt,
});

const digest = async (secret: string) =>
	[
		...new Uint8Array(
			await crypto.subtle.digest(
				"SHA-256",
				new TextEncoder().encode(secret),
			),
		),
	]
		.map((byte) => byte.toString(16).padStart(2, "0"))
		.join("");

export class AppService {
	readonly #db: DrizzleD1Database;
	readonly #store: SnapshotStore;
	readonly #code: CodeStore;
	readonly #runner: (appId: string) => AppRunnerStub;
	readonly #now: () => Date;

	constructor(deps: {
		db: DrizzleD1Database;
		bucket: R2Bucket;
		code: CodeStore;
		runner: (appId: string) => AppRunnerStub;
		now?: () => Date;
	}) {
		this.#db = deps.db;
		this.#store = { bucket: deps.bucket, code: deps.code };
		this.#code = deps.code;
		this.#runner = deps.runner;
		this.#now = deps.now ?? (() => new Date());
	}

	async list() {
		const rows = await this.#db
			.select()
			.from(apps)
			.orderBy(asc(apps.title), asc(apps.name));
		return rows.map(view);
	}

	async #app(name: string): Promise<AppRow> {
		const [row] = await this.#db
			.select()
			.from(apps)
			.where(eq(apps.name, name));
		if (!row)
			throw notFound(
				`There's no app called ${name}. listApps names them all.`,
			);
		return row;
	}

	/** The commit named, or null. Branch names and full commit ids work. */
	async #commit(
		repo: string,
		from: string | null,
	): Promise<StoredCommit | null> {
		const [found] = await this.#code.read(repo, (reader) =>
			reader.commits(from, 1),
		);
		return found ?? null;
	}

	async #found(repo: string, from: string) {
		const found = await this.#commit(repo, from);
		if (!found)
			throw notFound(
				`${repo} has no commit or branch called ${from}. Push it first.`,
			);
		return found;
	}

	/** An app with what's live, and what's wrong with it when something is. */
	async get(actor: AppActor, name: string) {
		const row = await this.#app(name);
		const [live, canManage] = await Promise.all([
			this.#commit(name, row.pinnedCommit),
			this.#mayManage(actor, name),
		]);
		const problems = live
			? (await snapshotOf(this.#store, name, live.tree)).problems
			: [];
		return {
			...view(row),
			live: live && listed(live),
			problems,
			canManage,
		};
	}

	async #mayManage(actor: AppActor, name: string) {
		return (
			actor.permissions.has("apps.write") &&
			(await this.#code.maintains(actor, name))
		);
	}

	async #manage(actor: AppActor, name: string) {
		const row = await this.#app(name);
		if (!(await this.#code.maintains(actor, name)))
			throw new Problem(
				403,
				`Only people who maintain the ${name} repository change its app. Ask one of them, or an admin. A token needs repos.write for it as well.`,
			);
		return row;
	}

	async create(
		actor: AppActor,
		input: { name: string; title?: string; existingRepo?: boolean },
		receipt?: Receipt,
	) {
		const { name } = input;
		const [taken] = await this.#db
			.select({ id: apps.id })
			.from(apps)
			.where(eq(apps.name, name));
		if (taken) throw conflict(`There's already an app called ${name}.`);
		if (input.existingRepo) {
			if (!(await this.#code.maintains(actor, name)))
				throw new Problem(
					403,
					`Only people who maintain ${name} can make it an app. Ask one of them, or an admin.`,
				);
		}
		const title = input.title?.trim() || titleOf(name);
		if (!input.existingRepo) await this.#code.create(actor, name, title);
		const row: AppRow = {
			id: newId(),
			name,
			title,
			pinnedCommit: null,
			pinnedBy: null,
			pinnedAt: null,
			createdBy: actor.userId,
			createdAt: this.#now().toISOString(),
		};
		const result = view(row);
		await commit(
			this.#db,
			receipt,
			[this.#db.insert(apps).values(row)],
			result,
		);
		return result;
	}

	/** Renames it, holds one commit live, or (null) follows the branch again. */
	async update(
		actor: AppActor,
		name: string,
		patch: { title?: string; pinnedCommit?: string | null },
		receipt?: Receipt,
	) {
		const row = { ...(await this.#manage(actor, name)) };
		if (patch.title?.trim()) row.title = patch.title.trim();
		if (patch.pinnedCommit !== undefined) {
			if (patch.pinnedCommit !== null) {
				const found = await this.#found(name, patch.pinnedCommit);
				const { problems } = await snapshotOf(
					this.#store,
					name,
					found.tree,
				);
				if (problems.length)
					throw conflict(
						`That commit can't go live: ${problems.join(" ")}`,
					);
			}
			row.pinnedCommit = patch.pinnedCommit;
			row.pinnedBy = actor.userId;
			row.pinnedAt = this.#now().toISOString();
		}
		const result = view(row);
		const { title, pinnedCommit, pinnedBy, pinnedAt } = row;
		await commit(
			this.#db,
			receipt,
			[
				this.#db
					.update(apps)
					.set({ title, pinnedCommit, pinnedBy, pinnedAt })
					.where(eq(apps.id, row.id)),
			],
			result,
		);
		return result;
	}

	/** Takes the app and everything it saved. Its repository stays. */
	async delete(actor: AppActor, name: string, receipt?: Receipt) {
		const row = await this.#manage(actor, name);
		const result = { deleted: name };
		await commit(
			this.#db,
			receipt,
			[
				this.#db
					.delete(appSessions)
					.where(eq(appSessions.appId, row.id)),
				this.#db.delete(apps).where(eq(apps.id, row.id)),
			],
			result,
		);
		await this.#runner(row.id).remove(row.id);
		return result;
	}

	/** Commits, newest first. Each is a version that can be opened. */
	async versions(name: string, from: string | null, limit: number) {
		const row = await this.#app(name);
		const [found, live] = await Promise.all([
			this.#code.read(name, (reader) => reader.commits(from, limit + 1)),
			this.#commit(name, row.pinnedCommit),
		]);
		if (from && !found.length) await this.#found(name, from);
		return {
			versions: found.slice(0, limit).map((entry) => ({
				...listed(entry),
				live: entry.hash === live?.hash,
			})),
			next: found[limit]?.hash ?? null,
		};
	}

	/**
	 * Starts a session: an address that shows the app to whoever asked, with
	 * no cookies, until it ends. Without `at` it's the live app and its data.
	 * Any other version has data of its own.
	 */
	async open(
		origin: string,
		actor: AppActor,
		name: string,
		at: string | null,
	) {
		const row = await this.#app(name);
		const found =
			at === null
				? await this.#commit(name, row.pinnedCommit)
				: await this.#found(name, at);
		if (!found)
			return {
				url: null,
				expiresAt: null,
				commit: null,
				problems: [
					"Nothing is pushed yet. Push public/index.html to the default branch.",
				],
			};
		const { problems, server } = await snapshotOf(
			this.#store,
			name,
			found.tree,
		);
		if (problems.length)
			return { url: null, expiresAt: null, commit: found.hash, problems };

		const data = at === null ? LIVE : found.hash;
		await this.#runner(row.id).open({
			app: { id: row.id, name },
			data,
			server,
		});
		const now = this.#now();
		const secret = btoa(
			String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))),
		)
			.replaceAll("+", "-")
			.replaceAll("/", "_");
		const expiresAt = new Date(
			now.getTime() + SESSION_MS[actor.kind],
		).toISOString();
		await this.#db.batch([
			this.#db
				.delete(appSessions)
				.where(lt(appSessions.expiresAt, now.toISOString())),
			this.#db.insert(appSessions).values({
				id: await digest(secret),
				appId: row.id,
				data,
				commit: found.hash,
				tree: found.tree,
				userId: actor.userId,
				expiresAt,
			}),
		]);
		return {
			url: `${origin}${APP_BASE_PATH}${secret}/`,
			expiresAt,
			commit: found.hash,
			problems,
		};
	}

	/** The session an address belongs to, while it and its person last. */
	async session(secret: string): Promise<AppSession | null> {
		const [row] = await this.#db
			.select({
				session: appSessions,
				name: apps.name,
				user: {
					id: users.id,
					name: users.name,
					email: users.email,
					role: users.role,
				},
			})
			.from(appSessions)
			.innerJoin(apps, eq(apps.id, appSessions.appId))
			.innerJoin(users, eq(users.id, appSessions.userId))
			.where(
				and(
					eq(appSessions.id, await digest(secret)),
					isNull(users.disabledAt),
				),
			);
		if (!row || row.session.expiresAt <= this.#now().toISOString())
			return null;
		const { appId, data, commit, tree, expiresAt } = row.session;
		return {
			appId,
			name: row.name,
			data,
			commit,
			tree,
			user: row.user,
			expiresAt,
		};
	}

	/** What the app's server printed and threw, newest last. */
	async logs(name: string, at: string | null): Promise<LogLine[]> {
		const row = await this.#app(name);
		const data = at === null ? LIVE : (await this.#found(name, at)).hash;
		return this.#runner(row.id).logs(data);
	}
}

const listed = ({ tree: _tree, ...entry }: StoredCommit) => entry;

/** `team-lunch` reads as "Team lunch" until someone names it. */
const titleOf = (name: string) =>
	name[0]!.toUpperCase() + name.slice(1).replaceAll("-", " ");
