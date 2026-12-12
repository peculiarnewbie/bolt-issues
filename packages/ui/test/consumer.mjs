// Both TypeScript and Vite resolve an installed tarball outside this workspace.
import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

const ui = join(import.meta.dirname, "..");
const dir = await mkdtemp(join(tmpdir(), "ui-consumer-"));
function run(cwd, ...args) {
	const result = Bun.spawnSync(["bun", ...args], {
		cwd,
		stdout: "inherit",
		stderr: "inherit",
	});
	assert.equal(result.exitCode, 0, args.join(" "));
}

async function verify(browser) {
	const page = await browser.newPage({ colorScheme: "light" });
	const errors = [];
	page.on("pageerror", (error) => {
		errors.push(error.message);
		console.error(error.message);
	});
	page.setDefaultTimeout(4000);
	await page.route("**/*", (route) => {
		const path = new URL(route.request().url()).pathname;
		return route.fulfill({
			path: join(dir, "dist", path === "/" ? "index.html" : path),
		});
	});
	await page.goto("https://example.test/");
	const button = (name) => page.getByRole("button", { name, exact: true });
	const save = button("Save");
	await save.waitFor();
	const background = () =>
		page
			.locator("main")
			.evaluate((e) => getComputedStyle(e).backgroundColor);
	const light = await background();
	assert.equal(
		await save.evaluate((e) => getComputedStyle(e).backgroundColor),
		"rgb(39, 84, 204)",
	);
	assert.equal(
		await page.getByRole("link", { name: "Help" }).getAttribute("href"),
		"https://example.test/help",
	);
	await page.emulateMedia({ colorScheme: "dark" });
	assert.notEqual(await background(), light);
	assert.equal(
		await save.evaluate(
			(e) => e.classList.contains("external") && e.offsetHeight,
		),
		38,
	);
	await save.evaluate((e) => {
		e.click();
		e.click();
	});
	await page.locator('[aria-busy="true"]').waitFor();
	assert.equal(await page.locator("output").textContent(), "1");
	await button("Finish").click();
	await page.locator('[aria-busy="true"]').waitFor({ state: "detached" });
	await button("Submit").click();
	const name = page.getByLabel("Name", { exact: true });
	await page.locator('input[aria-invalid="true"]:focus').waitFor();
	assert.equal(
		(await name.getAttribute("aria-describedby")).split(" ").length,
		2,
	);
	await name.fill("Jane");
	await page.locator("input[aria-invalid]").waitFor({ state: "detached" });
	await button("Submit").click();
	await page.locator('textarea[aria-invalid="true"]:focus').waitFor();
	await page.getByLabel("Notes").fill("Draft");
	const disabled = button("Remove");
	await disabled.focus();
	await page.keyboard.press("Enter");
	assert.equal(await page.locator("output").textContent(), "1");
	assert.equal(
		await page
			.locator("#" + (await disabled.getAttribute("aria-describedby")))
			.textContent(),
		"Read only",
	);
	await button("Submit").click();
	assert.equal(await page.locator("output").textContent(), "2");
	await page.getByRole("heading", { name: "Directory" }).waitFor();
	await button("Search").click();
	await page.getByRole("dialog", { name: "Search directory" }).waitFor();
	await page.locator("input[type=search]:focus").waitFor();
	await page.getByLabel("Find a person").fill("Alex");
	await page.getByRole("button", { name: "Dismiss" }).focus();
	await page.keyboard.press("Escape");
	await page.getByRole("dialog").waitFor({ state: "detached" });
	await page.getByText("Alex", { exact: true }).waitFor();
	assert(
		await button("Search").evaluate(
			(node) => node === document.activeElement,
		),
	);
	assert.deepEqual(errors, []);
}
try {
	await cp(join(ui, "test/consumer"), dir, { recursive: true });
	run(ui, "pm", "pack", "--quiet", "--filename", join(dir, "ui.tgz"));
	const { devDependencies, peerDependencies } = await Bun.file(
		join(ui, "package.json"),
	).json();
	delete devDependencies["playwright-core"];
	if (process.argv.includes("--minimum")) {
		for (const [name, range] of Object.entries(peerDependencies))
			devDependencies[name] = range.slice(1);
		devDependencies["@stylexjs/unplugin"] =
			devDependencies["@stylexjs/stylex"];
	}
	await Bun.write(
		join(dir, "package.json"),
		JSON.stringify({
			private: true,
			type: "module",
			dependencies: { "@bolt-issues/ui": "file:./ui.tgz" },
			devDependencies,
		}),
	);
	const { compilerOptions } = await Bun.file(
		join(ui, "tsconfig.json"),
	).json();
	const base = await Bun.file(join(ui, "../../tsconfig.base.json")).json();
	await Bun.write(
		join(dir, "tsconfig.json"),
		JSON.stringify({
			compilerOptions: { ...base.compilerOptions, ...compilerOptions },
			include: ["*.ts", "*.tsx"],
		}),
	);
	run(dir, "install", "--ignore-scripts");
	run(dir, "check");
	run(dir, "run", "vite", "build");
	const executablePath =
		process.env.CHROMIUM_PATH ??
		Bun.which("chromium") ??
		Bun.which("google-chrome");
	assert(
		executablePath,
		"Set CHROMIUM_PATH to the installed Chromium executable.",
	);
	const browser = await chromium.launch({ executablePath });
	try {
		await verify(browser);
		console.log("Packed UI passed in an independent Solid app.");
	} finally {
		await browser.close();
	}
} finally {
	await rm(dir, { recursive: true, force: true });
}
