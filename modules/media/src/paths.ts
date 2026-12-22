import { invalid } from "@bolt-issues/core";

/** Files are served from here, and uploaded to here. */
export const MEDIA_BASE_PATH = "/media/";
export const FOLDER = /^[a-z0-9][a-z0-9-]{0,62}$/;
const MAX_PATH = 512;

/** `web/img/hero.png`: a folder, then a name that may have more slashes. */
export function mediaPath(input: string): { path: string; folder: string } {
	const path = input.normalize("NFC");
	const [folder, ...rest] = path.split("/");
	if (!FOLDER.test(folder!))
		throw invalid(
			`Start the path with a folder of lowercase letters, digits and hyphens, like web/${path || "hero.png"}.`,
		);
	if (
		path.length > MAX_PATH ||
		!rest.length ||
		rest.some(
			(part) =>
				!part ||
				part === "." ||
				part === ".." ||
				/[\\\x00-\x1f\x7f]/.test(part),
		)
	)
		throw invalid(
			`"${path}" isn't a file path. Use one like ${folder}/hero.png, up to ${MAX_PATH} characters.`,
		);
	return { path, folder: folder! };
}

/** The path in a request's address, or null when it isn't under /media/. */
export function pathOf(pathname: string): string | null {
	if (!pathname.startsWith(MEDIA_BASE_PATH)) return null;
	const parts = pathname.slice(MEDIA_BASE_PATH.length).split("/");
	try {
		const decoded = parts.map(decodeURIComponent);
		if (decoded.some((part) => part.includes("/"))) return "";
		return decoded.join("/").normalize("NFC");
	} catch {
		return "";
	}
}

/** The address that always serves the latest upload to `path`. */
export const mediaUrl = (path: string) =>
	MEDIA_BASE_PATH + path.split("/").map(encodeURIComponent).join("/");

/** The address of one upload, which never changes. */
export const versionUrl = (path: string, version: string) =>
	`${mediaUrl(path)}?v=${version}`;

const TYPES: Record<string, string> = {
	avif: "image/avif",
	gif: "image/gif",
	ico: "image/x-icon",
	jpeg: "image/jpeg",
	jpg: "image/jpeg",
	png: "image/png",
	svg: "image/svg+xml",
	webp: "image/webp",
	m4v: "video/mp4",
	mov: "video/quicktime",
	mp4: "video/mp4",
	webm: "video/webm",
	flac: "audio/flac",
	m4a: "audio/mp4",
	mp3: "audio/mpeg",
	ogg: "audio/ogg",
	wav: "audio/wav",
	otf: "font/otf",
	ttf: "font/ttf",
	woff: "font/woff",
	woff2: "font/woff2",
	css: "text/css; charset=utf-8",
	csv: "text/csv; charset=utf-8",
	html: "text/html; charset=utf-8",
	js: "text/javascript; charset=utf-8",
	json: "application/json",
	md: "text/markdown; charset=utf-8",
	mjs: "text/javascript; charset=utf-8",
	txt: "text/plain; charset=utf-8",
	vtt: "text/vtt; charset=utf-8",
	xml: "application/xml",
	glb: "model/gltf-binary",
	gltf: "model/gltf+json",
	pdf: "application/pdf",
	wasm: "application/wasm",
	zip: "application/zip",
};

/** The type a path is served as. By extension: a client can't pick it. */
export const typeOf = (path: string): string =>
	TYPES[/\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? ""] ??
	"application/octet-stream";

/** Types a browser only shows or plays. Anything else might run code. */
export const isPassive = (type: string) =>
	/^(?:image\/(?!svg)|video\/|audio\/|font\/|application\/pdf$)/.test(type);
