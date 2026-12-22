import { defineConfig } from "cf/config";

const host = process.env.KUAU_SITE_HOST;

/** The public site: static files on a Worker of its own, with no code, data
 * or sign-in. It never touches a deployment of the tools. */
export default defineConfig({
	worker: {
		name: "kuau-site",
		previewUrls: false,
		...(host && { domains: [host], workersDev: false }),
		compatibilityDate: "2026-11-30",
		assets: { notFoundHandling: "single-page-application" },
	},
});
