// Drive production assets served by Miniflare using an installed Chromium.
import assert from "node:assert/strict";
import { chapters } from "../../web/src/site/chapters.ts";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { checkout, FILES, tokenFor } from "./apps.mjs";

async function launch() {
	const executablePath =
		process.env.CHROMIUM_PATH ??
		Bun.which("chromium") ??
		Bun.which("google-chrome");
	assert(
		executablePath,
		"Set CHROMIUM_PATH to the installed Chromium executable.",
	);
	return chromium.launch({ executablePath });
}

/** The app pages, the same in either web app (BOLT_UI). */
export async function checkAppPages(base, call) {
	const browser = await launch();
	let repo;
	try {
		const page = await browser.newPage({
			viewport: { width: 1100, height: 760 },
		});
		const errors = [];
		page.setDefaultTimeout(10000);
		page.on("pageerror", (error) => errors.push(error.message));
		page.on("dialog", (dialog) => dialog.accept());
		const main = page.locator("main");
		const see = (text) =>
			main.getByText(text).first().waitFor({ state: "visible" });
		const shot = async (name) => {
			if (process.env.SCREENSHOTS)
				await page.screenshot({
					path: join(process.env.SCREENSHOTS, name + ".png"),
				});
		};
		await page.goto(base.href + "sign-in");
		await page.evaluate(() =>
			fetch("/api/auth/local", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					email: "jane@example.com",
					name: "Jane",
				}),
			}),
		);

		await page.goto(base.href + "apps");
		await see("No apps yet");
		await page.getByRole("button", { name: "New app" }).click();
		await page.getByLabel("Title").fill("Team lunch");
		assert.equal(
			await page.getByLabel("Name", { exact: true }).inputValue(),
			"team-lunch",
		);
		await page.getByRole("button", { name: "Create app" }).click();
		await see("Push to make it live");
		await see("/api/git/team-lunch.git");
		await shot("app-start");

		const token = await tokenFor(call, ["repos.read", "repos.write"]);
		repo = await checkout(base.href + "api/git/team-lunch.git", token);
		await call("/media/web/dot.svg", {
			method: "PUT",
			raw: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>',
		});
		await repo.push(
			{
				...FILES,
				"public/escape.js": ESCAPE,
				"public/index.html":
					FILES["public/index.html"] +
					'<pre id="escape"></pre><script src="./escape.js"></script>',
			},
			"First version",
		);
		await page.getByRole("button", { name: "I've pushed" }).click();
		const app = page.frameLocator("iframe.app-frame");
		await app.getByText("Hello Jane").waitFor();
		assert.equal(
			await app
				.locator("h1")
				.evaluate((node) => getComputedStyle(node).color),
			"rgb(1, 2, 3)",
		);
		await app.getByRole("button", { name: "Vote for soup" }).click();
		// Drawn again when the socket says there's a new vote.
		await app.getByText("Jane: soup").waitFor();
		assert.equal(
			await app.locator("#hero").evaluate((image) => image.naturalWidth),
			8,
		);
		await app.locator("#escape[data-done]").waitFor();
		assert.deepEqual(
			JSON.parse(await app.locator("#escape").textContent()),
			{
				origin: "null",
				cookie: "SecurityError",
				storage: "SecurityError",
				parent: "SecurityError",
				api: "TypeError",
				outside: "TypeError",
			},
		);
		await shot("app-open");

		await repo.push(
			{ "public/main.css": "h1 { color: red; }" },
			"Red title",
		);
		await main.getByRole("link", { name: "Versions" }).click();
		await see("Red title");
		await see("vote for soup");
		await main.getByRole("link", { name: "Try it" }).click();
		await see("on data of its own");
		await app.getByText("Hello Jane").waitFor();
		assert.equal(await app.locator("#votes li").count(), 0);
		await main.getByRole("link", { name: "Versions" }).click();
		await main.getByRole("button", { name: "Make live" }).click();
		await see("New pushes don't go live");
		await shot("app-versions");
		await main
			.getByRole("button", { name: "Follow the latest again" })
			.click();
		await main
			.getByText("New pushes don't go live")
			.waitFor({ state: "detached" });
		await main.getByLabel("Title").fill("Lunch");
		await main.getByRole("button", { name: "Rename" }).click();
		await main
			.getByRole("heading", { name: "Lunch", exact: true })
			.waitFor();
		await main.getByRole("button", { name: "Delete app" }).click();
		await see("No apps yet");
		assert.deepEqual(errors, []);
	} finally {
		await repo?.close();
		await browser.close();
	}
	console.log(
		"App pages create, open, preview, hold and delete, and the frame keeps apps in.",
	);
}

