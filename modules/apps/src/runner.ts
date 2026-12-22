import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import type { CodeStore } from "@bolt-issues/core";
import { DATA_HEADER, type LogLine, type OpenApp } from "./runner-types";
import { MAX_SERVER_BYTES, openFile, type AppServer } from "./snapshot";

/** Bindings the runner and its two entrypoints need. */
export interface RunnerEnv {
	APPS?: R2Bucket;
	LOADER?: WorkerLoader;
	APP_RUNNER?: DurableObjectNamespace<AppRunner<RunnerEnv>>;
}
type Props = { appId: string; data: string };
type Loopback = Record<
	"AppFiles" | "AppLogs",
	(options: { props: Props }) => Fetcher
>;

/** Part of the loader's cache key: raise it when what a server gets changes. */
const REVISION = 1;
const PREVIEW_DAYS = 30;
const LOG_LINES = 500;
const LINE_CHARS = 4000;
const MAX_STORED_BYTES = 32 * 1024 * 1024;

/**
 * Runs one app's servers. Each is a facet: the app's own `App` class with
 * its own SQLite database, loaded from the repository into an isolate with
 * no network and no bindings but `FILES`. The live app is one facet and
 * each commit someone opens is another, so trying a version can't touch
 * live data.
 *
 * What the live facet runs changes only when someone opens a newer
 * version, never per request, or old and new tabs would restart it by
 * turns.
 */
export abstract class AppRunner<
	Env extends RunnerEnv,
> extends DurableObject<Env> {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		ctx.storage.sql.exec(
			"CREATE TABLE IF NOT EXISTS servers (data TEXT PRIMARY KEY, app TEXT NOT NULL, server TEXT, opened_at INTEGER NOT NULL);" +
				"CREATE TABLE IF NOT EXISTS logs (id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL, at TEXT NOT NULL, level TEXT NOT NULL, message TEXT NOT NULL);" +
				"CREATE INDEX IF NOT EXISTS logs_data ON logs (data, id)",
		);
	}

	/** The Worker's subclass knows which module hosts the repositories. */
	protected abstract code(): CodeStore;

	#server(data: string): { app: OpenApp["app"]; server: AppServer } | null {
		const [row] = this.ctx.storage.sql.exec<{
			app: string;
			server: string | null;
		}>("SELECT app, server FROM servers WHERE data = ?", data);
		return row?.server
			? { app: JSON.parse(row.app), server: JSON.parse(row.server) }
			: null;
	}

	async open({ app, data, server }: OpenApp): Promise<void> {
		const { sql } = this.ctx.storage;
		const before = this.#server(data)?.server;
		sql.exec(
			"INSERT OR REPLACE INTO servers (data, app, server, opened_at) VALUES (?, ?, ?, ?)",
			data,
			JSON.stringify(app),
			server && JSON.stringify(server),
			Date.now(),
		);
		// Its storage stays. The next request starts the new code on it.
		if (
			before &&
			(before.id !== server?.id || before.entry !== server.entry)
		)
			this.ctx.facets.abort(data, new Error("A new version is live."));
		const old = sql
			.exec<{ data: string }>(
				"SELECT data FROM servers WHERE data != 'live' AND opened_at < ?",
				Date.now() - PREVIEW_DAYS * 86_400_000,
			)
			.toArray();
		for (const preview of old) await this.#drop(app.id, preview.data);
	}

	async #drop(appId: string, data: string) {
		const bucket = this.env.APPS!;
		const prefix = filesPrefix({ appId, data });
		for (;;) {
			const { objects, truncated } = await bucket.list({ prefix });
			if (objects.length)
				await bucket.delete(objects.map(({ key }) => key));
			if (!truncated) break;
		}
		this.ctx.facets.delete(data);
		this.ctx.storage.sql.exec("DELETE FROM logs WHERE data = ?", data);
		this.ctx.storage.sql.exec("DELETE FROM servers WHERE data = ?", data);
	}

	async remove(appId: string): Promise<void> {
		const rows = this.ctx.storage.sql
			.exec<{ data: string }>("SELECT data FROM servers")
			.toArray();
		for (const { data } of rows) await this.#drop(appId, data);
	}

	async #load(
		app: OpenApp["app"],
		server: AppServer,
		props: Props,
	): Promise<WorkerLoaderWorkerCode> {
		const store = { bucket: this.env.APPS!, code: this.code() };
		let bytes = 0;
		const modules = Object.fromEntries(
			await Promise.all(
				Object.entries(server.modules).map(async ([path, id]) => {
					const file = await openFile(store, app.name, id);
					if (!file) throw new Error(`${path} is missing.`);
					bytes += file.size;
					if (bytes > MAX_SERVER_BYTES)
						throw new Error(
							"The server's modules add up to more than 4 MiB.",
						);
					const body = new Response(file.body);
					return [path, await moduleOf(path, body)] as const;
				}),
			),
		);
		const loopback = this.ctx.exports as unknown as Loopback;
		return {
			compatibilityDate: "2026-11-30",
			mainModule: server.entry,
			modules,
			env: { FILES: loopback.AppFiles({ props }) },
			globalOutbound: null,
			limits: { cpuMs: 30_000, subRequests: 50 },
			tails: [loopback.AppLogs({ props })],
		};
	}

	override async fetch(request: Request): Promise<Response> {
		const data = request.headers.get(DATA_HEADER) ?? "";
		const found = this.#server(data);
		if (!found)
			return Response.json(
				{ status: 404, detail: "This version has no server." },
				{ status: 404 },
			);
		const { app, server } = found;
		const props = { appId: app.id, data };
		try {
			const facet = this.ctx.facets.get(data, () => ({
				class: this.env
					.LOADER!.get(
						[REVISION, app.id, data, server.id, server.entry].join(
							":",
						),
						() => this.#load(app, server, props),
					)
					.getDurableObjectClass("App"),
				id: data,
			}));
			return await facet.fetch(request);
		} catch (error) {
			const message =
				error instanceof Error ? error.message : String(error);
			// What it throws while it runs reaches the logs by itself. What
			// stops it from starting doesn't.
			this.record(data, [
				{
					at: new Date().toISOString(),
					level: "error",
					message: `The server didn't answer ${request.method} ${new URL(request.url).pathname}: ${message}`,
				},
			]);
			return Response.json(
				{ status: 500, detail: `The app's server failed: ${message}` },
				{ status: 500 },
			);
		}
	}

	record(data: string, lines: LogLine[]): void {
		const { sql } = this.ctx.storage;
		for (const { at, level, message } of lines)
			sql.exec(
				"INSERT INTO logs (data, at, level, message) VALUES (?, ?, ?, ?)",
				data,
				at,
				level,
				message.slice(0, LINE_CHARS),
			);
		sql.exec(
			"DELETE FROM logs WHERE data = ? AND id <= (SELECT id FROM logs WHERE data = ? ORDER BY id DESC LIMIT 1 OFFSET ?)",
			data,
			data,
			LOG_LINES,
		);
	}

	async logs(data: string): Promise<LogLine[]> {
		return this.ctx.storage.sql
			.exec<LogLine>(
				"SELECT at, level, message FROM logs WHERE data = ? ORDER BY id",
				data,
			)
			.toArray();
	}
}

