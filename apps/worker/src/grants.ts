import { CORE_PERMISSIONS } from "@bolt-issues/api";
import type { Env } from "./env";

export const permissionTable = (env: Env) =>
	env.SYNC_ROOM
		? CORE_PERMISSIONS
		: { "people.admin": CORE_PERMISSIONS["people.admin"] };
