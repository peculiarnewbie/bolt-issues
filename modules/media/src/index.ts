import { defineModule, MEDIA_PERMISSIONS } from "@bolt-issues/api";
import { migrations as mediaMigrations } from "./migrations.generated";
import { mediaRoutes, type MediaEnv } from "./routes";

export * from "./media-sql";
export { migrations as mediaMigrations } from "./migrations.generated";
export { MEDIA_BASE_PATH, mediaPath, pathOf, typeOf } from "./paths";
export { mediaRoutes, mediaServiceFor, type MediaEnv } from "./routes";
export { parseRange } from "@bolt-issues/core";
export { handleMedia, type MediaDeps } from "./serve";
export * from "./service";

/** Files for apps, pages and issues, in the deployment's own R2 bucket. */
export const mediaModule = defineModule<MediaEnv>({
	name: "media",
	requires: ["MEDIA"],
	permissions: MEDIA_PERMISSIONS,
	migrations: mediaMigrations,
	routes: (context) => mediaRoutes(context),
});

export default mediaModule;
