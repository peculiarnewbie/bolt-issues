// Builds the public site and tries it in a browser, served as Cloudflare
// serves it: a file if there is one, otherwise the page.
import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { chapters } from "../../guides.ts";

const site = join(import.meta.dirname, "..");
const build = Bun.spawnSync(["bun", "run", "build"], {
	cwd: site,
	stdout: "ignore",
	stderr: "inherit",
});
assert.equal(build.exitCode, 0);
const dist = join(site, "dist");
const server = Bun.serve({
	port: 0,
	async fetch(request) {
		const file = Bun.file(join(dist, new URL(request.url).pathname));
		return new Response(
			(await file.exists()) ? file : Bun.file(join(dist, "index.html")),
		);
	},
});
const executablePath =
	process.env.CHROMIUM_PATH ??
	Bun.which("chromium") ??
	Bun.which("google-chrome");
assert(executablePath, "Set CHROMIUM_PATH to the installed Chromium.");
const browser = await chromium.launch({ executablePath });

try {
	const context = await browser.newContext({
		permissions: ["clipboard-read", "clipboard-write"],
	});
	const page = await context.newPage();
	page.setDefaultTimeout(10000);
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("request", (request) => {
		if (new URL(request.url()).origin !== server.url.origin)
			errors.push("Asked another host: " + request.url());
	});
	const go = (path) => page.goto(new URL(path, server.url).href);
	const button = (name, within = page) =>
		within.getByRole("button", { name, exact: true });
	const link = (name, within = page) =>
		within.getByRole("link", { name, exact: true });
	const see = (text, within = page) =>
		within.getByText(text, { exact: true }).first().waitFor();
	const fits = async () =>
		assert(
			await page.evaluate(() => document.body.scrollWidth <= innerWidth),
			page.url() + " is wider than the screen",
		);
	const copied = () => page.evaluate(() => navigator.clipboard.readText());

	// Choosing tools shows what they use.
	await go("/");
	const picker = page.locator(".picker");
	const plugged = () =>
		picker.locator('.module[data-on="yes"] b, .base li b').allInnerTexts();
	await see("KUAU_TOOLS=issues,git", picker);
	await picker.getByLabel("Apps").check();
	await see("KUAU_TOOLS=issues,git,apps", picker);
	assert((await plugged()).includes("Dynamic Workers"));
	await picker.getByLabel("Git").uncheck();
	await see("KUAU_TOOLS=issues", picker);
	assert.equal(await picker.getByLabel("Apps").isChecked(), false);
	await picker.getByLabel("Issues").uncheck();
	await see("KUAU_TOOLS=none", picker);
	assert.deepEqual(await plugged(), ["Workers", "D1"]);

	// The pricing page: what it costs, why, and who gets the money.
	await link("Pricing").click();
	const bill = page.locator(".bill");
	const total = bill.locator(".bill-total strong");
	const shows = (amount) => see(amount, bill.locator(".bill-total"));
	await shows("$0.00");
	await bill.getByText(/This fits Workers Free/).waitFor();
	await bill
		.getByText(/requests a day/)
		.first()
		.waitFor();
	await page.getByRole("switch", { name: "Apps" }).check();
	await shows("$5.00");
	await see("no Apps.", bill);
	// The allowances are now Paid's, by the month.
	await bill.getByText(/of 30M ms of computing a month/).waitFor();
	await page.getByRole("switch", { name: "Apps" }).uncheck();
	await shows("$0.00");
	// Free takes one repository of up to 32 MB.
	await page.getByRole("slider", { name: "Largest repository" }).focus();
	await page.keyboard.press("ArrowRight");
	await see("32 MB of 32 MB for one repository", bill);
	await shows("$0.00");
	await page.keyboard.press("ArrowRight");
	await see("32 MB for one repository. You use 50 MB.", bill);
	await shows("$5.00");
	await page.keyboard.press("ArrowLeft");
	await shows("$0.00");
	// Getting busier moves to Paid and its limits by itself, and back.
	const limits = page.locator(".limits");
	const plan = (paid) =>
		page.locator(`.limits[data-paid="${paid}"]`).waitFor();
	await plan("no");
	await see("1K/day", limits);
	await limits.getByRole("slider", { name: "Get busier" }).focus();
	await page.keyboard.press("End");
	await plan("yes");
	await see("10K/mo", limits);
	await page.keyboard.press("Home");
	await plan("no");
	await see("1K/day", limits);
	await page.getByRole("switch", { name: "Git" }).uncheck();
	await shows("$0.00");
	await page.getByRole("switch", { name: "Media" }).check();
	await page.getByRole("slider", { name: "Stored files" }).focus();
	await page.keyboard.press("End");
	await see("10 TB");
	await page.waitForFunction(
		(element) => element.textContent !== "$0.00",
		await total.elementHandle(),
	);
	assert.match(await bill.locator(".ours").innerText(), /Kuau[^]*\$0\.00/);
	await page.setViewportSize({ width: 375, height: 790 });
	await fits();
	await page.setViewportSize({ width: 1280, height: 800 });
	await go("/");

	// One working example for each tool.
	const tab = (name) => page.getByRole("tab", { name, exact: true });
	const panel = page.locator('[role="tabpanel"]:visible');
	await button("Board", panel).click();
	await panel.getByRole("button", { name: /WEB-38/ }).click();
	await button("Claim as agent").click();
	await panel
		.locator(".sample-column")
		.filter({ hasText: "In progress" })
		.getByText("WEB-38")
		.waitFor();
	await button("Reset", panel).click();
	await tab("Issues").focus();
	await page.keyboard.press("ArrowRight");
	assert.equal(await tab("Git").getAttribute("aria-selected"), "true");
	await button("Approve", panel).click();
	await button("Merge", panel).click();
	await see("Merged into main in the Worker.", panel);
	await tab("Media").click();
	await button("Upload a new version", panel).click();
	assert.equal(await panel.locator("dd").count(), 3);
	await tab("Apps").click();
	await panel.getByRole("button", { name: /Falafel/ }).click();
	await see("2", panel.getByRole("button", { name: /Falafel/ }));
	await page.setViewportSize({ width: 375, height: 790 });
	for (const name of ["Issues", "Git", "Media", "Apps"]) {
		await tab(name).click();
		await fits();
	}
	await page.setViewportSize({ width: 1280, height: 800 });

	// The guides: copying, search and links.
	await go("/");
	await link("Get started").click();
	await page.locator("article h1").waitFor();
	await button("Copy Markdown").click();
	await see("Copied");
	assert.match(await copied(), /^# Get started/);
	const snippet = page.locator(".guide-code").first();
	const checkCopyLayout = async () => {
		const code = await snippet.locator("code").boundingBox();
		const icon = await snippet.locator("svg").boundingBox();
		assert(code && icon);
		assert(code.x + code.width <= icon.x);
		assert(Math.abs(icon.y - code.y) < icon.height / 2);
	};
	await checkCopyLayout();
	await button("Copy code", snippet).click();
	await see("Copied", snippet);
	assert.match(
		await copied(),
		/git clone https:\S+\.git\s+cd [\s\S]*bun run dev/,
	);
	const search = page.getByLabel("Search guides", { exact: true });
	await search.fill("a query without any matching guides");
	await see("No matching sections");
	await search.fill("Mutation-Id");
	await page.getByRole("link", { name: /HTTP API.*Retry safely/ }).click();
	await page.waitForURL("**/docs/api#retry-safely");
	const contents = page.getByRole("navigation", { name: "Documentation" });
	await link("Get started", contents).click();
	await link("Create a team").click();
	await page.waitForURL("**/docs#create-a-team");
	await link("Deploy to Cloudflare", contents).click();
	await see("Deploy Kuau with cf");
	assert.equal(await page.evaluate(() => scrollY), 0);
	assert.match(
		await link("deployment skill").getAttribute("href"),
		/^https:.*\/blob\/main\/\.agents\/skills\/deploy-kuau\/SKILL\.md$/,
	);
	await button("Copy prompt").click();
	await see("Copied");
	const prompt = await copied();
	assert.match(prompt, /Clone https:\S+\.git/);
	assert.match(
		prompt,
		/Ask me which Cloudflare account, Worker name and owner email/,
	);
	assert.match(prompt, /bun install --frozen-lockfile.*pinned cf CLI/);
	assert.match(prompt, /bun run cf --version.*bun run cf whoami/);
	assert.match(prompt, /already have Kuau deployed on Cloudflare/);
	assert.doesNotMatch(prompt, /acme-issues|@example\.com/);

	// A guide linked from another opens here, without loading the page again.
	await page.evaluate(() => (window.stayed = true));
	await page.locator('.guide-text a[href="/docs/git"]').first().click();
	await page.waitForURL("**/docs/git");
	await see("Git hosting");
	assert.equal(await page.evaluate(() => window.stayed), true);

	// Every guide renders, and every link between guides leads to a heading.
	const index = await (await fetch(new URL("/llms.txt", server.url))).text();
	const ids = new Map([["/pricing", []]]),
		links = [];
	for (const { key } of chapters) {
		assert(index.includes(`(/docs/${key}.md)`), key);
		const raw = await fetch(new URL(`/docs/${key}.md`, server.url));
		const title = (await raw.text()).split("\n")[0];
		assert.match(title, /^# /);
		const path = key === "start" ? "/docs" : "/docs/" + key;
		await go(path);
		const heading = page.locator("article h1");
		await heading.waitFor();
		assert.equal(
			await heading.innerText(),
			title.slice(2).replaceAll("`", ""),
		);
		assert.equal(await link("Raw").getAttribute("href"), `/docs/${key}.md`);
		const found = await page.evaluate(() => ({
			ids: [...document.querySelectorAll(".guide-text [id]")].map(
				(element) => element.id,
			),
			links: [...document.querySelectorAll(".guide-text a")]
				.map((element) => element.getAttribute("href"))
				.filter((href) => href.startsWith("/")),
		}));
		ids.set(path, found.ids);
		for (const href of found.links) links.push([key, href]);
	}
	await go("/");
	for (const href of await page
		.locator("main a")
		.evaluateAll((all) =>
			all.map((element) => element.getAttribute("href")),
		))
		if (href.startsWith("/")) links.push(["home", href]);
	const broken = links.filter(([, href]) => {
		const [path, hash] = href.split("#");
		return !ids.has(path) || (hash && !ids.get(path).includes(hash));
	});
	assert.deepEqual(broken, [], "Links that lead nowhere");

	await page.setViewportSize({ width: 375, height: 790 });
	await go("/docs");
	await page.locator(".chapter-toggle").click();
	await link("HTTP API", contents).click();
	await page
		.getByRole("heading", { name: "HTTP API", exact: true })
		.waitFor();
	await checkCopyLayout();
	await fits();
	await go("/nothing/here");
	await see("Page not found");
	assert.deepEqual(errors, []);
	console.log(
		`The site works: 4 examples, pricing, ${chapters.length} guides, ${links.length} links.`,
	);
} finally {
	await browser.close();
	server.stop(true);
}
