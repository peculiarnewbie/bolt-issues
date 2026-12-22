import { Problem } from "@bolt-issues/core";
import { REPO_NAME_RE } from "./schemas";

/**
 * Git over HTTP, for cloning, fetching and pushing with one address:
 *
 *   /api/git/<repo>.git/info/refs?service=git-upload-pack|git-receive-pack
 *   /api/git/<repo>.git/git-upload-pack
 *   /api/git/<repo>.git/git-receive-pack
 *
 * Checks the caller's credential, trades it for a short-lived Artifacts
 * token and forwards the request. The caller never holds a token that can
 * write to Artifacts. A push is read far enough to see which refs it
 * updates, and refused before Artifacts sees it unless every one is
 * allowed.
 */

const ROUTE = /^\/api\/git\/([^/]+?)(?:\.git)?(\/.*)?$/;
export const MAX_COMMAND_BYTES = 64 * 1024;
export const ZERO = "0".repeat(40);
const OID = /^[0-9a-f]{40}$/;
const COMMAND = /^([0-9a-f]{40}) ([0-9a-f]{40}) ([^\0\n ]+)(?:\0([^\n]*))?\n?$/;

export type GitTarget = { repo: string; rest: string };

export function gitTarget(pathname: string): GitTarget | null {
	const match = ROUTE.exec(pathname);
	if (!match || !REPO_NAME_RE.test(match[1]!)) return null;
	return { repo: match[1]!, rest: match[2] ?? "" };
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

/** Why a push credential for one pull request can't make these updates. */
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

const pktLine = (bytes: Uint8Array) =>
	concat([
		new TextEncoder().encode(
			(bytes.length + 4).toString(16).padStart(4, "0"),
		),
		bytes,
	]);

/**
 * A refusal as Git's own push report, so that `git push` prints the reason
 * beside each ref. It hides the body of a plain error at this point.
 */
function reportRefused(
	commands: readonly ReceivePackCommand[],
	capabilities: readonly string[],
	reason: string,
): Response | null {
	// Also `report-status-v2`, which refuses in the same words.
	if (!capabilities.some((c) => c.startsWith("report-status"))) return null;
	const text = new TextEncoder();
	const flush = text.encode("0000");
	const report = concat([
		pktLine(text.encode("unpack ok\n")),
		...commands.map(({ ref }) =>
			pktLine(text.encode(`ng ${ref} ${reason}\n`)),
		),
		flush,
	]);
	// 900 bytes fits the smaller of the two side bands.
	const bands: Uint8Array[] = [];
	for (let at = 0; at < report.length; at += 900)
		bands.push(
			pktLine(concat([Uint8Array.of(1), report.subarray(at, at + 900)])),
		);
	const sideBand = capabilities.some((c) => c.startsWith("side-band"));
	return new Response(sideBand ? concat([...bands, flush]) : report, {
		headers: {
			"content-type": "application/x-git-receive-pack-result",
			"cache-control": "no-store",
		},
	});
}

/** The credential Git sent: a bearer token, or the password it asked for. */
export function gitSecret(request: Request): string | null {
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

/** What one request may do, and the Artifacts token it does it with. */
export type GitGrant = {
	remote: string;
	artifactsToken: string;
	/** Set for a write token, which is revoked when the request ends. */
	artifactsTokenId: string | null;
	/** Why a push is refused, or null to let it through. */
	refuse(commands: readonly ReceivePackCommand[]): Promise<string | null>;
	userId: string;
	via: string;
};

export type GitPushed = Pick<
	GitGrant,
	"artifactsTokenId" | "userId" | "via"
> & {
	repo: string;
	/** The updates Artifacts accepted. */
	pushed: ReceivePackCommand[];
};

export type GitProxyDeps = {
	/** Throws a `Problem`: 401 for a credential that isn't valid. */
	open(input: {
		repo: string;
		mode: "read" | "write";
		secret: string;
	}): Promise<GitGrant>;
	/** Called once a push request ends, however it ended. */
	complete(input: GitPushed): Promise<void>;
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

function relayed(response: Response): Headers {
	const headers = new Headers({ "cache-control": "no-store" });
	for (const name of GIT_HEADERS) {
		const value = response.headers.get(name);
		if (value !== null) headers.set(name, value);
	}
	return headers;
}

async function relay(response: Response) {
	const body = new Uint8Array(await response.arrayBuffer());
	return { body, headers: relayed(response), status: response.status };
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

/** Answers one Git request. */
export async function handleGitProxy(
	request: Request,
	target: GitTarget,
	deps: GitProxyDeps,
): Promise<Response> {
	const fetcher = deps.fetch ?? ((req: Request) => fetch(req));
	const advertise = target.rest === "/info/refs";
	const service = advertise
		? new URL(request.url).searchParams.get("service")
		: target.rest.slice(1);
	if (service !== "git-upload-pack" && service !== "git-receive-pack") {
		return plain(404, "Not a Git address. Use it with git clone or push.");
	}
	const write = service === "git-receive-pack";
	if (request.method !== (advertise ? "GET" : "POST")) {
		return plain(405, "Method not allowed.", {
			allow: advertise ? "GET" : "POST",
		});
	}

	const encoding = request.headers.get("content-encoding")?.trim() ?? "";
	if (!advertise) {
		if (
			request.headers.get("content-type") !==
			`application/x-${service}-request`
		) {
			return plain(415, `Not a ${service} request.`);
		}
		if (encoding !== "" && encoding !== "identity" && encoding !== "gzip") {
			return plain(415, `Content-Encoding ${encoding} isn't supported.`);
		}
		if (request.body === null) return plain(400, "The request is empty.");
	}

	const secret = gitSecret(request);
	if (secret === null) {
		return plain(401, "Use an access token as the password.", {
			"www-authenticate": REALM,
		});
	}

	let grant: GitGrant;
	try {
		grant = await deps.open({
			repo: target.repo,
			mode: write ? "write" : "read",
			secret,
		});
	} catch (error) {
		if (error instanceof Problem) {
			return plain(error.status, error.message, {
				...(error.status === 401 && { "www-authenticate": REALM }),
			});
		}
		console.error(`Opening ${target.repo} for Git failed`, error);
		return plain(503, "The credential couldn't be checked; try again.");
	}

	const remote = grant.remote.replace(/\/$/, "");
	const protocol = request.headers.get("git-protocol");
	const upstream = (body?: ReadableStream<Uint8Array>) =>
		fetcher(
			new Request(
				`${remote}/${advertise ? `info/refs?service=${service}` : service}`,
				{
					method: body ? "POST" : "GET",
					headers: {
						accept: body
							? `application/x-${service}-result`
							: "*/*",
						...(body && {
							"content-type": `application/x-${service}-request`,
						}),
						...(body &&
							encoding === "gzip" && {
								"content-encoding": "gzip",
							}),
						...(protocol && { "git-protocol": protocol }),
						authorization: `Bearer ${grant.artifactsToken}`,
						"user-agent":
							request.headers.get("user-agent") ?? "git/2",
					},
					...(body && { body, duplex: "half" }),
				} as RequestInit,
			),
		);
	const body = request.body as ReadableStream<Uint8Array>;
	const unanswered = (error: unknown) => {
		console.error(`Git ${service} for ${target.repo} failed`, error);
		return plain(502, "Artifacts didn't answer; try again.");
	};

	// A clone can be large, so it's streamed. Its token only reads.
	if (!write) {
		try {
			const answer = await upstream(advertise ? undefined : body);
			return new Response(answer.body, {
				status: answer.status,
				headers: relayed(answer),
			});
		} catch (error) {
			return unanswered(error);
		}
	}

	let pushed: ReceivePackCommand[] = [];
	try {
		if (advertise) {
			const answer = await relay(await upstream());
			return new Response(answer.body, answer);
		}
		const { parsed, forward } = await splitBody(body, encoding === "gzip");
		const refused =
			parsed.status === "complete"
				? await grant.refuse(parsed.commands)
				: `The push couldn't be read: ${parsed.status === "invalid" ? parsed.reason : "incomplete"}.`;
		if (refused !== null || parsed.status !== "complete") {
			void forward.cancel().catch(() => {});
			const reason = refused ?? "The push couldn't be read.";
			return (
				(parsed.status === "complete" &&
					reportRefused(
						parsed.commands,
						parsed.capabilities,
						reason,
					)) ||
				plain(403, reason)
			);
		}
		const answer = await relay(await upstream(forward));
		const sideBand = parsed.capabilities.some(
			(capability) =>
				capability === "side-band" || capability === "side-band-64k",
		);
		if (answer.status === 200) {
			pushed = parsed.commands.filter(({ ref }) =>
				reportAccepted(answer.body, ref, sideBand),
			);
		}
		return new Response(answer.body, answer);
	} catch (error) {
		return unanswered(error);
	} finally {
		await deps
			.complete({
				repo: target.repo,
				artifactsTokenId: grant.artifactsTokenId,
				userId: grant.userId,
				via: grant.via,
				pushed,
			})
			.catch((error: unknown) =>
				console.error(
					`Completing a push to ${target.repo} failed`,
					error,
				),
			);
	}
}
