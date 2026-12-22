// Bundles the Worker with Elysia's ahead-of-time compiler. workerd forbids
// generating code from strings, so Elysia can't compile routes at runtime.
//
// It writes two files for the selected tools, dist/routes.ts and
// dist/entry.ts, so that a tool left out isn't in the bundle at all. The
// compiler imports dist/routes.ts under Bun, so what that imports must not
// import `cloudflare:*` modules at runtime (types are fine). src/worker.ts
// holds those.
//
//   bun scripts/build.mjs [--watch]
import { selectTools } from "../../selection.ts";
import baseline from "./operations.json" with { type: "json" };
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import * as esbuild from "esbuild";
import { aot } from "elysia/plugin/aot/esbuild";

// TypeBox re-exports its error messages in 40 languages through one
// namespace, which no bundler can tree-shake. Problem details carry our
// own wording, so keep English only: about 135 KB less Worker.
const englishOnly = {
	name: "typebox-english-only",
	setup(build) {
		build.onLoad(
			{
				filter: /typebox[\\/]build[\\/]system[\\/]locale[\\/]_locale\.mjs$/,
			},
			(args) => ({
				contents:
					'export * from "./_config.mjs";\n' +
					'export * from "./en_US.mjs";\n',
				resolveDir: dirname(args.path),
				loader: "js",
			}),
		);
	},
};

const tools = selectTools(process.env.BOLT_TOOLS);
const ROUTES = {
	issues: ["coreRoutes", "@bolt-issues/api"],
	git: ["gitRoutes", "@bolt-issues/git"],
	media: ["mediaRoutes", "@bolt-issues/media"],
	apps: ["appRoutes", "../src/app-routes"],
};
const dist = join(import.meta.dirname, "../dist");
const routes = join(dist, "routes.ts");
const entry = join(dist, "entry.ts");
await mkdir(dist, { recursive: true });
await Bun.write(
	routes,
	`import { Elysia } from "elysia";
import { application, auth } from "../src/application";
import { services } from "../src/services";
${tools.map((tool) => `import { ${ROUTES[tool][0]} } from "${ROUTES[tool][1]}";`).join("\n")}

export const app = application(
	new Elysia()${tools.map((tool) => `.use(${ROUTES[tool][0]}({ auth, services }))`).join("")},
	${JSON.stringify(tools)},
);
`,
);
await Bun.write(
	entry,
	`import { createWorker } from "../src/worker";
import { app } from "./routes";
${tools.map((tool) => `import { ${tool} } from "../src/parts/${tool}";`).join("\n")}
${tools.includes("issues") ? 'export { SyncRoom } from "../src/sync-room";' : ""}
${tools.includes("apps") ? 'export { AppFiles, AppLogs, AppRunner } from "../src/app-runner";' : ""}

export default createWorker(app, [${tools.join(", ")}]);
`,
);
// Check the same route graph that the ahead-of-time compiler will consume.
const { checkContract } = await import("@bolt-issues/api");
const { app } = await import(routes);
const violations = checkContract(app);
// Compare against the public document as well as Elysia's route metadata.
// New operations are allowed, removing a published ID breaks agent clients.
const document = await (
	await app.handle(new Request("http://localhost/openapi.json"))
).json();
const published = new Set();
for (const methods of Object.values(document.paths)) {
	for (const [method, op] of Object.entries(methods)) {
		const id = op.operationId;
		published.add(id);
		if (!op.responses?.[200]?.content?.["application/json"]?.schema)
			violations.push(id + " has no JSON success schema");
		if (
			method !== "get" &&
			!op.parameters?.some(
				(p) => p.in === "header" && p.name === "mutation-id",
			)
		)
			violations.push(id + " lacks Mutation-Id");
	}
}
for (const id of baseline.shared)
	if (!published.has(id)) violations.push("Missing operation " + id);
for (const tool of ["issues", "git", "media", "apps"])
	for (const id of baseline[tool])
		if (published.has(id) !== tools.includes(tool))
			violations.push("Wrong profile for " + id);
if (violations.length) throw new Error(violations.join("\n"));
const options = {
	entryPoints: [entry],
	bundle: true,
	format: "esm",
	platform: "neutral",
	target: "es2024",
	outfile: "dist/index.js",
	external: ["cloudflare:*"],
	minify: true,
	sourcemap: "linked",
	plugins: [englishOnly, aot(routes, { target: "workerd" })],
};

if (process.argv.includes("--watch")) {
	const context = await esbuild.context(options);
	await context.watch();
	console.log("watching src → dist/index.js");
} else {
	await esbuild.build(options);
	console.log("built dist/index.js");
}