// What an app must not be able to do, tried from inside one.
const ESCAPE = `
const attempt = async (run) => {
	try { await run(); return "allowed"; } catch (error) { return error.name; }
};
(async () => {
	const out = document.querySelector("#escape");
	const site = new URL(document.baseURI).origin;
	out.textContent = JSON.stringify({
		origin: String(self.origin),
		cookie: await attempt(() => document.cookie),
		storage: await attempt(() => localStorage.length),
		parent: await attempt(() => parent.document.title),
		api: await attempt(() => fetch(site + "/api/v1/me", { credentials: "include" })),
		outside: await attempt(() => fetch("https://example.com/", { mode: "no-cors" })),
	});
	out.dataset.done = "";
})();
`;

/** The media page, the same in either web app (BOLT_UI). */
/** A pull request someone else's token opened, merged from its page. */
export async function checkMerge(base, call) {
	const browser = await launch();
	const { cloneUrl } = await call("/api/v1/repos", { body: { name: "web" } });
	await call("/api/v1/repos/web/settings", {
		method: "PATCH",
		body: { requiredApprovals: 0 },
	});
	const repo = await checkout(
		cloneUrl,
		await tokenFor(call, ["repos.read", "repos.write"]),
	);
	try {
		await repo.push({ "README.md": "Web\n" }, "First");
		await call("/api/v1/repos/web/pulls", { body: { title: "Say hello" } });
		await writeFile(join(repo.dir, "README.md"), "Hello\n");
		await repo.git("commit", "-qam", "Say hello");
		await repo.git("push", "-q", "origin", "HEAD:refs/pr/1/head");

		const page = await browser.newPage({
			viewport: { width: 1280, height: 900 },
		});
		const errors = [];
		page.setDefaultTimeout(10000);
		page.on("pageerror", (error) => errors.push(error.message));
		await page.goto(base.href + "sign-in");
		await page.evaluate(() =>
			fetch("/api/auth/local", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					email: "jane@example.com",
					name: "Jane",
				}),
			}),
		);
		const shot = async (name) => {
			if (process.env.SCREENSHOTS)
				await page.screenshot({
					path: join(process.env.SCREENSHOTS, name + ".png"),
				});
		};
		await page.goto(base.href + "repos/web/pr/1");
		const button = page.getByRole("button", { name: /^Merge [0-9a-f]+$/ });
		await button.waitFor();
		await shot("merge-ready");
		await button.click();
		await page.getByText("Merged into main").waitFor();
		await shot("merged");
		assert.equal(await button.count(), 0);
		await repo.git("fetch", "-q", "origin", "main");
		assert.equal(await repo.git("show", "FETCH_HEAD:README.md"), "Hello");
		assert.deepEqual(errors, []);
		console.log("Browser merged a pull request.");
	} finally {
		await Promise.all([browser.close(), repo.close()]);
	}
}

