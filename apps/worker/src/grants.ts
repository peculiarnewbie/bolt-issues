import {
	APPS_PERMISSIONS,
	CORE_PERMISSIONS,
	GIT_PERMISSIONS,
	MEDIA_PERMISSIONS,
} from "@bolt-issues/api";
import type { Env } from "./env";

export const permissionTable = (env: Env) => ({
	"people.admin": CORE_PERMISSIONS["people.admin"],
	...(env.SYNC_ROOM ? CORE_PERMISSIONS : {}),
	...(env.ARTIFACTS ? GIT_PERMISSIONS : {}),
	...(env.MEDIA ? MEDIA_PERMISSIONS : {}),
	...(env.ARTIFACTS && env.APPS && env.APP_RUNNER && env.LOADER
		? APPS_PERMISSIONS
		: {}),
});
