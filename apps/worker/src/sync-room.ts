import { DurableObject } from "cloudflare:workers";
import type { RefStatus } from "@bolt-issues/core";
import type { Env } from "./env";

/** What the room sends: the team's new version, and a moved pull request. */
export type Poke = { version: number; ref?: RefStatus };

/**
 * One team's live sockets. It keeps no state: after a write, the Worker
 * pokes the room with the team's new version and the room forwards it to
 * every socket. Tabs pull when the version is newer than theirs. Pings are
 * answered by the runtime without waking the room.
 */
export class SyncRoom extends DurableObject<Env> {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		ctx.setWebSocketAutoResponse(
			new WebSocketRequestResponsePair("ping", "pong"),
		);
	}

	override async fetch(): Promise<Response> {
		const [client, server] = Object.values(new WebSocketPair());
		this.ctx.acceptWebSocket(server!);
		return new Response(null, { status: 101, webSocket: client! });
	}

	poke(message: Poke): void {
		const frame = JSON.stringify({ type: "poke", ...message });
		for (const socket of this.ctx.getWebSockets()) {
			try {
				socket.send(frame);
			} catch {
				// A closing socket; its tab pulls when it reconnects.
			}
		}
	}

	override webSocketMessage(): void {
		// Tabs only ping, which the runtime answers.
	}

	override webSocketClose(socket: WebSocket): void {
		try {
			socket.close();
		} catch {
			// Already closed.
		}
	}
}
