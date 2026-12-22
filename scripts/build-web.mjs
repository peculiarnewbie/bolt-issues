import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { selectUi, webAppDir } from "../apps/selection.ts";

const ui = selectUi(process.env.KUAU_UI);
const dir = webAppDir(ui);
const root = join(import.meta.dirname, "..");
const cwd = join(root, dir);

if (!existsSync(cwd)) {
	console.error(`UI app directory not found for KUAU_UI=${ui}: ${dir}`);
	process.exit(1);
}

const result = spawnSync("bun", ["run", "build"], {
	cwd,
	stdio: "inherit",
});
if (result.error) {
	console.error(result.error);
	process.exit(1);
}
process.exit(result.status ?? 1);
