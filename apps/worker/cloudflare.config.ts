import { readInstall } from "./install.ts";
import { selectTools } from "../selection.ts";
import { bindings, defineConfig, exports, triggers } from "cf/config";

const install =
	process.env.BOLT_INSTALL === undefined
		? undefined
		: readInstall(process.env.BOLT_INSTALL);
const name = install?.name ?? "bolt-issues";
const issues = selectTools(process.env.BOLT_TOOLS).includes("issues");

/**
 * The deployment. `cf` reads this file; Wrangler (for `wrangler types` and
 * the generated `wrangler.jsonc`) reads its generated copy. After editing,
 * run `bun run cf:config` at the repo root.
 */
export default defineConfig({
	...(install && { accountId: install.accountId }),
	worker: {
		name,
		previewUrls: false,
		// A public site is optional. The workspace remains behind Access on
		// workers.dev, which cf would otherwise disable for a custom domain.
		...(install?.publicHostname && {
			domains: [install.publicHostname],
			workersDev: true,
		}),
		// The newest date the pinned Wrangler's workerd supports.
		compatibilityDate: "2026-11-30",
		// Built by scripts/build.mjs: Elysia compiled ahead of time, because
		// workerd doesn't allow generating code at runtime.
		entrypoint: "dist/index.js",
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: ["/api/*", "/openapi.json"],
		},
		env: {
			// Created on the first deploy; no id to copy anywhere.
			DB: bindings.d1(
				install?.databaseId
					? { id: install.databaseId, name }
					: { name },
			),
			...(install && {
				ACCESS_POLICY: bindings.text(JSON.stringify(install.access)),
				RELEASE: bindings.versionMetadata(),
			}),
			...(issues && {
				SYNC_ROOM: bindings.durableObject({
					worker: name,
					exportName: "SyncRoom",
				}),
			}),
			// Sign-in reads AUTH_SECRET and its optional variables (README,
			// "Sign-in"). Declaring AUTH_SECRET a required secret here would
			// make local development load only it from .dev.vars.
		},
		...(issues && {
			exports: {
				SyncRoom: exports.durableObject({ storage: "sqlite" }),
			},
			// Lease expiry and event delivery are only scheduled with Issues.
			triggers: [triggers.scheduled({ schedule: "* * * * *" })],
		}),
	},
});
