import type { AuthEnv } from "@bolt-issues/auth";
import type { ArtifactsWorkerBinding } from "@bolt-issues/git";
import type { AppRunner } from "./app-runner";
import type { SyncRoom } from "./sync-room";

/**
 * The Worker's bindings, as cloudflare.config.ts declares them, and the
 * sign-in variables (README, "Sign-in"). Access and cookie sign-in are alternatives.
 */
export interface Env extends AuthEnv {
	DB: D1Database;
	ACCESS_POLICY?: string;
	RELEASE?: WorkerVersionMetadata;
	SYNC_ROOM?: DurableObjectNamespace<SyncRoom>;
	ARTIFACTS?: ArtifactsWorkerBinding;
	MEDIA?: R2Bucket;
	/** What apps are served from, and the files they save. */
	APPS?: R2Bucket;
	APP_RUNNER?: DurableObjectNamespace<AppRunner>;
	/** Loads apps' servers, each into an isolate of its own. */
	LOADER?: WorkerLoader;
	/** Turns on email codes, with EMAIL_FROM as the sender. */
	EMAIL?: SendEmail;
	EMAIL_FROM?: string;
}

type WorkerEnv = Env;

declare global {
	namespace Cloudflare {
		interface Env extends WorkerEnv {}
	}
}
