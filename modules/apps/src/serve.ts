import { APP_SANDBOX, parseRange, Problem, typeOf } from "@bolt-issues/core";
import { APP_BASE_PATH } from "./paths";
import { DATA_HEADER, type AppRunnerStub } from "./runner-types";
import type { AppSession } from "./service";
import { openFile, snapshotOf, type SnapshotStore } from "./snapshot";

export type ServeDeps = SnapshotStore & {
	session(secret: string): Promise<AppSession | null>;
	runner(appId: string): AppRunnerStub;
	/** A file from Media for the person, when the deployment has it. */
	media?(session: AppSession, path: string): Promise<Response>;
};

/** Ours, inside an app's own address. */
const ME = "__me";
const MEDIA = "__media/";

/**
 * What an app's page may do. It's sandboxed without `allow-same-origin`, so
 * it has an origin of its own that is nobody's: it can't read this site's
 * cookies, storage or API, and its own requests carry no cookies. It loads
 * only what's under this session's address, and packages from esm.sh.
 *
 * The header repeats the iframe's sandbox, for an address opened by itself.
 */
function policy(origin: string, base: string) {
	const own = origin + base;
	return [
		`sandbox ${APP_SANDBOX}`,
		"default-src 'none'",
		`script-src 'unsafe-inline' 'wasm-unsafe-eval' ${own} blob: https://esm.sh`,
		`style-src 'unsafe-inline' ${own} https://esm.sh`,
		`img-src ${own} data: blob:`,
		`font-src ${own} data: https://esm.sh`,
		`media-src ${own} data: blob:`,
		`connect-src ${own} ${own.replace(/^http/, "ws")} blob: data: https://esm.sh`,
		`worker-src blob:`,
		`frame-src ${own} blob: data:`,
		`form-action ${own}`,
		`base-uri ${own}`,
		"object-src 'none'",
		"frame-ancestors 'self'",
	].join("; ");
}

// The page's origin is nobody's, so to it even its own address is another
// site. The secret in the address is what lets a request in.
const OPEN = {
	"access-control-allow-origin": "*",
	"access-control-expose-headers": "*",
	"cross-origin-resource-policy": "cross-origin",
	"x-content-type-options": "nosniff",
	"referrer-policy": "no-referrer",
};

/** What a server's answer may say. Never cookies, or this site's policies. */
const ANSWERS = [
	"accept-ranges",
	"cache-control",
	"content-disposition",
	"content-encoding",
	"content-language",
	"content-length",
	"content-range",
	"content-type",
	"etag",
	"last-modified",
	"retry-after",
	"vary",
];

const refuse = (status: number, detail: string) =>
	Response.json(
		{ type: "about:blank", status, detail },
		{
			status,
			headers: {
				...OPEN,
				"content-type": "application/problem+json",
				"cache-control": "no-store",
				"content-security-policy": "sandbox; default-src 'none'",
			},
		},
	);

const sessions = new Map<string, { found: AppSession; until: number }>();
/** How long an isolate trusts a session before it asks D1 again. */
const TRUST_MS = 30_000;

async function sessionOf(deps: ServeDeps, secret: string) {
	const known = sessions.get(secret);
	if (known && known.until > Date.now()) return known.found;
	sessions.delete(secret);
	const found = await deps.session(secret);
	if (!found) return null;
	if (sessions.size >= 1000) sessions.clear();
	sessions.set(secret, {
		found,
		until: Math.min(Date.now() + TRUST_MS, Date.parse(found.expiresAt)),
	});
	return found;
}

/**
 * An opened app, at `/_app/<secret>/`:
 *
 *   a file in the public folder   straight from storage
 *   __me                          who opened it, as JSON
 *   __media/<path>                a file from Media, as that person sees it
 *   anything else                 the app's own server, when it has one
 *
 * Returns null for any other path.
 */
export async function handleApp(
	request: Request,
	deps: ServeDeps,
): Promise<Response | null> {
	const url = new URL(request.url);
	if (!url.pathname.startsWith(APP_BASE_PATH)) return null;
	if (
		request.method === "OPTIONS" &&
		request.headers.has("access-control-request-method")
	)
		return new Response(null, {
			status: 204,
			headers: {
				"access-control-allow-origin": "*",
				"access-control-allow-methods":
					"GET, HEAD, POST, PUT, PATCH, DELETE",
				"access-control-allow-headers":
					request.headers.get("access-control-request-headers") ?? "",
				"access-control-max-age": "7200",
			},
		});
	const [secret = "", ...rest] = url.pathname
		.slice(APP_BASE_PATH.length)
		.split("/");
	const base = `${APP_BASE_PATH}${secret}/`;
	try {
		const session = /^[\w-]{32}$/.test(secret)
			? await sessionOf(deps, secret)
			: null;
		if (!session)
			return refuse(
				403,
				"This address has ended. Open the app again from Apps, or with openApp.",
			);
		if (!rest.length) return redirect(base);
		let path: string;
		try {
			path = decodeURIComponent(rest.join("/"));
		} catch {
			return refuse(404, "This address isn't a path.");
		}
		return await answer(request, url, base, path, session, deps);
	} catch (error) {
		if (error instanceof Problem)
			return refuse(error.status, error.message);
		throw error;
	}
}

