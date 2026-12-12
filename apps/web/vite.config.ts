import { readInstall } from "../worker/install.ts";
import { guideMarkdown } from "./guide-markdown.ts";
import { selectTools } from "../selection.ts";
import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";
import stylex from "@stylexjs/unplugin";
import { tanstackRouter } from "@tanstack/router-plugin/vite";

const issues = selectTools(process.env.BOLT_TOOLS).includes("issues");
const worker = "http://localhost:8787";
const install = process.env.BOLT_INSTALL
	? readInstall(process.env.BOLT_INSTALL)
	: undefined;

export default defineConfig({
	// Only these public origins belong in the browser bundle.
	define: {
		__ISSUES_SITE__: JSON.stringify(
			install?.publicHostname
				? {
						site: "https://" + install.publicHostname,
						workspace: "https://" + install.access.hostname,
					}
				: null,
		),
	},
	// Compile the package’s TSX and StyleX in the same pass as the app.
	optimizeDeps: { exclude: ["@bolt-issues/ui"] },
	plugins: [
		!issues && {
			name: "empty-install",
			transformIndexHtml: {
				order: "pre",
				handler: (html) =>
					html
						.replace("/src/main.tsx", "/src/empty.ts")
						.replace(/<meta name="description"[^>]*>/, "")
						.replace(
							"<title>Issues</title>",
							"<title>Developer tools</title>",
						),
			},
		},
		issues && guideMarkdown(),
		issues && tanstackRouter({ target: "solid", autoCodeSplitting: true }),
		stylex.vite({ useCSSLayers: true }),
		solid(),
	],
	server: {
		port: 5173,
		strictPort: true,
		proxy: {
			"/api": { target: worker, ws: true },
			"/openapi.json": { target: worker },
		},
	},
});