export async function checkMedia(base) {
	const browser = await launch();
	const dir = await mkdtemp(join(tmpdir(), "media-files-"));
	// From disk, because sending this much through the browser's debugger
	// takes longer than everything else here.
	const film = join(dir, "film.mp4");
	await writeFile(film, new Uint8Array(33 * 1024 * 1024));
	try {
		const page = await browser.newPage();
		const errors = [];
		page.setDefaultTimeout(10000);
		page.on("pageerror", (error) => errors.push(error.message));
		page.on("dialog", (dialog) => dialog.accept());
		await page
			.context()
			.grantPermissions(["clipboard-write", "clipboard-read"]);
		const click = (name) =>
			page.getByRole("button", { name, exact: true }).first().click();
		const see = (text) =>
			page
				.locator("main")
				.getByText(text)
				.first()
				.waitFor({ state: "visible" });
		const copied = async (name) => {
			await click(name);
			await page.getByRole("button", { name: "Copied" }).waitFor();
			const text = await page.evaluate(() =>
				navigator.clipboard.readText(),
			);
			await page.getByRole("button", { name, exact: true }).waitFor();
			return text;
		};
		const upload = (name, text) =>
			page.locator('input[type="file"]').setInputFiles({
				name,
				mimeType: "image/svg+xml",
				buffer: Buffer.from(text),
			});
		const svg = (color) =>
			`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><circle cx="4" cy="4" r="4" fill="${color}"/></svg>`;

		await page.goto(new URL("/sign-in", base).href);
		await page
			.getByLabel("Email", { exact: true })
			.fill("jane@example.com");
		await page.getByLabel("Name", { exact: true }).fill("Jane");
		await click("Sign in locally");
		await page.getByRole("link", { name: "Media", exact: true }).click();
		await see("No files yet");
		await click("Choose files");
		await see("Name a folder to upload into.");
		await page.getByLabel("Folder", { exact: true }).fill("web/img");
		await upload("logo 1.svg", svg("red"));
		await page.waitForURL("**/media?folder=web");
		await page.getByRole("link", { name: "img/logo 1.svg" }).waitFor();
		const fixed = await copied("Copy permanent URL");
		// The picture really loads, from its private address.
		await page.waitForFunction(
			() => document.querySelector(".media-thumb img")?.naturalWidth > 0,
		);

		await page.getByLabel("Folder", { exact: true }).fill("web/img");
		await upload("logo 1.svg", svg("blue"));
		await click("Delete 1 old");
		await page
			.getByRole("button", { name: "Delete 1 old" })
			.waitFor({ state: "detached" });
		assert.equal((await page.request.get(fixed)).status(), 404);
		const url = await copied("Copy URL");
		assert.match(await (await page.request.get(url)).text(), /blue/);
		assert.equal((await fetch(url)).status, 401);
		await click("Make public");
		await page.getByRole("button", { name: "Make private" }).waitFor();
		assert.equal((await fetch(url)).status, 200);

		// Large enough to go in parts.
		await page.getByLabel("Folder", { exact: true }).fill("web");
		await page.locator('input[type="file"]').setInputFiles(film);
		await page.getByRole("button", { name: "Delete film.mp4" }).waitFor();
		await page.setViewportSize({ width: 375, height: 790 });
		assert(
			await page.evaluate(() => document.body.scrollWidth <= innerWidth),
		);
		if (process.env.SCREENSHOTS) {
			const shot = (name) =>
				page.screenshot({
					path: `${process.env.SCREENSHOTS}/${name}.png`,
				});
			await shot("media-phone");
			await page.setViewportSize({ width: 1280, height: 800 });
			await shot("media-folder");
			await page.getByRole("link", { name: "All folders" }).click();
			await see("2 files");
			await shot("media-folders");
			await page.goBack();
		}
		await click("Delete film.mp4");
		await page
			.getByRole("link", { name: "film.mp4" })
			.waitFor({ state: "detached" });
		assert.deepEqual(errors, []);
		console.log("The media page uploads, replaces, shares and deletes.");
	} finally {
		await rm(dir, { recursive: true, force: true });
		await browser.close();
	}
}

