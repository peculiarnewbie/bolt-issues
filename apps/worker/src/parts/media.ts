import { MEDIA_PERMISSIONS } from "@bolt-issues/api";
import { mediaMigrations } from "@bolt-issues/media";
import { handleMediaRequest } from "../media-http";
import type { Part } from "../worker";

export const media: Part = {
	title: "Media",
	bindings: ["MEDIA"],
	permissions: MEDIA_PERMISSIONS,
	migrations: mediaMigrations,
	paths: /^\/api\/v1\/media(?:\/|$)/,
	raw: handleMediaRequest,
};
