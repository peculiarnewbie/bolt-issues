import { describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/d1";
import {
	appendEvent,
	drain,
	events,
	migrate,
	sharedMigrations,
} from "@bolt-issues/core";
import { testD1 } from "@bolt-issues/core/testing";
import { GIT_PERMISSIONS, permissionsFor } from "@bolt-issues/api";
import {
	gitMigrations,
	GitService,
	handleGitArtifacts,
	gitTarget,
	handleGitProxy,
	parseReceivePackCommands,
	parseRefAdvertisement,
	prPushTokens,
	refusal,
	type GitActor,
} from "../src/index";
import { MockArtifactsBinding } from "./mock-artifacts";

const actor = (
	userId: string,
	role: "viewer" | "member" | "admin",
	credentialId = `sess:${userId}`,
	via = "web",
): GitActor => ({
	userId,
	credentialId,
	via,
	permissions: permissionsFor(GIT_PERMISSIONS, role),
});

const admin = actor("u-admin", "admin", "sess:admin");
const jane = actor("u-jane", "member", "sess:jane");
const sam = actor("u-sam", "member", "sess:sam");
const viewer = actor("u-viewer", "viewer", "sess:viewer");

async function setup() {
	const d1 = testD1();
	await migrate(d1, [...sharedMigrations, ...gitMigrations]);
	const db = drizzle(d1);
	const artifacts = new MockArtifactsBinding();
	const service = new GitService({ db, d1, artifacts });
	return { d1, db, artifacts, service };
}

const pkt = (line: string) =>
	`${(line.length + 4).toString(16).padStart(4, "0")}${line}`;

/** One Git request, as `git` sends it, from an already known caller. */
const sendGit = (
	git: GitService,
	body: string,
	options: {
		caller: GitActor | { pushToken: string };
		fetch: (request: Request) => Promise<Response>;
		service?: string;
		headers?: Record<string, string>;
	},
) => {
	const name = options.service ?? "git-receive-pack";
	const url = `https://git.example/api/git/web.git/${name}`;
	return handleGitProxy(
		new Request(url, {
			method: "POST",
			headers: {
				authorization: `Basic ${btoa("git:secret")}`,
				"content-type": `application/x-${name}-request`,
				...options.headers,
			},
			body,
		}),
		gitTarget(new URL(url).pathname)!,
		{
			open: ({ repo, mode }) => git.openGit(repo, mode, options.caller),
			complete: (input) => git.completePush(input),
			fetch: options.fetch,
		},
	);
};

describe("repositories, settings, and contributors", () => {
	test("creates repos, validates names, manages settings and contributors", async () => {
		const { service, artifacts } = await setup();

		const created = await service.createRepo(admin, {
			name: "web",
			description: "ACME web app",
		});
		expect(created).toMatchObject({
			name: "web",
			description: "ACME web app",
			defaultBranch: "main",
			access: "maintainer",
			openPrs: 0,
			requiredChecks: [],
			requiredApprovals: 1,
		});

		await expect(
			service.createRepo(admin, { name: "web" }),
		).rejects.toMatchObject({ status: 409 });

		await expect(
			service.createRepo(admin, { name: "web-pr-1" }),
		).rejects.toMatchObject({ status: 422 });

		const tip = artifacts
			.repo("web")
			.commit({ "README.md": "# ACME Web\n" }, "Initial commit");
		const listed = await service.listRepos(viewer);
		expect(listed.repos).toHaveLength(1);
		expect(listed.repos[0]).toMatchObject({
			name: "web",
			mainCommit: tip,
			access: "reader",
		});

		const updatedSettings = await service.updateRepoSettings(admin, "web", {
			requiredChecks: ["verify", "lint", "verify"],
			requiredApprovals: 2,
		});
		expect(updatedSettings).toMatchObject({
			repo: "web",
			requiredChecks: ["verify", "lint"],
			requiredApprovals: 2,
			updatedBy: admin.userId,
		});

		await service.addContributor(admin, "web", {
			userId: jane.userId,
			role: "writer",
		});
		await service.addContributor(admin, "web", {
			userId: sam.userId,
			role: "maintainer",
		});
		// Adding again without role preserves existing role
		const kept = await service.addContributor(admin, "web", {
			userId: sam.userId,
		});
		expect(kept.role).toBe("maintainer");

		const contributors = await service.listContributors("web");
		expect(
			contributors.contributors.map((c) => [c.userId, c.role]),
		).toEqual([
			[admin.userId, "maintainer"],
			[jane.userId, "writer"],
			[sam.userId, "maintainer"],
		]);

		expect(await service.removeContributor("web", jane.userId)).toEqual({
			removed: true,
		});
		expect(await service.removeContributor("web", jane.userId)).toEqual({
			removed: false,
		});
	});
});

describe("code browsing, commit index, and blame", () => {
	test("browses tree/file/refs/commits, indexes D1, filters by path/author, computes last-changes and blame", async () => {
		const { service, artifacts } = await setup();
		await service.createRepo(admin, { name: "web" });
		const repo = artifacts.repo("web");

		const c1 = repo.commit(
			{
				"README.md": "# ACME\n",
				"src/app.ts": "line 1\nline 2\nline 3\n",
				"assets/bin.dat": new Uint8Array([0, 1, 2, 3]),
			},
			"Initial commit",
			{
				author: { name: "Jane", email: "jane@example.com" },
				authoredAt: 1_700_000_000,
			},
		);
		const c2 = repo.commit(
			{
				"README.md": "# ACME\n",
				"src/app.ts": "line 1\nline 2 edited\nline 3\nline 4\n",
				"src/util.ts": "export const ok = true;\n",
				"assets/bin.dat": new Uint8Array([0, 1, 2, 3]),
			},
			"Edit app and add util",
			{
				author: { name: "Sam", email: "sam@example.com" },
				authoredAt: 1_700_001_000,
			},
		);
		repo.tag("v1.0.0", c2);

		// Tree & file reads
		const rootTree = await service.getTree("web");
		expect(rootTree.commit).toBe(c2);
		expect(rootTree.items.map((i) => [i.name, i.kind])).toEqual([
			["assets", "directory"],
			["src", "directory"],
			["README.md", "file"],
		]);

		const appFile = await service.getFile("web", "src/app.ts");
		expect(appFile.text).toBe("line 1\nline 2 edited\nline 3\nline 4\n");
		expect(appFile.binary).toBe(false);

		const binFile = await service.getFile("web", "assets/bin.dat");
		expect(binFile.binary).toBe(true);
		expect(binFile.text).toBeNull();

		// Refs
		const refs = await service.getRefs("web");
		expect(refs.defaultBranch).toBe("main");
		expect(refs.branches).toEqual([{ name: "main", hash: c2 }]);
		expect(refs.tags).toEqual([{ name: "v1.0.0", hash: c2 }]);

		// Commit detail
		const detail = await service.getCommit("web", c2);
		expect(detail.parent).toBe(c1);
		expect(detail.files.map((f) => [f.path, f.status])).toEqual([
			["src/app.ts", "modified"],
			["src/util.ts", "added"],
		]);

		// Before indexing, changes reports "indexing"
		expect((await service.listChanges("web", {})).state).toBe("indexing");

		// Index commits into D1
		const indexed = await service.indexCommits("web");
		expect(indexed).toEqual({ indexed: 2, pending: 0 });

		// Commits log now carries indexed file stats
		const log = await service.listCommits("web");
		expect(log.items.map((c) => c.hash)).toEqual([c2, c1]);
		expect(log.stats[c2]).toEqual({ added: 1, modified: 1, deleted: 0 });

		// Path history & author filtering
		const appHistory = await service.listChanges("web", {
			path: "src/app.ts",
			kind: "file",
		});
		expect(appHistory.state).toBe("ready");
		expect(appHistory.items.map((i) => [i.commit.hash, i.status])).toEqual([
			[c2, "modified"],
			[c1, "added"],
		]);

		const byJane = await service.listChanges("web", {
			authors: ["jane@example.com"],
		});
		expect(byJane.items.map((i) => i.commit.hash)).toEqual([c1]);

		const excludeJane = await service.listChanges("web", {
			excludeAuthors: ["jane@example.com"],
		});
		expect(excludeJane.items.map((i) => i.commit.hash)).toEqual([c2]);

		const authors = await service.listAuthors("web");
		expect(authors.authors).toHaveLength(2);

		// Last changes per directory
		const lastRoot = await service.getLastChanges("web", undefined, "");
		expect(lastRoot.state).toBe("ready");
		const byName = new Map(
			lastRoot.changes.map((c) => [c.name, c.commit.hash]),
		);
		expect(byName.get("README.md")).toBe(c1);
		expect(byName.get("src")).toBe(c2);

		// Blame attributes line 1 & 3 to c1, line 2 & 4 to c2
		const blame = await service.getBlame("web", "src/app.ts");
		expect(blame.state).toBe("ready");
		expect(blame.ranges).toEqual([
			{ start: 1, count: 1, commit: c1 },
			{ start: 2, count: 1, commit: c2 },
			{ start: 3, count: 1, commit: c1 },
			{ start: 4, count: 1, commit: c2 },
		]);
	});
});

describe("pull requests, head-pinned reviews, self-approval, readiness, and inbox", () => {
	test("enforces PR lifecycle, head-pinned reviews, self-approval prevention, and readiness blockers", async () => {
		const { service, artifacts, db } = await setup();
		await service.createRepo(admin, { name: "web" });
		await service.updateRepoSettings(admin, "web", {
			requiredChecks: ["verify"],
			requiredApprovals: 1,
		});
		await service.addContributor(admin, "web", {
			userId: jane.userId,
			role: "writer",
		});
		await service.addContributor(admin, "web", {
			userId: sam.userId,
			role: "maintainer",
		});

		const repo = artifacts.repo("web");
		const base = repo.commit({ "a.txt": "base\n" }, "Base commit");

		// Open draft PR as Jane
		const pr = await service.createPullRequest(jane, "web", {
			title: "Add feature",
			body: "Fixes WEB-1",
			draft: true,
		});
		expect(pr).toMatchObject({
			repo: "web",
			number: 1,
			baseCommit: base,
			ref: "refs/pr/1/head",
			status: "open",
			draft: true,
			head: null,
		});

		// Empty draft PR readiness blockers
		const r0 = await service.getPrReadiness("web", 1);
		expect(r0.state).toBe("blocked");
		expect(r0.reasons.map((r) => r.reason)).toEqual([
			"draft",
			"empty",
			"checks-pending",
			"needs-approval",
		]);

		// Mark ready
		const readyPr = await service.updatePullRequest(jane, "web", 1, {
			draft: false,
		});
		expect(readyPr.draft).toBe(false);

		// Push commit to refs/pr/1/head
		const head1 = repo.commit(
			{ "a.txt": "base\nupdated\n", "b.txt": "new\n" },
			"Feature commit",
			{ ref: "refs/pr/1/head", parents: [base] },
		);

		// PR diff & file
		const changes = await service.getPrChanges("web", 1);
		expect(changes.head).toBe(head1);
		expect(changes.commits.map((c) => c.hash)).toEqual([head1]);
		expect(changes.files.map((f) => [f.path, f.status])).toEqual([
			["a.txt", "modified"],
			["b.txt", "added"],
		]);
		const fileDiff = await service.getPrFile("web", 1, "a.txt");
		expect(fileDiff).toMatchObject({
			path: "a.txt",
			oldText: "base\n",
			newText: "base\nupdated\n",
		});

		// Comments
		const comment = await service.addPrComment(
			sam,
			"web",
			1,
			"Looks promising",
		);
		expect(comment.body).toBe("Looks promising");
		expect((await service.listPrComments("web", 1)).comments).toHaveLength(
			1,
		);

		// Writer cannot review
		await expect(
			service.submitPrReview(jane, "web", 1, {
				verdict: "approve",
				head: head1,
			}),
		).rejects.toMatchObject({ status: 403 });

		// Stale head rejected
		await expect(
			service.submitPrReview(sam, "web", 1, {
				verdict: "approve",
				head: "b".repeat(40),
			}),
		).rejects.toMatchObject({ status: 409 });

		// Self-approval: admin opens PR #2 and cannot approve from same session,
		// but CAN approve from a second session
		const pr2 = await service.createPullRequest(admin, "web", {
			title: "Admin PR",
		});
		const head2 = repo.commit({ "c.txt": "c\n" }, "Admin commit", {
			ref: pr2.ref,
			parents: [base],
		});
		await expect(
			service.submitPrReview(admin, "web", 2, {
				verdict: "approve",
				head: head2,
			}),
		).rejects.toMatchObject({ status: 403 });

		const adminSecondSession = actor("u-admin", "admin", "sess:admin-2");
		const rev2 = await service.submitPrReview(
			adminSecondSession,
			"web",
			2,
			{
				verdict: "approve",
				head: head2,
				body: "Reviewed from clean session",
			},
		);
		expect(rev2.current).toBe(true);

		// If adminSecondSession later mints a write push token for PR #2,
		// its approval immediately stops counting in readiness!
		await service.createPrCredential(
			adminSecondSession,
			"web",
			2,
			"write",
			"https://git.example",
		);
		const r2AfterPushCred = await service.getPrReadiness("web", 2);
		expect(r2AfterPushCred.approvals).toBe(0);
		expect(r2AfterPushCred.reasons.map((r) => r.reason)).toContain(
			"needs-approval",
		);

		// Request changes on PR #1 blocks until Sam approves
		await service.submitPrReview(sam, "web", 1, {
			verdict: "request-changes",
			head: head1,
			body: "Please add tests",
		});
		const r1ChangesReq = await service.getPrReadiness("web", 1);
		expect(r1ChangesReq.reasons.map((r) => r.reason)).toContain(
			"changes-requested",
		);

		// Sam approves PR #1
		await service.submitPrReview(sam, "web", 1, {
			verdict: "approve",
			head: head1,
		});

		// Deliver passing check via core event log consumer
		await db.batch([
			appendEvent(db, {
				id: "ci:check:1",
				source: "ci",
				kind: "check",
				subject: "git:web#1",
				payload: {
					sha: head1,
					name: "verify",
					state: "passing",
					url: "https://ci.example/runs/1",
				},
			}),
		]);
		// First drain initializes cursor at end; insert check event after cursor init
		await drain(db, { "git.checks": service.checkConsumer() });
		await db.batch([
			appendEvent(db, {
				id: "ci:check:2",
				source: "ci",
				kind: "check",
				subject: "git:web#1",
				payload: {
					sha: head1,
					name: "verify",
					state: "passing",
					url: "https://ci.example/runs/2",
				},
			}),
		]);
		await drain(db, { "git.checks": service.checkConsumer() });

		const r1Ready = await service.getPrReadiness("web", 1);
		expect(r1Ready).toMatchObject({
			state: "ready",
			head: head1,
			approvals: 1,
			requiredApprovals: 1,
			changesRequested: 0,
			reasons: [],
		});

		// RefProvider describes git:web#1
		const refProvider = service.refProvider();
		expect(refProvider.parse("git:web#1")).toBe("git:web#1");
		const described = await refProvider.describe(["git:web#1"]);
		expect(described).toHaveLength(1);
		expect(described[0]).toMatchObject({
			ref: "git:web#1",
			title: "Add feature",
			state: "open",
			checks: { state: "passing", passed: 1, total: 1 },
			review: { approvals: 1, required: 1, changesRequested: false },
		});

		// Inbox: Jane sees her authored PR #1 and reviewNeeded PR #2
		const janeInbox = await service.getPrInbox(jane);
		expect(janeInbox.authored.map((p) => p.number)).toEqual([1]);
		expect(janeInbox.reviewNeeded.map((p) => p.number)).toEqual([2]);

		// New push makes Sam's approval stale
		const head1b = repo.commit(
			{ "a.txt": "base\nupdated v2\n" },
			"Follow-up",
			{ ref: "refs/pr/1/head", parents: [head1] },
		);
		const r1Stale = await service.getPrReadiness("web", 1);
		expect(r1Stale.head).toBe(head1b);
		expect(r1Stale.approvals).toBe(0);
		const reviewsAfterPush = await service.listPrReviews("web", 1);
		expect(reviewsAfterPush.reviews.every((r) => !r.current)).toBe(true);

		// Close PR #1
		const closed = await service.closePullRequest(jane, "web", 1);
		expect(closed.status).toBe("closed");
		await expect(service.getPrReadiness("web", 1)).rejects.toMatchObject({
			status: 409,
		});

		// Events table received git PR events
		const logged = await db.select().from(events);
		expect(logged.map((e) => e.kind)).toContain("pr.opened");
		expect(logged.map((e) => e.kind)).toContain("pr.ready");
		expect(logged.map((e) => e.kind)).toContain("pr.pushed");
		expect(logged.map((e) => e.kind)).toContain("pr.closed");
	});
});

describe("Git address", () => {
	test("enforces refs/pr/<n>/head only, revokes Artifacts write token, and updates PR head", async () => {
		const { service, artifacts, db } = await setup();
		await service.createRepo(admin, { name: "web" });
		const repo = artifacts.repo("web");
		const base = repo.commit({ "README.md": "init\n" }, "Init");
		await service.createPullRequest(jane, "web", { title: "Scoped push" });

		const cred = await service.createPrCredential(
			jane,
			"web",
			1,
			"write",
			"https://git.example",
		);
		expect(cred.mode).toBe("write");
		expect(cred.remote).toBe("https://git.example/api/git/web.git");
		expect(cred.token.startsWith("bolt_pr_")).toBe(true);

		// Token is stored hashed only
		const [tokenRow] = await db.select().from(prPushTokens);
		expect(tokenRow!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
		expect(tokenRow!.tokenHash).not.toBe(cred.token);

		const newHead = "c".repeat(40);
		const forwarded: { url: string; auth: string | null }[] = [];
		const upstreamFetch = async (req: Request) => {
			forwarded.push({
				url: req.url,
				auth: req.headers.get("authorization"),
			});
			const report = `${pkt("unpack ok\n")}${pkt("ok refs/pr/1/head\n")}0000`;
			return new Response(report, {
				status: 200,
				headers: {
					"content-type": "application/x-git-receive-pack-result",
				},
			});
		};

		const sendPush = (commandLine: string, token = cred.token) =>
			sendGit(service, `${pkt(commandLine)}0000PACK_DATA`, {
				caller: { pushToken: token },
				fetch: upstreamFetch,
			});

		// Refusing push to main
		const mainPush = await sendPush(
			`${base} ${newHead} refs/heads/main\0report-status\n`,
		);
		// A report, not an HTTP error, so `git push` prints the reason.
		expect(mainPush.status).toBe(200);
		expect(await mainPush.text()).toContain(
			"ng refs/heads/main This pull request takes pushes to refs/pr/1/head only",
		);
		expect(forwarded).toHaveLength(0);
		expect(artifacts.activeTokens("web")).toHaveLength(0);

		// Refusing ref deletion
		const deletePush = await sendPush(
			`${base} ${"0".repeat(40)} refs/pr/1/head\0report-status\n`,
		);
		expect(await deletePush.text()).toContain("can't be deleted");

		// Refusing wrong token
		const badTok = await sendPush(
			`${"0".repeat(40)} ${newHead} refs/pr/1/head\0report-status\n`,
			"bolt_pr_" + "0".repeat(64),
		);
		expect(badTok.status).toBe(401);

		// Accepting push to refs/pr/1/head
		const okPush = await sendPush(
			`${"0".repeat(40)} ${newHead} refs/pr/1/head\0report-status\n`,
		);
		expect(okPush.status).toBe(200);
		expect(forwarded).toHaveLength(1);
		expect(forwarded[0]!.url).toBe(`${repo.remote}/git-receive-pack`);
		expect(forwarded[0]!.auth).toStartWith("Bearer art_v1_");
		// Artifacts write token was revoked in finally
		expect(artifacts.activeTokens("web")).toHaveLength(0);

		// PR head and timeline were updated
		const updatedPr = await service.getPullRequest("web", 1);
		expect(updatedPr.head).toBe(newHead);
		const prTimeline = await service.listPrEvents("web", 1);
		expect(prTimeline.events.map((e) => [e.kind, e.head])).toEqual([
			["opened", null],
			["pushed", newHead],
		]);
	});

	test("a person's token pushes what their access allows", async () => {
		const { service, artifacts } = await setup();
		await service.createRepo(admin, { name: "web" });
		const sent: string[] = [];
		const push = (caller: GitActor, ...lines: string[]) =>
			sendGit(service, `${lines.map(pkt).join("")}0000PACK_DATA`, {
				caller,
				fetch: async (req) => {
					sent.push(req.url);
					const ok = lines.map((line) =>
						pkt(`ok ${line.split(" ")[2]!.split("\0")[0]}\n`),
					);
					const report = `${pkt("unpack ok\n")}${ok.join("")}0000`;
					return new Response(`${pkt(`\x01${report}`)}0000`);
				},
			});
		const zero = "0".repeat(40);
		const a = "a".repeat(40);
		const b = "b".repeat(40);
		const caps = "\0report-status-v2 side-band-64k\n";
		const refused = async (answer: Promise<Response>, why: string) => {
			const { status, text } = await answer.then(async (r) => ({
				status: r.status,
				text: await r.text(),
			}));
			expect(text).toContain(why);
			// Before the push is read it's an HTTP error, after it a report.
			if (status !== 403) expect(text).toContain("ng refs/");
		};

		// A read-only token stays read-only, even on its owner's repository.
		const readOnly: GitActor = {
			...admin,
			permissions: new Set(["repos.read"]),
		};
		await refused(
			push(readOnly, `${zero} ${a} refs/heads/main${caps}`),
			"repos.write",
		);
		await refused(
			push(jane, `${zero} ${a} refs/heads/main${caps}`),
			"Only maintainers",
		);
		expect(sent).toHaveLength(0);

		// An empty repository takes its first commits directly.
		const first = await push(admin, `${zero} ${a} refs/heads/main${caps}`);
		expect(first.status).toBe(200);
		expect(sent).toEqual([
			`${artifacts.repo("web").remote}/git-receive-pack`,
		]);
		const base = artifacts.repo("web").commit({ "a.txt": "a\n" }, "Init");

		// After that the default branch follows its merge settings.
		await refused(
			push(admin, `${base} ${b} refs/heads/main${caps}`),
			"doesn't take direct pushes",
		);
		await refused(
			push(
				admin,
				`${zero} ${b} refs/heads/next${caps}`,
				`${base} ${b} refs/heads/main\n`,
			),
			"doesn't take direct pushes",
		);
		await service.updateRepoSettings(admin, "web", {
			requiredApprovals: 0,
		});
		expect(
			(await push(admin, `${base} ${b} refs/heads/main${caps}`)).status,
		).toBe(200);
		await refused(
			push(admin, `${base} ${zero} refs/heads/main${caps}`),
			"can't be deleted",
		);
		await refused(
			push(admin, `${zero} ${b} refs/hidden/x${caps}`),
			"can't be pushed",
		);

		// Pull requests take pushes from their author and maintainers.
		await service.createPullRequest(jane, "web", { title: "Change" });
		await refused(
			push(sam, `${zero} ${b} refs/pr/1/head${caps}`),
			"Only its author",
		);
		await refused(
			push(jane, `${zero} ${b} refs/pr/9/head${caps}`),
			"no pull request #9",
		);
		expect(
			(await push(jane, `${zero} ${b} refs/pr/1/head${caps}`)).status,
		).toBe(200);
		expect((await service.getPullRequest("web", 1)).head).toBe(b);
		expect(artifacts.activeTokens("web")).toHaveLength(0);

		// The credential that pushed can't approve.
		await service.addContributor(admin, "web", {
			userId: jane.userId,
			role: "maintainer",
		});
		await expect(
			service.submitPrReview(jane, "web", 1, {
				verdict: "approve",
				head: b,
			}),
		).rejects.toMatchObject({ status: 403 });
	});

	test("clones stream through with a read token, and a turned-off person's push credential stops", async () => {
		const { service, artifacts, d1 } = await setup();
		await service.createRepo(admin, { name: "web" });
		artifacts.repo("web").commit({ "a.txt": "a\n" }, "Init");
		let seen: Request | undefined;
		const fetch = async (req: Request) => {
			seen = req;
			return new Response("PACK", {
				headers: {
					"content-type": "application/x-git-upload-pack-result",
					"set-cookie": "no=1",
				},
			});
		};
		const clone = await sendGit(service, "0000", {
			caller: viewer,
			fetch,
			service: "git-upload-pack",
			headers: { "git-protocol": "version=2", cookie: "session=1" },
		});
		expect(await clone.text()).toBe("PACK");
		expect(clone.headers.get("set-cookie")).toBeNull();
		expect(seen!.headers.get("git-protocol")).toBe("version=2");
		expect(seen!.headers.get("cookie")).toBeNull();
		expect(seen!.headers.get("authorization")).toStartWith("Bearer art_");

		await service.createPullRequest(admin, "web", { title: "Change" });
		const { token } = await service.createPrCredential(
			admin,
			"web",
			1,
			"write",
			"https://git.example",
		);
		await service.openGit("web", "write", { pushToken: token });
		await d1
			.prepare(
				"INSERT INTO users (id, email, name, role, created_at, disabled_at) VALUES (?, 'a@example.com', 'A', 'admin', '', 'now')",
			)
			.bind(admin.userId)
			.run();
		await expect(
			service.openGit("web", "write", { pushToken: token }),
		).rejects.toMatchObject({ status: 401 });
	});

	test("parses pkt-lines and ref advertisements accurately", () => {
		const one = "1".repeat(40);
		const two = "2".repeat(40);
		const parsed = parseReceivePackCommands(
			new TextEncoder().encode(
				`${pkt(`${one} ${two} refs/pr/4/head\0report-status side-band-64k\n`)}0000`,
			),
		);
		expect(parsed).toEqual({
			status: "complete",
			commands: [{ old: one, new: two, ref: "refs/pr/4/head" }],
			capabilities: ["report-status", "side-band-64k"],
		});
		if (parsed.status === "complete") {
			expect(refusal(parsed.commands, "refs/pr/4/head")).toBeNull();
			expect(refusal(parsed.commands, "refs/pr/5/head")).toContain(
				"refs/pr/5/head only",
			);
		}

		const adv = `${pkt("# service=git-upload-pack\n")}0000${pkt(`${one} refs/heads/main\0multi_ack\n`)}${pkt(`${two} refs/pr/4/head\n`)}0000`;
		const map = parseRefAdvertisement(new TextEncoder().encode(adv));
		expect(map.get("refs/heads/main")).toBe(one);
		expect(map.get("refs/pr/4/head")).toBe(two);
	});
});

describe("@cloudflare/artifacts/server proxy", () => {
	test("serves read-only requests on default and _default namespaces and refuses writes", async () => {
		const { artifacts } = await setup();
		await artifacts.create("web", { description: "ACME web" });
		artifacts.repo("web").commit({ "README.md": "hello\n" }, "init");

		for (const ns of ["default", "_default"]) {
			const res = await handleGitArtifacts(
				new Request(
					`https://git.example/api/artifacts/namespaces/${ns}/repos`,
				),
				artifacts,
			);
			expect(res.status).toBe(200);
			const body = (await res.json()) as {
				success: boolean;
				result: { name: string }[];
			};
			expect(body.success).toBe(true);
			expect(body.result.map((r) => r.name)).toEqual(["web"]);
		}

		// Writes are rejected by read-only handleArtifacts with 405
		const post = await handleGitArtifacts(
			new Request(
				"https://git.example/api/artifacts/namespaces/default/repos",
				{
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ name: "other" }),
				},
			),
			artifacts,
		);
		expect(post.status).toBe(405);
	});
});
