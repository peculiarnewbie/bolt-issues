import { APPS_PERMISSIONS } from "@bolt-issues/api";
import { appsMigrations } from "@bolt-issues/apps";
import { handleAppRequest } from "../app-http";
import type { Part } from "../worker";

export const apps: Part = {
	title: "Apps",
	bindings: ["ARTIFACTS", "APPS", "APP_RUNNER", "LOADER"],
	permissions: APPS_PERMISSIONS,
	migrations: appsMigrations,
	paths: /^\/api\/v1\/apps(?:\/|$)/,
	raw: handleAppRequest,
};
