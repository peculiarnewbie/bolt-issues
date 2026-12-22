import { readFile } from "node:fs/promises";
import { Marked, Renderer } from "marked";
import type { Plugin } from "vite";
import { guideFiles } from "../web/guide-files.ts";
import { repository } from "../guides.ts";

// Only these checked-in documents can produce HTML. The parser runs at build
// time and never ships to the browser.
const moduleId = "virtual:kuau-guides";
const blob = repository + "/blob/main/";
const guidePath = (key: string) => (key === "start" ? "/docs" : "/docs/" + key);
function render(markdown: string, source: string) {
	const sections: { id: string; label: string }[] = [];
	const renderer = new Renderer();
	const markdownLink = renderer.link.bind(renderer);
	const block = renderer.code.bind(renderer);
	renderer.heading = ({ tokens, depth, text }) => {
		const label = text.replaceAll("`", "");
		// The same addresses GitHub gives headings.
		const id = label
			.toLowerCase()
			.replace(/[^\p{L}\p{N} _-]/gu, "")
			.replaceAll(" ", "-");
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
		// Only an installation has one.
		if (token.href === "/openapi.json") return token.text;
		if (/^https?:\/\//.test(token.href)) return markdownLink(token);
		const url = new URL(token.href, blob + source);
		if (!url.href.startsWith(blob))
			throw new Error("Unexpected link in " + source + ": " + token.href);
		// Another guide opens here, anything else in the repository.
		const guide = guideFiles.find(
			(item) => blob + item.source === url.origin + url.pathname,
		);
		return markdownLink({
			...token,
			href: guide ? guidePath(guide.key) + url.hash : url.href,
		});
	};
	const html = new Marked().parse(markdown, { renderer, async: false });
	return { html, markdown, sections };
}

export function guideHtml(): Plugin {
	return {
		name: "kuau-guide-html",
		resolveId(id) {
			if (id === moduleId) return "\0" + id;
		},
		async load(id) {
			if (id !== "\0" + moduleId) return;
			const guides = await Promise.all(
				guideFiles.map(async (source) => {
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
	};
}
