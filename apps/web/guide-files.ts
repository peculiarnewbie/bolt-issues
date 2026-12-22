import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { chapters, repository } from "../guides.ts";

export const guideFiles = chapters.map(({ key, name, source }) => ({
	key,
	name,
	source,
	path: fileURLToPath(new URL("../../" + source, import.meta.url)),
	url: "/docs/" + key + ".md",
}));

/** Serves the guides as plain Markdown, with /llms.txt as their index. */
export function guideMarkdown({ api }: { api: boolean }): Plugin {
	const index = [
		"# Kuau",
		"",
		"Developer tools for people and agents, in your own Cloudflare account: issues, Git hosting, media and small apps. Read the agent guide before claiming work.",
		"",
		"- [Source code](" + repository + ")",
		...guideFiles.map(({ name, url }) => "- [" + name + "](" + url + ")"),
		...(api ? ["- [OpenAPI](/openapi.json)"] : []),
		"",
	].join("\n");
	return {
		name: "kuau-guide-markdown",
		async generateBundle() {
			this.emitFile({
				type: "asset",
				fileName: "llms.txt",
				source: index,
			});
			for (const guide of guideFiles)
				this.emitFile({
					type: "asset",
					fileName: guide.url.slice(1),
					source: await readFile(guide.path, "utf8"),
				});
		},
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const path = req.url?.split("?")[0];
				const guide = guideFiles.find((item) => item.url === path);
				if (path !== "/llms.txt" && !guide) return next();
				res.setHeader("Content-Type", "text/plain; charset=utf-8");
				if (guide)
					readFile(guide.path, "utf8").then(
						(text) => res.end(text),
						next,
					);
				else res.end(index);
			});
		},
	};
}