const redirect = (location: string, status = 302) =>
	new Response(null, {
		status,
		headers: { ...OPEN, location, "cache-control": "no-store" },
	});

async function answer(
	request: Request,
	url: URL,
	base: string,
	path: string,
	session: AppSession,
	deps: ServeDeps,
): Promise<Response> {
	const reads = request.method === "GET" || request.method === "HEAD";
	if (reads && path === ME)
		return Response.json(session.user, {
			headers: { ...OPEN, "cache-control": "no-store" },
		});
	if (reads && path.startsWith(MEDIA)) {
		if (!deps.media) return refuse(404, "This deployment has no Media.");
		const file = await deps.media(session, path.slice(MEDIA.length));
		const headers = new Headers(file.headers);
		for (const [name, value] of Object.entries(OPEN))
			headers.set(name, value);
		return new Response(file.body, { status: file.status, headers });
	}

	const { files, server } = await snapshotOf(
		deps,
		session.name,
		session.tree,
	);
	if (reads) {
		const index = path === "" || path.endsWith("/");
		const name = index ? path + "index.html" : path;
		if (Object.hasOwn(files, name))
			return file(request, url, base, name, files[name]!, session, deps);
		// Relative addresses in a page need its folder's slash.
		if (!index && Object.hasOwn(files, path + "/index.html"))
			return redirect(url.pathname + "/" + url.search);
	}
	if (!server)
		return refuse(
			reads ? 404 : 405,
			reads
				? `The app has no file at ${path || "index.html"}.`
				: "The app has no server to take this. Add server/index.js.",
		);
	return ask(request, url, base, path, session, deps);
}

async function file(
	request: Request,
	url: URL,
	base: string,
	name: string,
	id: string,
	session: AppSession,
	deps: ServeDeps,
): Promise<Response> {
	const etag = `"${id}"`;
	const headers = new Headers({
		...OPEN,
		"content-type": typeOf(name),
		"accept-ranges": "bytes",
		// The session is for one commit, so its files never change.
		"cache-control": "private, max-age=31536000, immutable",
		"content-security-policy": policy(url.origin, base),
		etag,
	});
	if (request.headers.get("if-none-match")?.includes(etag))
		return new Response(null, { status: 304, headers });
	const wanted = request.headers.get("range");
	const found = await openFile(deps, session.name, id, (size) =>
		parseRange(wanted, size),
	);
	if (!found) return refuse(404, `The bytes of ${name} are missing.`);
	const { size, range, body } = found;
	if (range === "unsatisfiable") {
		headers.set("content-range", `bytes */${size}`);
		return new Response(null, { status: 416, headers });
	}
	headers.set("content-length", String(range?.length ?? size));
	if (range)
		headers.set(
			"content-range",
			`bytes ${range.offset}-${range.offset + range.length - 1}/${size}`,
		);
	if (request.method === "HEAD") await body?.cancel();
	return new Response(request.method === "HEAD" ? null : body, {
		status: range ? 206 : 200,
		headers,
	});
}

/** Passes a request to the app's server, saying who it's from. */
async function ask(
	request: Request,
	url: URL,
	base: string,
	path: string,
	{ appId, data, user }: AppSession,
	deps: ServeDeps,
): Promise<Response> {
	const headers = new Headers();
	for (const [name, value] of request.headers)
		// Whatever says who's calling is ours to say, not the page's.
		if (
			!/^(?:cookie|authorization|host|origin|referer|forwarded|x-user-.*|x-app-.*|x-forwarded-.*|x-real-ip|cf-.*|true-client-ip)$/.test(
				name,
			)
		)
			headers.set(name, value);
	headers.set("x-user-id", user.id);
	headers.set("x-user-name", encodeURIComponent(user.name));
	headers.set("x-user-email", user.email);
	headers.set("x-user-role", user.role);
	headers.set(DATA_HEADER, data);
	const target = new URL(
		"https://app/" + path.split("/").map(encodeURIComponent).join("/"),
	);
	target.search = url.search;
	const response = await deps.runner(appId).fetch(
		new Request(target.href, {
			method: request.method,
			headers,
			body: request.body,
			redirect: "manual",
		}),
	);
	if (response.webSocket) return response;

	const answered = new Headers(OPEN);
	for (const name of ANSWERS) {
		const value = response.headers.get(name);
		if (value !== null) answered.set(name, value);
	}
	if (!answered.has("cache-control"))
		answered.set("cache-control", "no-store");
	answered.set("content-security-policy", policy(url.origin, base));
	const location = response.headers.get("location");
	if (location !== null) {
		const to = new URL(location, target);
		if (to.origin !== target.origin)
			return refuse(
				502,
				`The app's server redirected to ${to.origin}. It can redirect only inside the app.`,
			);
		answered.set(
			"location",
			base + to.pathname.slice(1) + to.search + to.hash,
		);
	}
	return new Response(response.body, {
		status: response.status,
		headers: answered,
	});
}
