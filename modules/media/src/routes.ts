import { Elysia, t } from "elysia";
import {
	mutationHeaders,
	operations,
	type Actor,
	type ModuleContext,
	type Services,
} from "@bolt-issues/api";
import { Problem, withMutation, type Receipt } from "@bolt-issues/core";
import { FOLDER } from "./paths";
import { MAX_BYTES, MediaService } from "./service";

export interface MediaEnv {
	DB: D1Database;
	MEDIA?: R2Bucket;
}

export function mediaServiceFor<Env extends MediaEnv>(
	services: Services<Env>,
): MediaService {
	const bucket = services.env.MEDIA;
	if (!bucket)
		throw new Problem(
			404,
			"Media is disabled. Ask the operator to check the MEDIA binding.",
		);
	return new MediaService({ db: services.db, bucket });
}

const op = operations("media");
const Folder = t.String({
	pattern: FOLDER.source,
	description: "A folder, the first part of a path: web in web/hero.png.",
});
const Path = t.String({
	minLength: 3,
	maxLength: 512,
	description: "Folder and name, like web/img/hero.png.",
});
const UploadId = t.String({ maxLength: 64 });
const file = {
	path: t.String(),
	url: t.String({
		description: "Always serves the latest upload to this path.",
	}),
	versionUrl: t.String({
		description:
			"Serves this upload forever, so it can be cached forever. Use " +
			"it in code that must keep working with this exact file.",
	}),
	version: t.String(),
	size: t.Number({ description: "Bytes." }),
	type: t.String(),
	uploadedBy: t.String(),
	via: t.String(),
	label: t.Union([t.String(), t.Null()]),
	uploadedAt: t.String(),
};
const Deleted = t.Object({
	deleted: t.Integer({ description: "Uploads deleted." }),
	freed: t.Number({ description: "Bytes freed." }),
});

