import { Problem } from "@bolt-issues/core";
import { prRef, REPO_NAME_RE } from "./schemas";

/**
 * Git smart-HTTP push proxy for pull requests:
 *
 *   GET  /api/repos/<repo>/prs/<n>/git/info/refs?service=git-receive-pack
 *   POST /api/repos/<repo>/prs/<n>/git/git-receive-pack
 *
 * Verifies a short-lived scoped push credential (`bolt_pr_...`), trades it for
 * a single-request Artifacts write token, enforces that ONLY `refs/pr/<n>/head`
 * is updated (never `main`, never deleted, never multiple refs), forwards to
 * Artifacts, revokes the Artifacts token, and records the updated PR head.
 */

const ROUTE = /^\/api\/repos\/([^/]+)\/prs\/(\d{1,7})\/git(\/.*)?$/;
export const MAX_COMMAND_BYTES = 64 * 1024;
const ZERO = "0".repeat(40);
const OID = /^[0-9a-f]{40}$/;
const COMMAND = /^([0-9a-f]{40}) ([0-9a-f]{40}) ([^\0\n ]+)(?:\0([^\n]*))?\n?$/;

export type PrGitTarget = {
	repo: string;
	number: number;
	rest: string;
};

export function prGitTarget(pathname: string): PrGitTarget | null {
	const match = ROUTE.exec(pathname);
	if (!match) return null;
	const repo = match[1]!;
	const number = Number(match[2]);
	if (!REPO_NAME_RE.test(repo) || number < 1) return null;
	return { repo, number, rest: match[3] ?? "" };
}

export type ReceivePackCommand = {
	old: string;
	new: string;
	ref: string;
};

export type ParsedCommands =
	| { status: "incomplete" }
	| { status: "invalid"; reason: string }
	| {
			status: "complete";
			commands: ReceivePackCommand[];
			capabilities: string[];
	  };

export function parseReceivePackCommands(bytes: Uint8Array): ParsedCommands {
	const text = new TextDecoder();
	const commands: ReceivePackCommand[] = [];
	let capabilities: string[] = [];
	let at = 0;
	for (;;) {
		if (at + 4 > bytes.length) {
			return at + 4 > MAX_COMMAND_BYTES
				? { status: "invalid", reason: "too many commands" }
				: { status: "incomplete" };
		}
		const hex = text.decode(bytes.subarray(at, at + 4));
		if (!/^[0-9a-f]{4}$/.test(hex)) {
			return { status: "invalid", reason: "not a pkt-line" };
		}
		const size = Number.parseInt(hex, 16);
		if (size === 0) return { status: "complete", commands, capabilities };
		if (size < 4 || size > 65520) {
			return { status: "invalid", reason: "invalid pkt-line length" };
		}
		if (at + size > bytes.length) {
			return at + size > MAX_COMMAND_BYTES
				? { status: "invalid", reason: "too many commands" }
				: { status: "incomplete" };
		}
		const line = text.decode(bytes.subarray(at + 4, at + size));
		at += size;
		if (commands.length === 0 && /^shallow [0-9a-f]{40}\n?$/.test(line)) {
			continue;
		}
		const command = COMMAND.exec(line);
		if (!command) {
			return {
				status: "invalid",
				reason: line.startsWith("push-cert")
					? "signed pushes aren't supported"
					: "not a ref update",
			};
		}
		if (commands.length === 0) {
			capabilities = (command[4] ?? "").split(" ").filter(Boolean);
		} else if (command[4] !== undefined) {
			return { status: "invalid", reason: "not a ref update" };
		}
		commands.push({ old: command[1]!, new: command[2]!, ref: command[3]! });
	}
}

export function refusal(
	commands: readonly ReceivePackCommand[],
	ref: string,
): string | null {
	if (commands.length === 0) return null;
	if (commands.length !== 1) return `Push one ref, ${ref}, at a time.`;
	const [command] = commands as [ReceivePackCommand];
	if (command.ref !== ref) {
		return `This pull request takes pushes to ${ref} only, not ${command.ref}.`;
	}
	if (!OID.test(command.new) || command.new === ZERO) {
		return `${ref} can't be deleted.`;
	}
	if (!OID.test(command.old)) return "Not a ref update.";
	return null;
}

function pktLines(bytes: Uint8Array): Uint8Array[] {
	const text = new TextDecoder();
	const lines: Uint8Array[] = [];
	let at = 0;
	while (at + 4 <= bytes.length) {
		const size = Number.parseInt(
			text.decode(bytes.subarray(at, at + 4)),
			16,
		);
		if (!Number.isInteger(size) || size < 0) break;
		if (size < 4) {
			at += 4;
			continue;
		}
		if (at + size > bytes.length) break;
		lines.push(bytes.subarray(at + 4, at + size));
		at += size;
	}
	return lines;
}