export async function checkBrowser(base, profile) {
	const browser = await launch();
	try {
		const page = await browser.newPage();
		const sockets = [],
			requests = [],
			errors = [];
		page.setDefaultTimeout(10000);
		page.on("pageerror", (error) => errors.push(error.message));
		page.on("websocket", (socket) => sockets.push(socket.url()));
		page.on("request", (request) => {
			const path = new URL(request.url()).pathname;
			if (path.startsWith("/api/")) requests.push(path);
		});
		const see = (text) =>
			page
				.getByText(text, { exact: true })
				.first()
				.waitFor({ state: "visible" });
		const click = (name) =>
			page.getByRole("button", { name, exact: true }).click();
		const fill = (label, value) =>
			page.getByLabel(label, { exact: true }).fill(value);
		const go = (path) => page.goto(new URL(path, base).href);
		const back = () =>
			page
				.locator("main")
				.getByRole("link", { name: "Web", exact: true })
				.click();

		if (profile === "none") {
			for (const path of ["/", "/WEB", "/issue/WEB-1"]) {
				await go(path);
				await see("No tools enabled");
				await page.waitForLoadState("networkidle");
			}
			assert.deepEqual(sockets, []);
			assert.deepEqual(requests, []);
		} else {
			const link = (name) =>
				page.getByRole("link", { name, exact: true }).click();
			await go("/");
			await page
				.getByRole("heading", { name: /Issue tracking for/ })
				.waitFor();
			await page.locator(".sample-list").waitFor();
			await click("Board");
			await page.locator(".sample-board").waitFor();
			await page
				.locator(".sample-board")
				.getByRole("button", { name: /WEB-38/ })
				.click();
			await click("Claim as agent");
			await page
				.locator(".sample-column")
				.filter({ hasText: "In progress" })
				.getByText("WEB-38")
				.waitFor();
			const featured = page.locator(".handoff-ticket");
			assert.equal(
				await featured.locator(".handoff-state").innerText(),
				"In progress",
			);
			await featured.click();
			await click("Send to review");
			await click("List");
			await page.locator(".sample-list").getByText("WEB-38").waitFor();
			assert.equal(
				await featured.locator(".handoff-state").innerText(),
				"In review",
			);
			await click("Reset demo");
			assert.equal(
				await featured.locator(".handoff-state").innerText(),
				"Todo",
			);
			assert(
				!requests.some(
					(path) =>
						path.includes("/issues") || path.includes("/teams"),
				),
			);
			assert.deepEqual(sockets, []);
			await link("Get started");
			await page
				.getByRole("heading", { name: "Get started", exact: true })
				.waitFor();
			await page
				.context()
				.grantPermissions(["clipboard-write", "clipboard-read"]);
			await click("Copy Markdown");
			await see("Copied");
			assert.match(
				await page.evaluate(() => navigator.clipboard.readText()),
				/^# Get started/,
			);
			const snippet = page.locator(".guide-code").first();
			const checkCopyLayout = async () => {
				const code = await snippet.locator("code").boundingBox();
				const icon = await snippet.locator("svg").boundingBox();
				assert(code && icon);
				assert(code.x + code.width <= icon.x);
				assert(Math.abs(icon.y - code.y) < icon.height / 2);
			};
			await checkCopyLayout();
			await snippet
				.getByRole("button", { name: "Copy code" })
				.locator("svg")
				.click();
			await snippet.getByText("Copied", { exact: true }).waitFor();
			assert.match(
				await page.evaluate(() => navigator.clipboard.readText()),
				/git clone https:\/\/github\.com\/peculiarnewbie\/bolt-issues\.git\s+cd bolt-issues[\s\S]*bun run dev/,
			);
			await fill("Search guides", "a query without any matching guides");
			await see("No matching sections");
			await fill("Search guides", "Mutation-Id");
			await page
				.getByRole("link", { name: /HTTP API.*Retry safely/ })
				.click();
			await page.waitForURL("**/docs/api#retry-safely");
			await page
				.getByRole("navigation", { name: "Documentation" })
				.getByRole("link", { name: "Get started" })
				.click();
			await link("Create a team");
			await page.waitForURL("**/docs#create-a-team");
			await link("Deploy to Cloudflare");
			await see("Deploy Issues with cf");
			assert.equal(await page.evaluate(() => window.scrollY), 0);
			assert.equal(
				await page
					.getByRole("link", { name: "deployment skill" })
					.getAttribute("href"),
				"https://github.com/peculiarnewbie/bolt-issues/blob/main/.agents/skills/deploy-bolt-issues/SKILL.md",
			);
			await click("Copy prompt");
			await see("Copied");
			const prompt = await page.evaluate(() =>
				navigator.clipboard.readText(),
			);
			assert.match(
				prompt,
				/https:\/\/github\.com\/peculiarnewbie\/bolt-issues\.git/,
			);
			assert.match(
				prompt,
				/Ask me which Cloudflare account, Worker name and owner email/,
			);
			assert.match(
				prompt,
				/bun install --frozen-lockfile.*pinned cf CLI/,
			);
			assert.match(prompt, /bun run cf --version.*bun run cf whoami/);
			assert.match(prompt, /already have Issues deployed on Cloudflare/);
			assert.doesNotMatch(prompt, /acme-issues|@example\.com/);
			const index = await (
				await page.request.get(new URL("/llms.txt", base).href)
			).text();
			const guides = [...index.matchAll(/\((\/docs\/([a-z]+)\.md)\)/g)];
			assert.equal(guides.length, chapters.length);
			for (const [, path, topic] of guides) {
				const raw = await page.request.get(new URL(path, base).href);
				assert.equal(raw.status(), 200);
				const title = (await raw.text()).split("\n")[0];
				assert.match(title, /^# /);
				await go(topic === "start" ? "/docs" : "/docs/" + topic);
				await page.locator("article h1").waitFor();
				assert.equal(
					await page.locator("article h1").innerText(),
					title.slice(2).replaceAll("`", ""),
				);
				assert.equal(
					await page
						.getByRole("link", { name: "Raw", exact: true })
						.getAttribute("href"),
					path,
				);
			}
			await page.setViewportSize({ width: 375, height: 790 });
			await click("Documentation");
			await page
				.getByRole("navigation", { name: "Documentation" })
				.getByRole("link", { name: "HTTP API" })
				.click();
			await page
				.getByRole("heading", { name: "HTTP API", exact: true })
				.waitFor();
			await checkCopyLayout();
			assert(
				await page.evaluate(
					() => document.body.scrollWidth <= innerWidth,
				),
			);
			await go("/welcome");
			await page
				.getByRole("heading", { name: /Issue tracking for/ })
				.waitFor();
			assert(
				await page.evaluate(
					() => document.body.scrollWidth <= innerWidth,
				),
			);
			await link("Sign in");
			await page.setViewportSize({ width: 1280, height: 800 });
			await fill("Email", "jane@example.com");
			await fill("Name", "Jane");
			await click("Sign in locally");
			await see("Create your first issue team");
			// A token works outside the browser until it's revoked.
			await link("Access tokens");
			await fill("Name", "Build agent");
			await click("Create token");
			await page.getByText(/^Choose at least one permission/).waitFor();
			await page.getByRole("checkbox", { name: /issues\.read/ }).check();
			await click("Create token");
			const token = await page.locator(".token-secret").innerText();
			const asAgent = () =>
				fetch(new URL("/api/v1/me", base), {
					headers: { authorization: "Bearer " + token },
				});
			const agent = await (await asAgent()).json();
			assert.equal(agent.label, "Build agent");
			assert.deepEqual(agent.permissions, ["issues.read"]);
			await click("Done");
			page.once("dialog", (dialog) => dialog.accept());
			await click("Revoke Build agent");
			await see("No tokens yet");
			assert.equal((await asAgent()).status, 401);
			await link("Documentation");
			await link("Open workspace");
			// Uppercase keys must remain reachable beside the lowercase site routes.
			for (const key of ["DOCS", "WELCOME"]) {
				await click("New team");
				await fill("Team name", "Team " + key);
				await fill("Team key", key);
				await click("Create team");
				await page
					.getByRole("heading", { name: "Team " + key })
					.waitFor();
				await link("All teams");
			}
			await click("New team");
			await fill("Team name", "Web");
			await fill("Team key", "WEB");
			await click("Create team");
			await click("New issue");
			await fill("Title", "Ship it");
			await fill("Description", "Details");
			// Drop the response after D1 has committed. The unchanged form
			// must retry with the same ID, even when the list already synced.
			let committed;
			await page.route(
				"**/api/v1/issues",
				async (route) => {
					const response = await route.fetch();
					assert.equal(response.status(), 200);
					committed = await response.json();
					await route.abort();
				},
				{ times: 1 },
			);
			await click("Create issue");
			await page.getByRole("alert").waitFor();
			await click("Create issue");
			await page.waitForURL("**/issue/*");
			await see("Ship it");
			assert.equal(
				new URL(page.url()).pathname,
				"/issue/" + committed.key,
			);
			await see("Details");
			await click("Edit");
			await fill("Title", "Updated");
			await fill("Description", "New description");
			await click("Save changes");
			await see("Updated");
			await see("New description");
			await page
				.getByLabel("Priority", { exact: true })
				.selectOption("2");
			await page
				.locator(".properties .picker")
				.filter({ hasText: /^High/ })
				.waitFor();
			await page.getByLabel("Agent-ready", { exact: true }).check();
			await fill("Add an acceptance criterion", "Keyboard tested");
			await click("Add");
			await page
				.getByRole("checkbox", { name: "Keyboard tested" })
				.click();
			await see("1 of 1 met");
			await fill("Comment", "Ready to review.");
			await click("Comment");
			await see("Ready to review.");
			await click("History");
			await page.locator(".event").first().waitFor();
			await click("Close issue");
			await page.locator(".issue-summary").getByText("Done").waitFor();
			await back();
			await see("No open issues.");
			// Fresh storage, same authenticated session. The closed issue
			// must be retrievable without an earlier list snapshot.
			const fresh = await browser.newContext();
			await fresh.addCookies(await page.context().cookies());
			const direct = await fresh.newPage();
			direct.setDefaultTimeout(10000);
			direct.on("pageerror", (error) => errors.push(error.message));
			await direct.goto(new URL("/issue/WEB-1", base).href);
			await direct
				.getByText("New description", { exact: true })
				.waitFor();
			await direct.getByRole("button", { name: "Reopen issue" }).click();
			await direct
				.locator(".issue-summary")
				.getByText("Todo", { exact: true })
				.waitFor();
			await direct.getByText("1 of 1 met").waitFor();
			await direct.getByText("Ready to review.").waitFor();
			assert.equal(
				await direct
					.getByLabel("Priority", { exact: true })
					.inputValue(),
				"2",
			);
			assert(
				await direct
					.getByLabel("Agent-ready", { exact: true })
					.isChecked(),
			);
			// The first tab only learns about the reopen via its socket.
			await see("Updated");
			assert(sockets.some((url) => url.endsWith("/WEB/live")));
			// Search is local, and the keyboard shortcut must target the visible field.
			await page.keyboard.press("/");
			await page
				.locator('input[aria-label="Search issues"]:focus')
				.waitFor();
			await page.keyboard.type("missing");
			await see("No issues match");
			await page.keyboard.press("Escape");
			await see("Updated");
			await click("Assigned to me");
			await see("No issues match");
			await click("Agent-ready");
			await see("Updated");
			await click("Display");
			await click("Board");
			await page.locator(".issue-row.board").waitFor();
			await click("Save view");
			await fill("View name", "Ready board");
			await click("Save");
			await see("Ready board");
			await click("Display");
			await click("Table");
			await page.locator(".issue-row.table").waitFor();
			await click("Filter");
			await page
				.getByRole("combobox", { name: "Priority", exact: true })
				.selectOption("1");
			await see("No issues match");
			await page
				.getByRole("group", { name: "Issue filters" })
				.getByRole("button", { name: "Clear filters" })
				.click();
			await page.locator(".issue-row.table").waitFor();
			await click("Display");
			await click("Timeline");
			await page
				.getByRole("link", { name: /Updated Unscheduled/ })
				.waitFor();
			await click("Display");
			await click("Calendar");
			await click("No due date (1)");
			await page.getByRole("dialog").getByText("Updated").waitFor();
			await page.keyboard.press("Escape");
			await page.getByLabel("Place issues by").selectOption("createdAt");
			await page
				.locator(".calendar .date-chip")
				.getByText("Updated")
				.waitFor();
			await click("Next month");
			await click("Today");
			await page
				.locator(".calendar .date-chip")
				.getByText("Updated")
				.waitFor();
			await page.reload();
			await click("Ready board");
			await page.locator(".issue-row.board").waitFor();
			await click("Display");
			await click("Reset view");
			await page.locator(".issue-row.list").waitFor();
			await page
				.getByRole("link", { name: "Labels", exact: true })
				.click();
			await click("New label");
			await fill("Label name", "Bug");
			await click("Create label");
			await click("Bug");
			await see("No issues match");
			await click("Clear filters");
			await page.keyboard.press("j");
			await page.locator(".issue-row:focus").waitFor();
			await page.keyboard.press("Enter");
			await page.getByLabel("Bug", { exact: true }).check();
			await back();
			await page.locator(".issue-row").getByText("Bug").waitFor();
			await page.getByRole("link", { name: "All teams" }).click();
			await click("New team");
			await fill("Team name", "Another team");
			await click("Cancel");
			await page.getByLabel("Team name").waitFor({ state: "detached" });
			await page.getByRole("link", { name: "Web WEB" }).click();
			await see("Updated");
			await page.setViewportSize({ width: 390, height: 760 });
			await click("Toggle sidebar");
			await page
				.getByRole("dialog", { name: "Navigation" })
				.getByRole("button", { name: /Search/ })
				.click();
			await fill("Issue title or key", "Updated");
			await page
				.getByRole("dialog")
				.getByRole("link", { name: /WEB-1/ })
				.click();
			await see("New description");
			await click("Add sub-issue");
			await fill("Title", "Check mobile layout");
			await click("Create sub-issue");
			await page.waitForURL("**/issue/WEB-2");
			await page.getByRole("link", { name: /WEB-1 Updated/ }).click();
			await page
				.getByRole("link", { name: /WEB-2 Check mobile layout/ })
				.waitFor();
			assert(
				await page.evaluate(
					() => document.body.scrollWidth <= innerWidth,
				),
			);

			// Reach the last search match and the oldest history event.
			const url = new URL("/api/v1/issues", base).href;
			for (let i = 0; i < 26; i++) {
				const response = await page.request.post(url, {
					data: { team: "WEB", title: "Paging check " + i },
				});
				assert.equal(response.status(), 200);
			}
			for (let i = 0; i < 50; i++) {
				const response = await page.request.patch(url + "/WEB-3", {
					data: { title: "Paging check revised " + i, priority: 0 },
				});
				assert.equal(response.status(), 200);
			}
			await page.keyboard.press("Control+k");
			await fill("Issue title or key", "Paging check");
			const dialog = page.getByRole("dialog", { name: "Search issues" });
			await dialog.getByText("Page 1", { exact: true }).waitFor();
			await dialog.getByRole("button", { name: "Next" }).click();
			await dialog.getByText("Page 2", { exact: true }).waitFor();
			await dialog.getByText("Paging check 1", { exact: true }).waitFor();
			await dialog.getByRole("button", { name: "Previous" }).click();
			await dialog.getByText("Paging check revised 49").click();
			await page.waitForURL("**/issue/WEB-3");
			await click("History");
			await click("Older events");
			await page
				.locator(".event")
				.filter({ hasText: "created this issue" })
				.waitFor();
			await click("Newer events");
			await page
				.locator(".event")
				.filter({ hasText: "changed title" })
				.first()
				.waitFor();
		}
		assert.deepEqual(errors, []);
		console.log("Browser passed for " + profile);
	} finally {
		await browser.close();
	}
}
