import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { selectTools } from "../selection.ts";
import { readInstall } from "../worker/install.ts";

const tools = selectTools(process.env.BOLT_TOOLS);
const empty = tools.length === 0;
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
	plugins: [
		empty && {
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
		!empty && react(),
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
