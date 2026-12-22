import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { selectTools } from "../selection.ts";
import { guideMarkdown } from "../web/guide-files.ts";

const tools = selectTools(process.env.KUAU_TOOLS);
const empty = tools.length === 0;
const worker = "http://localhost:8787";

export default defineConfig({
	plugins: [
		empty && {
			name: "empty-install",
			transformIndexHtml: {
				order: "pre",
				handler: (html) =>
					html
						.replace("/src/main.tsx", "/src/empty.ts")
						.replace(/<meta name="description"[^>]*>/, ""),
			},
		},
		!empty && guideMarkdown({ api: true }),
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
