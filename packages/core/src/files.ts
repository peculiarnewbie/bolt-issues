// What every module that serves files agrees on.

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