export const mediaRoutes = <Env extends MediaEnv>({
	auth,
	services,
}: ModuleContext<Env>) => {
	const media = () => mediaServiceFor(services());
	const write = <T>(
		actor: Actor,
		request: Request,
		operation: string,
		input: unknown,
		run: (receipt?: Receipt) => Promise<T>,
	) =>
		withMutation(
			services().db,
			{ userId: actor.userId, credentialId: actor.credential.id },
			request.headers.get("Mutation-Id"),
			operation,
			input,
			run,
		);
	return new Elysia({ prefix: "/media" })
		.use(auth)
		.get(
			"/folders",
			{
				...op({
					id: "listMediaFolders",
					summary: "List media folders",
					description:
						"Every folder with its file count, the bytes it stores " +
						"(replaced uploads included) and whether anyone can read " +
						"it without signing in. Call listMedia for its files.",
					permission: "media.read",
					agent: "read",
				}),
				response: t.Object({
					folders: t.Array(
						t.Object({
							name: t.String(),
							public: t.Boolean(),
							files: t.Integer(),
							bytes: t.Number(),
						}),
					),
				}),
			},
			async () => ({ folders: await media().listFolders() }),
		)
		.patch(
			"/folders/:folder",
			{
				headers: mutationHeaders,
				...op({
					id: "updateMediaFolder",
					summary: "Make a media folder public or private",
					description:
						"With `public`, anyone who has a file's address can read " +
						"it, now and later uploads alike. The folder is made if " +
						"it doesn't exist. Ask a person before making one public.",
					permission: "media.admin",
					agent: "destructive",
				}),
				params: t.Object({ folder: Folder }),
				body: t.Object({ public: t.Boolean() }),
				response: t.Object({ name: t.String(), public: t.Boolean() }),
			},
			({ actor, params, body, request }) =>
				write(
					actor,
					request,
					"updateMediaFolder",
					[params.folder, body],
					(receipt) =>
						media().updateFolder(
							actor.userId,
							params.folder,
							body,
							receipt,
						),
				),
		)
		.get(
			"/files",
			{
				...op({
					id: "listMedia",
					summary: "List a folder's files",
					description:
						"A folder's files by path, 100 at a time: pass nextAfter " +
						"as `after` for more. To upload one of up to 90 MB, PUT " +
						"its bytes to /media/<path> with this same credential; " +
						"the folder is made on the way, and uploading to a path " +
						"again replaces it. For anything larger call " +
						"startMediaUpload.",
					permission: "media.read",
					agent: "read",
				}),
				query: t.Object({
					folder: Folder,
					after: t.Optional(t.String({ maxLength: 512 })),
				}),
				response: t.Object({
					files: t.Array(
						t.Object({
							...file,
							versions: t.Integer({
								description: "Uploads kept, this one included.",
							}),
							bytes: t.Number({
								description: "Bytes all of them store.",
							}),
						}),
					),
					nextAfter: t.Union([t.String(), t.Null()]),
				}),
			},
			({ query, request }) =>
				media().listFiles(new URL(request.url).origin, query),
		)
		.delete(
			"/files",
			{
				headers: mutationHeaders,
				...op({
					id: "deleteMedia",
					summary: "Delete a file",
					description:
						"Deletes the file and every earlier upload to its path. " +
						"All its addresses stop working, permanent ones too.",
					permission: "media.write",
					agent: "destructive",
				}),
				query: t.Object({ path: Path }),
				response: Deleted,
			},
			({ actor, query, request }) =>
				write(actor, request, "deleteMedia", query.path, (receipt) =>
					media().deleteFile(query.path, receipt),
				),
		)
		.delete(
			"/versions",
			{
				headers: mutationHeaders,
				...op({
					id: "deleteOldMediaVersions",
					summary: "Delete a file's replaced uploads",
					description:
						"Keeps what the path serves now and deletes the uploads " +
						"before it, to free their space. Their permanent " +
						"addresses stop working.",
					permission: "media.write",
					agent: "destructive",
				}),
				query: t.Object({ path: Path }),
				response: Deleted,
			},
			({ actor, query, request }) =>
				write(
					actor,
					request,
					"deleteOldMediaVersions",
					query.path,
					(receipt) => media().deleteOldVersions(query.path, receipt),
				),
		)
		.post(
			"/uploads",
			{
				headers: mutationHeaders,
				...op({
					id: "startMediaUpload",
					summary: "Start uploading a large file",
					description:
						"For files over 90 MB, and for uploads that should " +
						"survive a dropped connection. Split the file into " +
						"`parts` pieces of `partSize` bytes, the last one " +
						"smaller. PUT each to partUrl followed by its number, " +
						"from 1, in any order and as often as needed. Keep the " +
						"{partNumber, etag} each answers and pass them all to " +
						"finishMediaUpload within 7 days.",
					permission: "media.write",
					agent: "write",
				}),
				body: t.Object({
					path: Path,
					size: t.Integer({
						minimum: 1,
						maximum: MAX_BYTES,
						description: "The whole file, in bytes.",
					}),
				}),
				response: t.Object({
					uploadId: t.String(),
					partSize: t.Integer(),
					parts: t.Integer(),
					partUrl: t.String(),
				}),
			},
			({ actor, body, request }) =>
				write(actor, request, "startMediaUpload", body, (receipt) =>
					media().startUpload(actor.userId, body, receipt),
				),
		)
		.post(
			"/uploads/:uploadId/finish",
			{
				headers: mutationHeaders,
				...op({
					id: "finishMediaUpload",
					summary: "Finish uploading a large file",
					description:
						"Joins the parts and makes the file the latest at its " +
						"path. Nothing is served before this.",
					permission: "media.write",
					agent: "write",
				}),
				params: t.Object({ uploadId: UploadId }),
				body: t.Object({
					parts: t.Array(
						t.Object({
							partNumber: t.Integer({ minimum: 1 }),
							etag: t.String({ maxLength: 200 }),
						}),
						{ minItems: 1, maxItems: 10_000 },
					),
				}),
				response: t.Object(file),
			},
			({ actor, params, body, request }) =>
				write(
					actor,
					request,
					"finishMediaUpload",
					[params.uploadId, body],
					(receipt) =>
						media().finishUpload(
							new URL(request.url).origin,
							actor,
							params.uploadId,
							body.parts,
							receipt,
						),
				),
		)
		.delete(
			"/uploads/:uploadId",
			{
				headers: mutationHeaders,
				...op({
					id: "cancelMediaUpload",
					summary: "Cancel an unfinished upload",
					description:
						"Drops the parts sent so far. Unfinished uploads also go " +
						"by themselves after 7 days.",
					permission: "media.write",
					agent: "write",
				}),
				params: t.Object({ uploadId: UploadId }),
				response: t.Object({ ok: t.Boolean() }),
			},
			({ actor, params, request }) =>
				write(
					actor,
					request,
					"cancelMediaUpload",
					params.uploadId,
					(receipt) =>
						media().cancelUpload(
							actor.userId,
							params.uploadId,
							receipt,
						),
				),
		);
};
