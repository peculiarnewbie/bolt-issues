/** The public Issues API. No request, route, directory or Worker bindings. */
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import {
	addComment,
	deleteComment,
	editComment,
	listComments,
} from "./comments";
import { addCriterion, removeCriterion, updateCriterion } from "./criteria";
import {
	getIssue,
	listIssueHistory,
	listIssues,
	listTeams,
	type ListIssuesInput,
} from "./issue-reads";
import {
	createIssue,
	createTeam,
	deleteIssue,
	updateIssue,
	type Author,
	type WriteContext,
} from "./issues";
import { createLabel, deleteLabel, listLabels, updateLabel } from "./labels";
import { claimIssue, expireLeases, nextIssue, releaseIssue } from "./leases";
import { linkIssue, unlinkIssue } from "./links";
import { withMutation } from "./receipts";
import { Problem } from "./problem";
import { createState, deleteState, statesOfTeam, updateState } from "./states";
import { pullTeam, type PullOptions } from "./sync";
import { getView, saveView } from "./views";

export type { Author, IssueInput, IssuePatch, Written } from "./issues";
export type {
	HistoryPage,
	IssueDetail,
	IssueSummary,
	ListIssuesInput,
	TeamSummary,
} from "./issue-reads";
export { LeaseHeld, type Leased } from "./leases";
export { Problem } from "./problem";

export type IssuePermission = "issues.read" | "issues.write" | "teams.admin";

export type IssueHost = {
	db: D1Database | DrizzleD1Database;
	/** Grants apply to this entire database. Checked on every call. */
	authorize(
		actor: Readonly<Author>,
		permission: IssuePermission,
	): boolean | Promise<boolean>;
	/** Best-effort cache invalidation after commit. Use waitUntil for background work. */
	onWrite?(team: string, version: number): void;
	now?: () => Date;
	describe?: PullOptions["describe"];
};

export function createIssues(host: IssueHost) {
	const db = "prepare" in host.db ? drizzle(host.db) : host.db;
	const now = host.now ?? (() => new Date());

	// A notification failure cannot undo a committed change. The next pull
	// will catch up even if there is no listener or it fails.
	const onWrite = (team: string, version: number) => {
		if (!host.onWrite) return;
		const failed = (error: unknown) =>
			console.error(
				`Notifying ${team} at version ${version} failed`,
				error,
			);
		try {
			Promise.resolve(host.onWrite(team, version)).catch(failed);
		} catch (error) {
			failed(error);
		}
	};

	function forActor(
		identity: Author,
		options: { mutationId?: string | null } = {},
	) {
		const author = Object.freeze({ ...identity });
		const ctx = { db, author, onWrite, now };
		const can = (permission: IssuePermission) =>
			host.authorize(author, permission);

		function checked<Args extends unknown[], Result>(
			operation: string | null,
			permission: IssuePermission,
			run: (context: WriteContext, ...args: Args) => Promise<Result>,
		) {
			return async (...args: Args) => {
				if ((await can(permission)) !== true) {
					throw new Problem(
						403,
						`This needs the ${permission} permission. Ask the host for access.`,
					);
				}
				if (!operation || options.mutationId == null)
					return run(ctx, ...args);
				return withMutation(
					db,
					author,
					options.mutationId,
					operation,
					args,
					(receipt) => run({ ...ctx, receipt }, ...args),
					now(),
				);
			};
		}

		return {
			listTeams: checked(
				null,
				"issues.read",
				(_, input?: { overview?: boolean | undefined }) =>
					listTeams(db, author.userId, input?.overview),
			),
			createTeam: checked("createTeam", "teams.admin", createTeam),
			listIssues: checked(
				null,
				"issues.read",
				(_, input?: ListIssuesInput) =>
					listIssues(db, input, now().toISOString()),
			),
			getIssue: checked(null, "issues.read", (_, key: string) =>
				getIssue(db, key, now().toISOString()),
			),
			listIssueHistory: checked(
				null,
				"issues.read",
				(_, key: string, before?: string) =>
					listIssueHistory(db, key, before),
			),
			createIssue: checked("createIssue", "issues.write", createIssue),
			updateIssue: checked("updateIssue", "issues.write", updateIssue),
			deleteIssue: checked("deleteIssue", "issues.write", deleteIssue),
			claimIssue: checked("claimIssue", "issues.write", claimIssue),
			nextIssue: checked("nextIssue", "issues.write", nextIssue),
			releaseIssue: checked(
				"releaseIssue",
				"issues.write",
				async (
					context,
					key: string,
					input: { stateId?: string } = {},
				) =>
					releaseIssue(context, key, {
						...input,
						force: (await can("teams.admin")) === true,
					}),
			),
			expireLeases: checked(null, "teams.admin", expireLeases),
			listComments: checked(null, "issues.read", (_, key: string) =>
				listComments(db, key),
			),
			addComment: checked("addComment", "issues.write", addComment),
			editComment: checked("editComment", "issues.write", editComment),
			deleteComment: checked(
				"deleteComment",
				"issues.write",
				deleteComment,
			),
			addCriterion: checked("addCriterion", "issues.write", addCriterion),
			updateCriterion: checked(
				"updateCriterion",
				"issues.write",
				updateCriterion,
			),
			removeCriterion: checked(
				"removeCriterion",
				"issues.write",
				removeCriterion,
			),
			linkIssue: checked("linkIssue", "issues.write", linkIssue),
			unlinkIssue: checked("unlinkIssue", "issues.write", unlinkIssue),
			listLabels: checked(null, "issues.read", (_, team: string) =>
				listLabels(db, team),
			),
			createLabel: checked("createLabel", "issues.write", createLabel),
			updateLabel: checked("updateLabel", "issues.write", updateLabel),
			deleteLabel: checked("deleteLabel", "teams.admin", deleteLabel),
			listStates: checked(null, "issues.read", (_, team: string) =>
				statesOfTeam(db, team),
			),
			createState: checked("createState", "teams.admin", createState),
			updateState: checked("updateState", "teams.admin", updateState),
			deleteState: checked("deleteState", "teams.admin", deleteState),
			getView: checked(null, "issues.read", (_, team: string) =>
				getView(db, author.userId, team),
			),
			saveView: checked("saveView", "issues.read", saveView),
			pullTeam: checked(
				null,
				"issues.read",
				(
					_,
					team: string,
					since: number | null = null,
					snapshotAfter?: number,
				) =>
					pullTeam(db, team.toUpperCase(), since, {
						snapshotAfter,
						now: now().toISOString(),
						...(host.describe && { describe: host.describe }),
					}),
			),
		};
	}
	return { forActor };
}

export type Issues = ReturnType<ReturnType<typeof createIssues>["forActor"]>;
