import type { AppServer } from "./snapshot";

// Apart from runner.ts, which imports `cloudflare:workers` and so can't be
// reached from the routes (see AGENTS.md).

export type LogLine = {
	at: string;
	level: "debug" | "info" | "log" | "warn" | "error";
	message: string;
};

/** Says whose data a request is for: `live`, or a commit. */
export const DATA_HEADER = "x-app-data";

export type OpenApp = {
	app: { id: string; name: string };
	data: string;
	server: AppServer | null;
};

/** The Durable Object that runs one app, as the rest of the Worker calls it. */
export type AppRunnerStub = {
	/** Makes this server the one that answers for `data`. */
	open(input: OpenApp): Promise<void>;
	fetch(request: Request): Promise<Response>;
	logs(data: string): Promise<LogLine[]>;
	/** Deletes every byte the app saved. */
	remove(appId: string): Promise<void>;
};
