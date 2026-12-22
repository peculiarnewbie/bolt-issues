import { AppRunner as Runner } from "@kuau/apps/runner";
import { codeStore } from "./app-code";
import type { Env } from "./env";

export { AppFiles, AppLogs } from "@kuau/apps/runner";

/** Runs one app's servers (modules/apps/src/runner.ts). */
export class AppRunner extends Runner<Env> {
	protected override code() {
		return codeStore(this.env);
	}
}
