import type { Actor, Permission } from "@bolt-issues/api";
import { Problem } from "@bolt-issues/core";
import { isPassive, pathOf } from "./paths";
import { objectKey, type MediaService } from "./service";

export type MediaDeps = {
	media: MediaService;
	bucket: R2Bucket;
	/** The caller, or a `Problem` that says why there's none. */
	caller(): Promise<Actor>;
};

const headersOf = (extra: Record<string, string> = {}) =>
	new Headers({ "x-content-type-options": "nosniff", ...extra });

const problem = (status: number, detail: string) =>
	Response.json(
		{ type: "about:blank", status, detail },
		{
			status,
			headers: headersOf({
				"content-type": "application/problem+json",
				"cache-control": "no-store",
			}),
		},
	);

/**
 * Files themselves, outside the JSON API because their bodies are streams:
 *
 *   GET, HEAD /media/<path>                     the latest upload
 *   GET, HEAD /media/<path>?v=<version>         one upload, forever
 *   PUT       /media/<path>                     a whole file
 *   PUT       /media/<path>?upload=<id>&part=<n>  one part of a larger one
 *
 * Returns null for any other path.
 */
export async function handleMedia(
	request: Request,
	deps: MediaDeps,
): Promise<Response | null> {
	const url = new URL(request.url);
	const path = pathOf(url.pathname);
	if (path === null) return null;
	try {
		if (request.method === "GET" || request.method === "HEAD")
			return await serve(request, path, url.searchParams.get("v"), deps);
		if (request.method === "PUT")
			return await receive(request, url, path, deps);
	} catch (error) {
		if (error instanceof Problem)
			return problem(error.status, error.message);
		throw error;
	}
	const response = problem(
		405,
		"Use GET to read a file or PUT to upload one.",
	);
	response.headers.set("allow", "GET, HEAD, PUT");
	return response;
}

function need(actor: Actor, permission: Permission) {
	if (!actor.permissions.has(permission))
		throw new Problem(
			403,
			actor.credential.kind === "token"
				? `This needs the ${permission} permission, and this token doesn't carry it.`
				: `This needs the ${permission} permission, which your role (${actor.role}) doesn't hold. Ask an admin.`,
		);
}

async function receive(
	request: Request,
	url: URL,
	path: string,
	{ media, caller }: MediaDeps,
): Promise<Response> {
	const actor = await caller();
	need(actor, "media.write");
	const length = request.headers.get("content-length");
	if (length === null || !/^\d+$/.test(length))
		return problem(
			411,
			"Send Content-Length. Upload from a file rather than a pipe.",
		);
	const uploadId = url.searchParams.get("upload");
	const result = uploadId
		? await media.putPart(
				actor.userId,
				{ path, uploadId, part: Number(url.searchParams.get("part")) },
				request.body,
				Number(length),
			)
		: await media.put(
				url.origin,
				actor,
				path,
				request.body,
				Number(length),
			);
	return Response.json(result, {
		headers: headersOf({ "cache-control": "no-store" }),
	});
}

async function serve(
	request: Request,
	path: string,
	version: string | null,
	{ media, bucket, caller }: MediaDeps,
): Promise<Response> {
	const file = path ? await media.find(path, version) : null;
	// Nobody learns which private files exist, only that they must sign in.
	if (!file?.public) need(await caller(), "media.read");
	if (!file)
		throw new Problem(
			404,
			version
				? "That upload was deleted, or never went to this path."
				: `There's no file at ${path || "this address"}.`,
		);

	const scope = file.public ? "public" : "private";
	const etag = `"${file.id}"`;
	const headers = headersOf({
		"content-type": file.type,
		"accept-ranges": "bytes",
		"cache-control": version
			? `${scope}, max-age=31536000, immutable`
			: `${scope}, no-cache`,
		etag,
		// Other sites may embed public files and only those.
		...(file.public
			? {
					"access-control-allow-origin": "*",
					"cross-origin-resource-policy": "cross-origin",
				}
			: { "cross-origin-resource-policy": "same-origin" }),
		// An uploaded page or SVG opened here must not act as this site.
		...(!isPassive(file.type) && {
			"content-security-policy":
				"sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'",
		}),
	});
	const known = request.headers.get("if-none-match");
	if (
		known &&
		known
			.split(",")
			.some((tag) => [etag, `W/${etag}`, "*"].includes(tag.trim()))
	)
		return new Response(null, { status: 304, headers });

	const ifRange = request.headers.get("if-range");
	const range =
		ifRange === null || ifRange === etag
			? parseRange(request.headers.get("range"), file.size)
			: null;
	if (range === "unsatisfiable") {
		headers.set("content-range", `bytes */${file.size}`);
		return new Response(null, { status: 416, headers });
	}
	headers.set("content-length", String(range?.length ?? file.size));
	if (range)
		headers.set(
			"content-range",
			`bytes ${range.offset}-${range.offset + range.length - 1}/${file.size}`,
		);
	const status = range ? 206 : 200;
	if (request.method === "HEAD")
		return new Response(null, { status, headers });
	const object = await bucket.get(objectKey(file.id), range ? { range } : {});
	if (!object) {
		console.error(`media ${file.id} (${path}) is missing from R2`);
		throw new Problem(
			404,
			`The stored bytes of ${path} are missing. Upload it again.`,
		);
	}
	return new Response(object.body, { status, headers });
}

/** One byte range. More than one, or nonsense, means the whole file. */
export function parseRange(
	header: string | null,
	size: number,
): { offset: number; length: number } | "unsatisfiable" | null {
	const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "");
	if (!match || (!match[1] && !match[2])) return null;
	if (!match[1]) {
		const length = Math.min(Number(match[2]), size);
		return length ? { offset: size - length, length } : "unsatisfiable";
	}
	const offset = Number(match[1]);
	const end = match[2] ? Number(match[2]) : size - 1;
	if (match[2] && end < offset) return null;
	if (offset >= size) return "unsatisfiable";
	return { offset, length: Math.min(end, size - 1) - offset + 1 };
}
