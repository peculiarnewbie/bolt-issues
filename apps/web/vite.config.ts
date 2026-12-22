import { readInstall } from "../worker/install.ts";
import { guideMarkdown } from "./guide-markdown.ts";
import { selectTools } from "../selection.ts";
import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";
import stylex from "@stylexjs/unplugin";
import { tanstackRouter } from "@tanstack/router-plugin/vite";

const tools = selectTools(process.env.BOLT_TOOLS);
const hasApp = tools.length > 0;
const worker = "http://localhost:8787";
const install = process.env.BOLT_INSTALL
	? readInstall(process.env.BOLT_INSTALL)
	: undefined;

export default defineConfig({
	// Only these public origins belong in the browser bundle. They differ only
	// with Access, which keeps the workspace on its own address.
	define: {
		__ISSUES_SITE__: JSON.stringify(
			install?.access && install.publicHostname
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
		!hasApp && {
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
		hasApp && guideMarkdown(),
		hasApp && tanstackRouter({ target: "solid", autoCodeSplitting: true }),
		stylex.vite({ useCSSLayers: true }),
		solid(),
	],
	server: {
		port: 5173,
		strictPort: true,
		// The Worker answers for itself. Vite would refuse the preflights of
		// apps, whose pages have no origin.
		cors: false,
		proxy: {
			"/api": { target: worker, ws: true },
			"/openapi.json": { target: worker },
			// Files, but not the app's own /media page.
			"^/media/.+": { target: worker },
			"/_app": { target: worker, ws: true },
		},
	},
});
