import { readInstall } from "./install.ts";
import { selectTools } from "../selection.ts";
import { bindings, defineConfig, exports, triggers } from "cf/config";

const install =
	process.env.BOLT_INSTALL === undefined
		? undefined
		: readInstall(process.env.BOLT_INSTALL);
const name = install?.name ?? "bolt-issues";
const tools = selectTools(process.env.BOLT_TOOLS);
const issues = tools.includes("issues");
const git = tools.includes("git");
const media = tools.includes("media");
const apps = tools.includes("apps");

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
		// With Access, a public site is optional and the workspace stays behind
		// Access on workers.dev, which cf would otherwise disable for a custom
		// domain. With the built-in sign-in the custom domain is the only
		// address, so sign-in cookies and redirects have one home.
		...(install?.publicHostname && {
			domains: [install.publicHostname],
			workersDev: install.access !== undefined,
		}),
		// The newest date the pinned Wrangler's workerd supports.
		compatibilityDate: "2026-11-30",
		// Built by scripts/build.mjs: Elysia compiled ahead of time, because
		// workerd doesn't allow generating code at runtime.
		entrypoint: "dist/index.js",
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: [
				"/api/*",
				"/openapi.json",
				...(media ? ["/media/*"] : []),
				...(apps ? ["/_app/*"] : []),
			],
		},
		env: {
			// Created on the first deploy; no id to copy anywhere.
			DB: bindings.d1(
				install?.databaseId
					? { id: install.databaseId, name }
					: { name },
			),
			...(install && {
				...(install.access
					? {
							ACCESS_POLICY: bindings.text(
								JSON.stringify(install.access),
							),
						}
					: {
							OWNER_EMAIL: bindings.text(install.ownerEmail),
							ALLOWED_DOMAINS: bindings.text(
								install.allowedDomains.join(","),
							),
							...(install.publicHostname && {
								PUBLIC_URL: bindings.text(
									"https://" + install.publicHostname,
								),
							}),
						}),
				RELEASE: bindings.versionMetadata(),
			}),
			...(issues && {
				SYNC_ROOM: bindings.durableObject({
					worker: name,
					exportName: "SyncRoom",
				}),
			}),
			...(git && {
				ARTIFACTS: bindings.artifacts({
					namespace: name,
					dev: { remote: false },
				}),
			}),
			// Made on the first deploy too.
			...(media && { MEDIA: bindings.r2({ name: name + "-media" }) }),
			...(apps && {
				APPS: bindings.r2({ name: name + "-apps" }),
				APP_RUNNER: bindings.durableObject({
					worker: name,
					exportName: "AppRunner",
				}),
				LOADER: bindings.workerLoader(),
			}),
			// Sign-in reads AUTH_SECRET and its optional variables (README,
			// "Sign-in"). Declaring AUTH_SECRET a required secret here would
			// make local development load only it from .dev.vars.
		},
		exports: {
			...(issues && {
				SyncRoom: exports.durableObject({ storage: "sqlite" }),
			}),
			...(apps && {
				AppRunner: exports.durableObject({ storage: "sqlite" }),
			}),
		},
		...(issues && {
			// Lease expiry and event delivery are only scheduled with Issues.
			triggers: [triggers.scheduled({ schedule: "* * * * *" })],
		}),
	},
});
