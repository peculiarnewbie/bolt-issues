import type { Services } from "@bolt-issues/api";
import { Problem } from "@bolt-issues/core";
import {
	handleMedia,
	MEDIA_BASE_PATH,
	mediaServiceFor,
} from "@bolt-issues/media";
import type { Env } from "./env";
import { problem } from "./http";
import { authenticate } from "./sign-in";

/** Files at `/media/<path>`: reading them, and uploading with a PUT. */
export async function handleMediaRequest(
	services: Services<Env>,
	request: Request,
): Promise<Response | null> {
	if (!new URL(request.url).pathname.startsWith(MEDIA_BASE_PATH)) return null;
	const bucket = services.env.MEDIA;
	if (!bucket)
		return problem(
			404,
			"Media is disabled. Ask the operator to check the MEDIA binding.",
		);
	return handleMedia(request, {
		media: mediaServiceFor(services),
		bucket,
		async caller() {
			const found = await authenticate(services, request);
			if (found && "refused" in found)
				throw new Problem(found.status ?? 403, found.refused);
			if (!found) throw new Problem(401, "Sign in, or send a token.");
			return found.actor;
		},
	});
}
