// The local deployment, one command: `bun run dev`.
//
//   1. the Worker's ahead-of-time build, rebuilt on every change
//   2. `cf dev` on :8787: the Worker with local D1 and Durable Objects
//   3. `vite dev` on :5173: the app with hot reload, proxying /api (and its
//      WebSockets) to the Worker. Open this one.
//
// apps/worker/.dev.vars, never deployed, turns on local sign-in (any
// address, on localhost only; the first person is an admin) and holds a
// random AUTH_SECRET. Missing lines are added on each run.
import { randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { webAppDir } from "../apps/selection.ts";

const root = join(import.meta.dirname, "..");
const worker = join(root, "apps/worker");
const web = join(root, webAppDir());
if (!existsSync(web)) {
	console.error(`UI app directory not found: ${web}`);
	process.exit(1);
}

// `cf dev` stops without the folder a build would write, though Vite serves
// the app here.
mkdirSync(join(web, "dist"), { recursive: true });

const devVars = join(worker, ".dev.vars");
const current = existsSync(devVars) ? readFileSync(devVars, "utf8") : "";
const wanted = {
	LOCAL_SIGN_IN: "true",
	AUTH_SECRET: randomBytes(32).toString("base64url"),
};
for (const [name, value] of Object.entries(wanted)) {
	if (!new RegExp(`^${name}=`, "m").test(current)) {
		appendFileSync(devVars, `${name}=${value}\n`);
	}
}

const first = spawnSync("bun", ["scripts/build.mjs"], {
	cwd: worker,
	stdio: "inherit",
});
if (first.status !== 0) process.exit(first.status ?? 1);

const children = [];
const start = (name, cwd, command, args) => {
	const child = spawn(command, args, {
		cwd,
		stdio: ["ignore", "pipe", "pipe"],
		// Its own process group, so stopping it stops workerd too.
		detached: true,
	});
	const prefix = (data) =>
		String(data)
			.split("\n")
			.filter(Boolean)
			.map((line) => `[${name}] ${line}\n`)
			.join("");
	child.stdout.on("data", (data) => process.stdout.write(prefix(data)));
	child.stderr.on("data", (data) => process.stderr.write(prefix(data)));
	child.on("exit", (code) => code && stop(code));
	children.push(child);
};

const stop = (code = 0) => {
	for (const child of children) {
		try {
			process.kill(-child.pid, "SIGTERM");
		} catch {
			// Already gone.
		}
	}
	process.exit(code);
};
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());

start("build", worker, "bun", ["scripts/build.mjs", "--watch"]);
start("worker", worker, "node_modules/.bin/cf", ["dev"]);
start("web", web, "bun", ["run", "dev"]);
