import type { TeamPull } from "@bolt-issues/core/wire";

export type LiveStatus = "connecting" | "live" | "offline";

export type LiveHandlers = {
	/** The team reached this version on the server. */
	version(version: number): void;
	status(status: LiveStatus): void;
	/** The socket (re)opened: pokes may have been missed, so pull. */
	opened(): void;
};

/**
 * Where rows come from. Today: an HTTP pull plus a poke socket. When Iris
 * ships, another source implements this and nothing above it changes.
 */
export interface SyncSource {
	pull(team: string, since: number | null): Promise<TeamPull>;
	/** Starts listening; returns the function that stops. */
	live(team: string, handlers: LiveHandlers): () => void;
}

const PING_MS = 25_000;
const MAX_BACKOFF_MS = 10_000;

export function httpSource(origin = location.origin): SyncSource {
	return {
		async pull(team, since) {
			const url = new URL(`/api/v1/sync/teams/${team}`, origin);
			if (since !== null) url.searchParams.set("since", String(since));
			const response = await fetch(url, { credentials: "same-origin" });
			if (!response.ok) {
				const problem = (await response.json().catch(() => null)) as {
					detail?: string;
				} | null;
				throw new Error(
					problem?.detail ?? `Pull failed (${response.status}).`,
				);
			}
			return (await response.json()) as TeamPull;
		},

		live(team, handlers) {
			const url = new URL(`/api/v1/sync/teams/${team}/live`, origin);
			url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
			let socket: WebSocket | null = null;
			let ping: ReturnType<typeof setInterval> | undefined;
			let retry: ReturnType<typeof setTimeout> | undefined;
			let backoff = 500;
			let stopped = false;

			const connect = () => {
				if (stopped) return;
				handlers.status("connecting");
				const ws = new WebSocket(url);
				socket = ws;
				ws.onopen = () => {
					backoff = 500;
					handlers.status("live");
					handlers.opened();
					ping = setInterval(() => ws.send("ping"), PING_MS);
				};
				ws.onmessage = (event) => {
					if (event.data === "pong") return;
					try {
						const message = JSON.parse(String(event.data)) as {
							type?: string;
							version?: number;
						};
						if (
							message.type === "poke" &&
							typeof message.version === "number"
						) {
							handlers.version(message.version);
						}
					} catch {
						// Not ours.
					}
				};
				ws.onclose = () => {
					clearInterval(ping);
					if (stopped) return;
					handlers.status("offline");
					retry = setTimeout(connect, backoff);
					backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
				};
			};

			connect();
			return () => {
				stopped = true;
				clearInterval(ping);
				clearTimeout(retry);
				socket?.close();
			};
		},
	};
}