const concat = (parts: readonly Uint8Array[]) => {
	const out = new Uint8Array(
		parts.reduce((sum, part) => sum + part.length, 0),
	);
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
};

export function reportAccepted(
	body: Uint8Array,
	ref: string,
	sideBand: boolean,
): boolean {
	const text = new TextDecoder();
	let lines = pktLines(body);
	if (sideBand) {
		lines = pktLines(
			concat(
				lines
					.filter((line) => line[0] === 1)
					.map((line) => line.subarray(1)),
			),
		);
	}
	const report = lines.map((line) => text.decode(line).replace(/\n$/, ""));
	return (
		report.includes("unpack ok") &&
		report.includes(`ok ${ref}`) &&
		!report.some((line) => line.startsWith(`ng ${ref}`))
	);
}

/** Extracts the push credential from `Authorization: Bearer` or `Basic`. */
export function pushToken(request: Request): string | null {
	const header = request.headers.get("authorization")?.trim() ?? "";
	const bearer = /^Bearer +(\S+)$/i.exec(header);
	if (bearer) return bearer[1]!;
	const basic = /^Basic +([A-Za-z0-9+/=]+)$/i.exec(header);
	if (!basic) return null;
	let decoded: string;
	try {
		decoded = atob(basic[1]!);
	} catch {
		return null;
	}
	const colon = decoded.indexOf(":");
	const password = colon === -1 ? "" : decoded.slice(colon + 1);
	return (
		password || (colon === -1 ? decoded : decoded.slice(0, colon)) || null
	);
}

export type PrPushGrant = {
	remote: string;
	artifactsToken: string;
	artifactsTokenId: string;
	ref: string;
	userId: string;
	via: string;
};

export type PrGitProxyDeps = {
	verify(input: {
		repo: string;
		number: number;
		token: string;
	}): Promise<PrPushGrant>;
	complete(input: {
		repo: string;
		number: number;
		artifactsTokenId: string;
		head: string | null;
		previousHead?: string | null;
		actorId?: string | null;
		via?: string | null;
	}): Promise<void>;
	fetch?: (request: Request) => Promise<Response>;
};

const REALM = 'Basic realm="Bolt Git"';
const plain = (
	status: number,
	message: string,
	headers: Record<string, string> = {},
) =>
	new Response(`${message}\n`, {
		status,
		headers: {
			"content-type": "text/plain; charset=utf-8",
			"cache-control": "no-store",
			...headers,
		},
	});

const GIT_HEADERS = ["content-type", "cache-control", "expires", "pragma"];

async function relay(response: Response) {
	const body = new Uint8Array(await response.arrayBuffer());
	const headers = new Headers({ "cache-control": "no-store" });
	for (const name of GIT_HEADERS) {
		const value = response.headers.get(name);
		if (value !== null) headers.set(name, value);
	}
	return { body, headers, status: response.status };
}

type ByteReader = {
	read(): Promise<{ done: boolean; value?: Uint8Array | undefined }>;
	cancel(reason?: unknown): Promise<void>;
};

async function readCommands(
	reader: ByteReader,
): Promise<{ parsed: ParsedCommands; chunks: Uint8Array[] }> {
	const chunks: Uint8Array[] = [];
	let bytes = new Uint8Array(0);
	for (;;) {
		const parsed = parseReceivePackCommands(bytes);
		if (parsed.status !== "incomplete") return { parsed, chunks };
		const { done, value } = await reader.read();
		if (done || !value) {
			return {
				parsed: {
					status: "invalid",
					reason: "the request ended early",
				},
				chunks,
			};
		}
		chunks.push(value);
		bytes = concat([bytes, value]);
	}
}

const replay = (chunks: readonly Uint8Array[], reader: ByteReader) =>
	new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(chunk);
		},
		async pull(controller) {
			const { done, value } = await reader.read();
			if (done || !value) controller.close();
			else controller.enqueue(value);
		},
		cancel(reason) {
			return reader.cancel(reason);
		},
	});

async function splitBody(
	body: ReadableStream<Uint8Array>,
	gzip: boolean,
): Promise<{ parsed: ParsedCommands; forward: ReadableStream<Uint8Array> }> {
	if (!gzip) {
		const reader = body.getReader();
		const { parsed, chunks } = await readCommands(reader);
		return { parsed, forward: replay(chunks, reader) };
	}
	const [forward, inspect] = body.tee();
	const reader = inspect
		.pipeThrough(
			new DecompressionStream("gzip") as unknown as ReadableWritablePair<
				Uint8Array,
				Uint8Array
			>,
		)
		.getReader();
	const { parsed } = await readCommands(reader).catch(() => ({
		parsed: {
			status: "invalid",
			reason: "the body isn't gzip",
		} satisfies ParsedCommands,
	}));
	void reader.cancel().catch(() => {});
	return { parsed, forward };
}

