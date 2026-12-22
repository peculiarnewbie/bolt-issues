import { AppRunner as Runner } from "@bolt-issues/apps/runner";
import { codeStore } from "./app-code";
import type { Env } from "./env";

export { AppFiles, AppLogs } from "@bolt-issues/apps/runner";

/** Runs one app's servers (modules/apps/src/runner.ts). */
export class AppRunner extends Runner<Env> {
	protected override code() {
		return codeStore(this.env);
	}
}
