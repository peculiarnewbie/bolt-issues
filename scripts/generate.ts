/**
 * `bun run generate [--name <name>]` in a package: drizzle-kit writes the
 * SQL for the package's schema changes, then scripts/migrations.ts turns it
 * into the migrations the Worker applies.
 */
// Core's original combined baseline is frozen for upgrades. Its split
// histories own every subsequent change, including fresh installations.
const split = [...new Bun.Glob("drizzle.*.config.ts").scanSync(".")].sort();
const configs = split.length ? split : ["drizzle.config.ts"];
for (const config of configs) {
	const kit = Bun.spawnSync(
		[
			"bun",
			"x",
			"drizzle-kit",
			"generate",
			`--config=${config}`,
			...process.argv.slice(2),
		],
		{ stdio: ["inherit", "inherit", "inherit"] },
	);
	if (kit.exitCode !== 0) process.exit(kit.exitCode ?? 1);
}
await import("./migrations");