/** Handles one Git smart-HTTP push request to `refs/pr/<number>/head`. */
export async function handlePrGitProxy(
	request: Request,
	target: PrGitTarget,
	deps: PrGitProxyDeps,
): Promise<Response> {
	const fetcher = deps.fetch ?? ((req: Request) => fetch(req));
	const url = new URL(request.url);
	const ref = prRef(target.number);
	const advertise = target.rest === "/info/refs";
	const receive = target.rest === "/git-receive-pack";
	const service = url.searchParams.get("service");

	if (
		target.rest === "/git-upload-pack" ||
		(advertise && service === "git-upload-pack")
	) {
		return plain(
			403,
			"Fetch from the repo's remote with a read credential; this address only takes pushes.",
		);
	}
	if (advertise ? service !== "git-receive-pack" : !receive) {
		return plain(404, "Not a Git push address.");
	}
	if (request.method !== (advertise ? "GET" : "POST")) {
		return plain(405, "Method not allowed.", {
			allow: advertise ? "GET" : "POST",
		});
	}

	const encoding = request.headers.get("content-encoding")?.trim() ?? "";
	if (receive) {
		if (
			request.headers.get("content-type") !==
			"application/x-git-receive-pack-request"
		) {
			return plain(415, "Not a Git receive-pack request.");
		}
		if (encoding !== "" && encoding !== "identity" && encoding !== "gzip") {
			return plain(415, `Content-Encoding ${encoding} isn't supported.`);
		}
		if (request.body === null) return plain(400, "The push is empty.");
	}

	const token = pushToken(request);
	if (token === null) {
		return plain(401, "Sign in with a push credential.", {
			"www-authenticate": REALM,
		});
	}

	let grant: PrPushGrant;
	try {
		grant = await deps.verify({
			repo: target.repo,
			number: target.number,
			token,
		});
	} catch (error) {
		if (error instanceof Problem) {
			const status = error.status === 403 ? 401 : error.status;
			return plain(status, error.message, {
				...(status === 401 && { "www-authenticate": REALM }),
			});
		}
		return plain(503, "Push verification failed; try again.");
	}

	const remote = grant.remote.replace(/\/$/, "");
	const upstream = (
		path: string,
		headers: Record<string, string>,
		body?: ReadableStream<Uint8Array>,
	) =>
		fetcher(
			new Request(`${remote}${path}`, {
				method: body ? "POST" : "GET",
				headers: {
					...headers,
					authorization: `Bearer ${grant.artifactsToken}`,
					"user-agent": request.headers.get("user-agent") ?? "git/2",
				},
				...(body && { body, duplex: "half" }),
			} as RequestInit),
		);

	let pushed: { head: string; previousHead: string | null } | null = null;
	try {
		if (advertise) {
			const answer = await relay(
				await upstream("/info/refs?service=git-receive-pack", {
					accept: "*/*",
				}),
			);
			return new Response(answer.body, answer);
		}
		const { parsed, forward } = await splitBody(
			request.body as ReadableStream<Uint8Array>,
			encoding === "gzip",
		);
		const refused =
			parsed.status === "complete"
				? refusal(parsed.commands, ref)
				: `The push couldn't be read: ${parsed.status === "invalid" ? parsed.reason : "incomplete"}.`;
		if (refused !== null || parsed.status !== "complete") {
			void forward.cancel().catch(() => {});
			return plain(403, refused ?? "The push couldn't be read.");
		}
		const answer = await relay(
			await upstream(
				"/git-receive-pack",
				{
					"content-type": "application/x-git-receive-pack-request",
					accept: "application/x-git-receive-pack-result",
					...(encoding === "gzip" && { "content-encoding": "gzip" }),
				},
				forward,
			),
		);
		const [command] = parsed.commands;
		const sideBand = parsed.capabilities.some(
			(capability) =>
				capability === "side-band" || capability === "side-band-64k",
		);
		if (
			command !== undefined &&
			answer.status === 200 &&
			reportAccepted(answer.body, ref, sideBand)
		) {
			pushed = {
				head: command.new,
				previousHead: command.old === ZERO ? null : command.old,
			};
		}
		return new Response(answer.body, answer);
	} catch (error) {
		console.error(
			`Push proxy for ${target.repo}#${target.number} failed`,
			error,
		);
		return plain(502, "Artifacts didn't answer the push; try again.");
	} finally {
		await deps
			.complete({
				repo: target.repo,
				number: target.number,
				artifactsTokenId: grant.artifactsTokenId,
				head: pushed?.head ?? null,
				...(pushed && { previousHead: pushed.previousHead }),
				actorId: grant.userId,
				via: grant.via,
			})
			.catch((error: unknown) =>
				console.error(
					`Completing push for ${target.repo}#${target.number} failed`,
					error,
				),
			);
	}
}
