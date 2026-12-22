import { permissionsFor, type Services } from "@bolt-issues/api";
import {
	APP_BASE_PATH,
	appServiceFor,
	handleApp,
	runnerOf,
} from "@bolt-issues/apps";
import {
	handleMedia,
	MEDIA_BASE_PATH,
	mediaServiceFor,
} from "@bolt-issues/media";
import type { Role } from "@bolt-issues/api";
import { codeStore } from "./app-code";
import type { Env } from "./env";
import { permissionTable } from "./grants";
import { problem } from "./http";

/** Opened apps, at `/_app/<secret>/`. */
export async function handleAppRequest(
	services: Services<Env>,
	request: Request,
): Promise<Response | null> {
	const url = new URL(request.url);
	if (!url.pathname.startsWith(APP_BASE_PATH)) return null;
	const { env } = services;
	if (!env.APPS || !env.APP_RUNNER || !env.LOADER || !env.ARTIFACTS)
		return problem(404, "Apps are disabled.");
	const code = codeStore(env);
	const { MEDIA } = env;
	return handleApp(request, {
		bucket: env.APPS,
		code,
		session: (secret) => appServiceFor(services, code).session(secret),
		runner: runnerOf(env),
		...(MEDIA && {
			async media({ user }, path) {
				const target = new URL(
					MEDIA_BASE_PATH +
						path.split("/").map(encodeURIComponent).join("/"),
					url,
				);
				target.search = url.search;
				const role = user.role as Role;
				const response = await handleMedia(
					new Request(target.href, {
						method: request.method,
						headers: request.headers,
					}),
					{
						media: mediaServiceFor(services),
						bucket: MEDIA,
						caller: async () => ({
							userId: user.id,
							role,
							via: "app",
							credential: { kind: "session", id: user.id },
							permissions: permissionsFor(
								permissionTable(env),
								role,
								["media.read"],
							),
						}),
					},
				);
				return response!;
			},
		}),
	});
}
