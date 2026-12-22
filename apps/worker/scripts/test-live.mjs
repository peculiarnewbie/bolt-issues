// Two independent browser contexts share only an owner-approved Access login.
// A fresh run creates one demonstration team. Subsequent runs require the
// original issue ID and never create a second issue to hide data loss.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readInstall } from "../install.ts";
import { join } from "node:path";

assert(process.env.KUAU_INSTALL, "Set KUAU_INSTALL to the installation file.");
const install = readInstall(process.env.KUAU_INSTALL);
assert(
	install.access,
	"This test signs in through Cloudflare Access. KUAU_INSTALL has no access settings.",
);
const base = "https://" + install.access.hostname;
const team = "DEMO";
const issue = team + "-1";
const provision = process.argv.includes("--create-demo");
const expected = process.env.KUAU_TEST_ISSUE;
assert(
	provision !== !!expected,
	"Use --create-demo for a fresh install or set KUAU_TEST_ISSUE to its original ID.",
);
const binary =
	process.env.CHROMIUM_PATH ??
	Bun.which("chromium") ??
	Bun.which("google-chrome");
assert(binary, "Set CHROMIUM_PATH to an installed browser.");
const anonymous = await fetch(base + "/api/v1/me", { redirect: "manual" });
assert(
	[302, 401, 403].includes(anonymous.status),
	"Anonymous requests must stop at Access.",
);
if (anonymous.status === 302)
	assert.equal(
		new URL(anonymous.headers.get("location")).origin,
		install.access.issuer,
	);
const browser = await chromium.launch({ executablePath: binary });
try {
	const storageState = process.env.KUAU_BROWSER_STATE;
	let cookie;
	if (!storageState) {
		const result = Bun.spawnSync(
			[
				join(import.meta.dirname, "../node_modules/.bin/cf"),
				"access",
				"token",
				base,
			],
			{ stdout: "pipe", stderr: "pipe" },
		);
		assert.equal(
			result.exitCode,
			0,
			"Sign in to this hostname with cf access login first.",
		);
		const value = result.stdout.toString().trim();
		assert(
			/^[\w-]+\.[\w-]+\.[\w-]+$/.test(value),
			"Check the Access login for this hostname.",
		);
		cookie = {
			name: "CF_Authorization",
			value,
			url: base,
			secure: true,
			httpOnly: true,
		};
	}
	async function session() {
		const context = await browser.newContext({ storageState });
		if (cookie) await context.addCookies([cookie]);
		const page = await context.newPage();
		page.setDefaultTimeout(20000);
		return page;
	}
	const writer = await session(),
		observer = await session();
	async function api(path, body, id) {
		const res = await writer.request.fetch(base + "/api/v1" + path, {
			method: body ? "POST" : "GET",
			data: body,
			maxRedirects: 0,
			headers: id ? { "Mutation-Id": id } : {},
		});
		assert.equal(res.status(), 200, path + " returned " + res.status());
		return res.json();
	}
	const me = await api("/me");
	assert(
		me.via === "access" &&
			me.role === "admin" &&
			me.email === install.access.ownerEmail,
		"Sign in as the configured Access owner.",
	);
	console.log("Verified owner and anonymous denial.");
	if (provision) {
		const teams = await api("/teams");
		assert(
			!teams.some((row) => row.key === team),
			"DEMO already exists. Supply its original test issue ID.",
		);
		await api("/teams", { key: team, name: "Demo" }, "verify-create-team");
		const input = {
			team,
			title: "Verify live updates",
			body: "Deployment check",
		};
		const first = await api("/issues", input, "verify-create-issue");
		assert.deepEqual(
			await api("/issues", input, "verify-create-issue"),
			first,
		);
		assert.equal(first.key, issue);
		console.log("KUAU_TEST_ISSUE=" + first.id);
	}
	const before = await api("/issues/" + issue);
	if (expected) assert.equal(before.id, expected);
	assert.equal(before.body, "Deployment check");
	assert.equal(before.creatorId, me.id);
	const messages = [];
	observer.on("websocket", (ws) => {
		if (ws.url().endsWith("/" + team + "/live"))
			ws.on("framereceived", (frame) =>
				messages.push(String(frame.payload)),
			);
	});
	await observer.goto(base + "/" + team);
	await observer.getByText(before.title, { exact: true }).waitFor();
	await observer.getByText(/open · live/).waitFor();
	await writer.goto(base + "/issue/" + issue);
	await writer.getByRole("button", { name: "Edit", exact: true }).click();
	const title = "Live sync verified · version " + (before.version + 1);
	await writer.getByLabel("Title", { exact: true }).fill(title);
	await writer.getByRole("button", { name: "Save changes" }).click();
	await observer.getByText(title, { exact: true }).waitFor();
	const after = await api("/issues/" + issue);
	assert.equal(after.id, before.id);
	assert.equal(after.title, title);
	assert.equal(after.version, before.version + 1);
	// The detail API retains the latest 50 history entries.
	for (const event of before.events.slice(0, 49)) {
		assert(
			after.events.some((current) => current.id === event.id),
			"The edit lost earlier history.",
		);
	}
	assert(
		messages.some((message) => {
			try {
				const m = JSON.parse(message);
				return m.type === "poke" && m.version === after.version;
			} catch {
				return false;
			}
		}),
		"Expected a matching WebSocket frame.",
	);
	console.log(
		"Same issue, one edit observed over a live socket. Version " +
			after.version,
	);
} finally {
	await browser.close();
}
