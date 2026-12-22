import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Marked, Renderer } from "marked";
import { chapters } from "./src/site/chapters.ts";
import type { Plugin } from "vite";

// Only these checked-in documents can produce HTML. The parser never ships
// to the browser and never receives issue descriptions or API responses.
const repository = "https://github.com/peculiarnewbie/bolt-issues";
const sources = chapters.map(({ key, name, source }) => ({
	source,
	key,
	name,
	path: fileURLToPath(new URL("../../" + source, import.meta.url)),
	url: "/docs/" + key + ".md",
}));
const index = [
	"# Kuau",
	"",
	"Developer tools for people and agents, in your own Cloudflare account: issues, Git hosting, media and small apps. Read the agent guide before claiming work.",
	"",
	"- [Source code](" + repository + ")",
	...sources.map((guide) => "- [" + guide.name + "](" + guide.url + ")"),
	"- [OpenAPI](/openapi.json)",
	"",
].join("\n");
const moduleId = "virtual:issues-guides";
function render(markdown: string, source: string) {
	const sections: { id: string; label: string }[] = [];
	const renderer = new Renderer();
	const markdownLink = renderer.link.bind(renderer);
	const block = renderer.code.bind(renderer);
	renderer.heading = ({ tokens, depth, text }) => {
		const label = text.replaceAll("`", "");
		const id = label
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/-$/, "");
		if (depth === 2) sections.push({ id, label });
		return (
			"<h" +
			depth +
			' id="' +
			id +
			'">' +
			renderer.parser.parseInline(tokens) +
			"</h" +
			depth +
			">"
		);
	};
	renderer.code = (token) => {
		const label =
			token.lang === "text prompt" ? "Copy prompt" : "Copy code";
		return `<div class="guide-code">${block(token)}
			<button type="button" data-snippet title="${label}" aria-label="${label}">
				<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
					stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
					<rect x="8" y="8" width="13" height="13" rx="2.5"/>
					<path d="M15 5V4.5A2.5 2.5 0 0 0 12.5 2h-8A2.5 2.5 0 0 0 2 4.5v8A2.5 2.5 0 0 0 4.5 15H5"/>
				</svg>
				<span role="status"></span>
			</button>
		</div>`;
	};
	// Resolve checkout-relative references against each guide's real file.
	renderer.link = (token) => {
		if (/^(https?:\/\/|\/openapi\.json$)/.test(token.href))
			return markdownLink(token);
		const url = new URL(token.href, repository + "/blob/main/" + source);
		if (!url.href.startsWith(repository + "/blob/main/"))
			throw new Error("Unexpected link in " + source + ": " + token.href);
		return markdownLink({ ...token, href: url.href });
	};
	const html = new Marked().parse(markdown, { renderer, async: false });
	return { html, markdown, sections };
}

export function guideMarkdown(): Plugin {
	return {
		name: "issues-guides",
		resolveId(id) {
			if (id === moduleId) return "\0" + id;
		},
		async load(id) {
			if (id !== "\0" + moduleId) return;
			const guides = await Promise.all(
				sources.map(async (source) => {
					this.addWatchFile(source.path);
					return [
						source.key,
						render(
							await readFile(source.path, "utf8"),
							source.source,
						),
					] as const;
				}),
			);
			return (
				"export default " + JSON.stringify(Object.fromEntries(guides))
			);
		},
		async generateBundle() {
			this.emitFile({
				type: "asset",
				fileName: "llms.txt",
				source: index,
			});
			for (const guide of sources)
				this.emitFile({
					type: "asset",
					fileName: guide.url.slice(1),
					source: await readFile(guide.path, "utf8"),
				});
		},
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const path = req.url?.split("?")[0];
				const guide = sources.find((item) => item.url === path);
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
