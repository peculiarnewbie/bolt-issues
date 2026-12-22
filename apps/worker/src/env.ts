import type { AuthEnv } from "@bolt-issues/auth";
import type { ArtifactsWorkerBinding } from "@bolt-issues/git";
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
