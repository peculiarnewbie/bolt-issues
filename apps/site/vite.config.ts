import solid from "@solidjs/vite-plugin";
import stylex from "@stylexjs/unplugin";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { defineConfig } from "vite";
import { guideMarkdown } from "../web/guide-files.ts";
import { guideHtml } from "./guide-html.ts";

export default defineConfig({
	optimizeDeps: { exclude: ["@kuau/ui", "@kuau/web"] },
	plugins: [
		guideMarkdown({ api: false }),
		guideHtml(),
		tanstackRouter({ target: "solid", autoCodeSplitting: true }),
		stylex.vite({ useCSSLayers: true }),
		solid(),
	],
	server: { port: 5174, strictPort: true },
});
