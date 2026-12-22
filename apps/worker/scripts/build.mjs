// Bundles the Worker with Elysia's ahead-of-time compiler. workerd forbids
// generating code from strings, so Elysia can't compile routes at runtime.
//
// The compiler imports src/app.ts under Bun to read its routes, so app.ts
// and everything it imports must not import `cloudflare:*` modules at
// runtime (types are fine). src/index.ts holds those.
//
//   bun scripts/build.mjs [--watch]
import { selectTools } from "../../selection.ts";
import baseline from "./operations.json" with { type: "json" };
import { dirname } from "node:path";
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
const issues = tools.includes("issues");
const git = tools.includes("git");
const [entry, routes] =
	issues && git
		? ["src/full-index.ts", "src/full-app.ts"]
		: issues
			? ["src/index.ts", "src/app.ts"]
			: git
				? ["src/git-index.ts", "src/git-app.ts"]
				: ["src/empty.ts", "src/empty-app.ts"];
// Check the same route graph that the ahead-of-time compiler will consume.
const { checkContract } = await import("@bolt-issues/api");
const { app } = await import("../" + routes);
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
for (const id of baseline.issues)
	if (published.has(id) !== issues)
		violations.push("Wrong profile for " + id);
for (const id of baseline.git)
	if (published.has(id) !== git) violations.push("Wrong profile for " + id);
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