async function moduleOf(
	path: string,
	body: Response,
): Promise<WorkerLoaderModule> {
	if (path.endsWith(".wasm")) return { wasm: await body.arrayBuffer() };
	if (path.endsWith(".json")) return { json: await body.json() };
	const text = await body.text();
	return /\.m?js$/.test(path) ? { js: text } : { text };
}

const filesPrefix = ({ appId, data }: Props) => `data/${appId}/${data}/`;

/**
 * `env.FILES` in an app's server: its own files, in the deployment's
 * bucket. The app can't see the prefix that keeps it to them.
 */
export class AppFiles extends WorkerEntrypoint<RunnerEnv, Props> {
	#key(name: string) {
		if (typeof name !== "string" || !name || name.length > 500)
			throw new Error("Name the file with 1 to 500 characters.");
		return filesPrefix(this.ctx.props) + name;
	}

	/** The file as a response to read or return, or null. */
	async get(name: string): Promise<Response | null> {
		const object = await this.env.APPS!.get(this.#key(name));
		if (!object) return null;
		return new Response(object.body, {
			headers: {
				"content-type":
					object.httpMetadata?.contentType ??
					"application/octet-stream",
				"content-length": String(object.size),
				etag: object.httpEtag,
			},
		});
	}

	async put(
		name: string,
		value: string | ArrayBuffer | ArrayBufferView | Blob | ReadableStream,
		options: { type?: string } = {},
	): Promise<{ name: string; size: number }> {
		const key = this.#key(name);
		// R2 needs the length up front, which a stream doesn't have.
		const bytes = await new Response(value as string).arrayBuffer();
		if (bytes.byteLength > MAX_STORED_BYTES)
			throw new Error("A file can be 32 MiB at most.");
		await this.env.APPS!.put(key, bytes, {
			httpMetadata: {
				contentType: String(options.type ?? "application/octet-stream"),
			},
		});
		return { name, size: bytes.byteLength };
	}

	async delete(name: string): Promise<void> {
		await this.env.APPS!.delete(this.#key(name));
	}

	/** Up to 1,000 at a time: pass `next` as `after` for more. */
	async list(options: { prefix?: string; after?: string } = {}) {
		const root = filesPrefix(this.ctx.props);
		const { objects, truncated } = await this.env.APPS!.list({
			prefix: root + (options.prefix ?? ""),
			...(options.after && { startAfter: root + options.after }),
		});
		const files = objects.map(({ key, size, uploaded }) => ({
			name: key.slice(root.length),
			size,
			uploadedAt: uploaded.toISOString(),
		}));
		return { files, next: truncated ? files.at(-1)!.name : null };
	}
}

const LEVELS = ["debug", "info", "log", "warn", "error"] as const;
const show = (value: unknown): string => {
	if (typeof value === "string") return value;
	try {
		return JSON.stringify(value) ?? String(value);
	} catch {
		return String(value);
	}
};

/** Receives what an app's server printed and threw after each request. */
export class AppLogs extends WorkerEntrypoint<RunnerEnv, Props> {
	override async tail(events: TraceItem[]): Promise<void> {
		const lines: LogLine[] = [];
		for (const event of events) {
			for (const { timestamp, level, message } of event.logs)
				lines.push({
					at: new Date(timestamp).toISOString(),
					level: LEVELS.find((name) => name === level) ?? "log",
					message: Array.isArray(message)
						? message.map(show).join(" ")
						: show(message),
				});
			for (const { timestamp, name, message } of event.exceptions)
				lines.push({
					at: new Date(timestamp).toISOString(),
					level: "error",
					message: `${name}: ${message}`,
				});
			if (!["ok", "exception", "canceled"].includes(event.outcome))
				lines.push({
					at: new Date(
						event.eventTimestamp ?? Date.now(),
					).toISOString(),
					level: "error",
					message: `The server was stopped: ${event.outcome}.`,
				});
		}
		if (!lines.length) return;
		const { appId, data } = this.ctx.props;
		const runner = this.env.APP_RUNNER!;
		await runner
			.get(runner.idFromName(appId))
			.record(data, lines.slice(0, 200));
	}
}
