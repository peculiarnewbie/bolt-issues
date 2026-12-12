// Test the packed public exports in a fresh project, then run that project's
// Worker with local D1. Only the test runner can see the monorepo.
import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { Miniflare } from "miniflare";

const root = join(import.meta.dirname, "../../..");
const dir = await mkdtemp(join(tmpdir(), "embedded-issues-"));

function run(cwd, ...args) {
	const result = Bun.spawnSync(["bun", ...args], {
		cwd,
		stdout: "inherit",
		stderr: "inherit",
	});
	assert.equal(result.exitCode, 0, `bun ${args.join(" ")} failed`);
}

try {
	await cp(join(root, "examples/embedded-issues"), dir, { recursive: true });
	for (const pkg of ["core", "client"]) {
		run(
			join(root, "packages", pkg),
			"pm",
			"pack",
			"--quiet",
			"--filename",
			join(dir, `${pkg}.tgz`),
		);
	}
	const { devDependencies } = await Bun.file(
		join(root, "package.json"),
	).json();
	await Bun.write(
		join(dir, "package.json"),
		JSON.stringify({
			private: true,
			dependencies: {
				"@bolt-issues/core": "file:./core.tgz",
				"@bolt-issues/client": "file:./client.tgz",
			},
			devDependencies: {
				"@cloudflare/workers-types":
					devDependencies["@cloudflare/workers-types"],
			},
		}),
	);
	const { compilerOptions } = await Bun.file(
		join(root, "tsconfig.base.json"),
	).json();
	await Bun.write(
		join(dir, "tsconfig.json"),
		JSON.stringify({
			compilerOptions: {
				...compilerOptions,
				types: ["@cloudflare/workers-types"],
			},
			include: ["*.ts"],
		}),
	);
	run(dir, "install", "--ignore-scripts");
	run(dir, "check");
	for (const pkg of ["solid-js", "elysia", "@bolt-issues/auth"]) {
		assert.equal(
			await Bun.file(
				join(dir, "node_modules", pkg, "package.json"),
			).exists(),
			false,
			`unexpected ${pkg}`,
		);
	}

	const { outputFiles } = await build({
		absWorkingDir: dir,
		entryPoints: ["probe.ts"],
		bundle: true,
		format: "esm",
		platform: "browser",
		target: "es2024",
		write: false,
		minify: true,
	});
	const mf = new Miniflare({
		cf: false,
		workers: [
			{
				config: {
					name: "embedded-issues",
					compatibilityDate: "2026-01-01",
					manifest: {
						mainModule: "probe.js",
						modules: {
							"probe.js": {
								type: "esm",
								contents: outputFiles[0].text,
							},
						},
					},
					env: { ISSUES: { type: "d1", id: "issues" } },
				},
			},
		],
	});
	try {
		const response = await fetch(await mf.ready);
		if (!response.ok) throw new Error(await response.text());
		const result = await response.json();
		assert.deepEqual(result, {
			key: "WEB-1",
			conflict: "jane",
			mode: "delta",
			claimedBy: "Build agent",
			commentBy: "Build agent",
			released: true,
			version: 6,
			extra: [],
			draft: "Draft",
			confirmed: "Server",
			priority: 2,
			restored: "Server",
		});
		console.log("Embedded Issues passed on local D1", result);
	} finally {
		await mf.dispose();
	}
} finally {
	await rm(dir, { recursive: true, force: true });
}
