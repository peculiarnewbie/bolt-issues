// Pull requests from the first push to the merge, on a Worker with Git
// hosting alone: real Git on one side, the built Worker on the other.
import assert from "node:assert/strict";
import { checkout, tokenFor } from "./apps.mjs";

const web = "/api/v1/repos/web";

export async function checkGit({ call, login, base }) {
	await login();
	assert.deepEqual((await call("/api/v1/meta")).modules, ["git"]);
	await call("/api/v1/teams", { status: 404 });
	const { cloneUrl } = await call("/api/v1/repos", { body: { name: "web" } });
	const token = await tokenFor(call, ["repos.read", "repos.write"]);
	const clone = await checkout(cloneUrl, token);
	const { git } = clone;
	const commit = async (from, files, message) => {
		await git("checkout", "-q", from);
		for (const [path, text] of Object.entries(files))
			await Bun.write(`${clone.dir}/${path}`, text);
		await git("add", "-A");
		await git("commit", "-q", "-m", message);
		return git("rev-parse", "HEAD");
	};
	const open = async (title, from, files) => {
		const { number } = await call(`${web}/pulls`, { body: { title } });
		const head = await commit(from, files, title);
		await git("push", "-q", "origin", `HEAD:refs/pr/${number}/head`);
		return { path: `${web}/pulls/${number}`, number, head };
	};
	const merge = (pr, options = {}) =>
		call(`${pr.path}/merge`, { body: { head: pr.head }, ...options });
	try {
		const start = await clone.push(
			{ "README.md": "Web\n", "src/a.js": "1\n", "src/b.js": "1\n" },
			"First",
		);
		await call(`${web}/settings`, {
			method: "PATCH",
			body: { requiredApprovals: 0, requiredChecks: ["ci/test"] },
		});
		const one = await open("Change a", start, { "src/a.js": "2\n" });
		const two = await open("Change b", start, {
			"src/b.js": "2\n",
			"src/new/c.js": "1\n",
		});
		const clash = await open("Change a too", start, { "src/a.js": "3\n" });

		await merge(one, { status: 409 });
		// The session opened these, so its word on them doesn't count.
		const passing = { context: "ci/test", state: "passing" };
		const checks = `${web}/commits/${one.head}/checks`;
		await call(checks, { body: passing, status: 403 });
		const report = async (scopes) => {
			const ci = await tokenFor(call, scopes);
			const response = await fetch(new URL(checks, await base()), {
				method: "POST",
				headers: {
					authorization: `Bearer ${ci}`,
					"content-type": "application/json",
				},
				body: JSON.stringify(passing),
			});
			return response.status;
		};
		// She made the repository, so any token of hers is a maintainer's.
		assert.equal(await report(["repos.read"]), 403);
		assert.equal(await report(["repos.read", "repos.write"]), 200);
		await merge({ ...one, head: start }, { status: 409 });

		const merged = await merge(one);
		assert.equal(merged.status, "merged");
		assert.deepEqual(await merge(one), merged);
		await call(`${web}/settings`, {
			method: "PATCH",
			body: { requiredChecks: [] },
		});
		// main has moved, so this one is a real merge of two sides.
		const second = await merge(two);
		await merge(clash, { status: 409 });

		await git("fetch", "-q", "origin", "main");
		await git("checkout", "-q", "FETCH_HEAD");
		assert.equal(await git("rev-parse", "HEAD"), second.mergeCommit);
		assert.equal(
			await git("log", "-1", "--format=%P %an <%ae> %s"),
			`${merged.mergeCommit} ${two.head} Jane <jane@example.com> Change b (#2)`,
		);
		assert.equal(await git("show", "HEAD:src/a.js"), "2");
		assert.equal(await git("show", "HEAD:src/b.js"), "2");
		assert.equal(await git("show", "HEAD:src/new/c.js"), "1");
		await git("fsck", "--strict");

		// Solving the conflict in Git and pushing main closes it as merged.
		await git("merge", "-q", "-X", "theirs", "-m", "By hand", clash.head);
		await git("push", "-q", "origin", "HEAD:refs/heads/main");
		const byHand = await call(clash.path);
		assert.equal(byHand.status, "merged");
		assert.equal(byHand.mergeCommit, await git("rev-parse", "HEAD"));
	} finally {
		await clone.close();
	}
	console.log("Pull requests merge, conflict and merge by hand, Git alone.");
}
