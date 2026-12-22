import { and, asc, eq, gt, lt, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import {
	commit,
	conflict,
	invalid,
	newId,
	notFound,
	type Receipt,
} from "@bolt-issues/core";
import {
	mediaFiles,
	mediaFolders,
	mediaUploads,
	mediaVersions,
} from "./media-sql";
import { FOLDER, mediaPath, mediaUrl, typeOf, versionUrl } from "./paths";

const MiB = 1024 * 1024;
/**
 * Every part but the last is this size. Cloudflare refuses requests over
 * 100 MB on its smaller plans, and R2 takes nothing under 5 MiB.
 */
export const PART_BYTES = 32 * MiB;
export const MAX_BYTES = 20 * 1024 * MiB;
const UPLOAD_MS = 7 * 86_400_000;
const PAGE = 100;
/** The most keys R2 deletes in one call. */
const DELETE_KEYS = 1000;

export type MediaActor = {
	userId: string;
	via: string;
	label?: string | undefined;
};

export type MediaFile = {
	path: string;
	url: string;
	versionUrl: string;
	version: string;
	size: number;
	type: string;
	uploadedBy: string;
	via: string;
	label: string | null;
	uploadedAt: string;
};

type Version = typeof mediaVersions.$inferSelect;

/** A version's bytes in the bucket. */
export const objectKey = (version: string) => `files/${version}`;

const view = (origin: string, row: Version): MediaFile => ({
	path: row.path,
	url: origin + mediaUrl(row.path),
	versionUrl: origin + versionUrl(row.path, row.id),
	version: row.id,
	size: row.size,
	type: row.type,
	uploadedBy: row.uploadedBy,
	via: row.via,
	label: row.label,
	uploadedAt: row.createdAt,
});

export class MediaService {
	readonly #db: DrizzleD1Database;
	readonly #bucket: R2Bucket;
	readonly #now: () => Date;

	constructor(deps: {
		db: DrizzleD1Database;
		bucket: R2Bucket;
		now?: () => Date;
	}) {
		this.#db = deps.db;
		this.#bucket = deps.bucket;
		this.#now = deps.now ?? (() => new Date());
	}

	// --- Folders ---

	/** Every folder with what it holds, replaced uploads included. */
	async listFolders() {
		const rows = await this.#db
			.select({
				name: mediaFolders.name,
				public: mediaFolders.public,
				files: sql<number>`(SELECT count(*) FROM media_files WHERE folder = ${mediaFolders.name})`,
				bytes: sql<number>`(SELECT coalesce(sum(size), 0) FROM media_versions WHERE folder = ${mediaFolders.name})`,
			})
			.from(mediaFolders)
			.orderBy(asc(mediaFolders.name));
		return rows;
	}

	/** Lets anyone read a folder's files, or only people with an account. */
	async updateFolder(
		userId: string,
		name: string,
		patch: { public: boolean },
		receipt?: Receipt,
	) {
		if (!FOLDER.test(name))
			throw invalid(
				"Name the folder with lowercase letters, digits and hyphens.",
			);
		const result = { name, public: patch.public };
		await commit(
			this.#db,
			receipt,
			[
				this.#db
					.insert(mediaFolders)
					.values({
						...result,
						createdBy: userId,
						createdAt: this.#now().toISOString(),
					})
					.onConflictDoUpdate({
						target: mediaFolders.name,
						set: { public: patch.public },
					}),
			],
			result,
		);
		return result;
	}

	// --- Files ---

	/** A folder's files by path, a page at a time. */
	async listFiles(
		origin: string,
		input: { folder: string; after?: string | undefined },
	) {
		const rows = await this.#db
			.select({
				version: mediaVersions,
				versions: sql<number>`(SELECT count(*) FROM media_versions AS v WHERE v.path = ${mediaFiles.path})`,
				bytes: sql<number>`(SELECT sum(v.size) FROM media_versions AS v WHERE v.path = ${mediaFiles.path})`,
			})
			.from(mediaFiles)
			.innerJoin(
				mediaVersions,
				eq(mediaVersions.id, mediaFiles.versionId),
			)
			.where(
				and(
					eq(mediaFiles.folder, input.folder),
					input.after === undefined
						? undefined
						: gt(mediaFiles.path, input.after),
				),
			)
			.orderBy(asc(mediaFiles.path))
			.limit(PAGE + 1);
		const files = rows
			.slice(0, PAGE)
			.map(({ version, versions, bytes }) => ({
				...view(origin, version),
				versions,
				bytes,
			}));
		return {
			files,
			nextAfter: rows.length > PAGE ? files.at(-1)!.path : null,
		};
	}

	/** One upload to `path`, the latest unless `version` says which. */
	async find(
		path: string,
		version?: string | null,
	): Promise<(Version & { public: boolean }) | null> {
		const query = this.#db
			.select({ version: mediaVersions, public: mediaFolders.public })
			.from(mediaVersions)
			.innerJoin(
				mediaFolders,
				eq(mediaFolders.name, mediaVersions.folder),
			);
		const [row] = version
			? await query.where(
					and(
						eq(mediaVersions.id, version),
						eq(mediaVersions.path, path),
					),
				)
			: await query
					.innerJoin(
						mediaFiles,
						eq(mediaFiles.versionId, mediaVersions.id),
					)
					.where(eq(mediaFiles.path, path));
		return row ? { ...row.version, public: row.public } : null;
	}

	/** Stores one whole request body as the latest upload to `path`. */
	async put(
		origin: string,
		actor: MediaActor,
		path: string,
		body: ReadableStream | null,
		size: number,
	): Promise<MediaFile> {
		const target = mediaPath(path);
		const id = newId();
		const stored = await this.#bucket.put(
			objectKey(id),
			body ?? new Uint8Array(),
			{ httpMetadata: { contentType: typeOf(target.path) } },
		);
		try {
			if (stored.size !== size)
				throw invalid(
					`Only ${stored.size} of ${size} bytes arrived. Upload it again.`,
				);
			return await this.#record(origin, actor, id, target.path, size);
		} catch (error) {
			// Unless the write did land and only its answer was lost.
			if (!(await this.find(target.path, id)))
				await this.#bucket.delete(objectKey(id));
			throw error;
		}
	}

	/** Makes stored bytes a version, and the one its path serves. */
	async #record(
		origin: string,
		actor: MediaActor,
		id: string,
		input: string,
		size: number,
		receipt?: Receipt,
	): Promise<MediaFile> {
		const { path, folder } = mediaPath(input);
		const row: Version = {
			id,
			path,
			folder,
			size,
			type: typeOf(path),
			uploadedBy: actor.userId,
			via: actor.via,
			label: actor.label ?? null,
			createdAt: this.#now().toISOString(),
		};
		const result = view(origin, row);
		await commit(
			this.#db,
			receipt,
			[
				this.#db
					.insert(mediaFolders)
					.values({
						name: folder,
						createdBy: actor.userId,
						createdAt: row.createdAt,
					})
					.onConflictDoNothing(),
				this.#db.insert(mediaVersions).values(row),
				this.#db
					.insert(mediaFiles)
					.values({ path, folder, versionId: id })
					.onConflictDoUpdate({
						target: mediaFiles.path,
						set: { versionId: id },
					}),
				this.#db.delete(mediaUploads).where(eq(mediaUploads.id, id)),
			],
			result,
		);
		return result;
	}

	// --- Uploads in parts ---

	async startUpload(
		userId: string,
		input: { path: string; size: number },
		receipt?: Receipt,
	) {
		const { path } = mediaPath(input.path);
		if (input.size > MAX_BYTES)
			throw invalid(
				`A file can be ${MAX_BYTES / 1024 / MiB} GiB at most.`,
			);
		const id = newId();
		const now = this.#now();
		const upload = await this.#bucket.createMultipartUpload(objectKey(id), {
			httpMetadata: { contentType: typeOf(path) },
		});
		const parts = Math.max(1, Math.ceil(input.size / PART_BYTES));
		const result = {
			uploadId: id,
			partSize: PART_BYTES,
			parts,
			partUrl: `${mediaUrl(path)}?upload=${id}&part=`,
		};
		await commit(
			this.#db,
			receipt,
			[
				this.#db
					.delete(mediaUploads)
					.where(
						lt(
							mediaUploads.createdAt,
							new Date(now.getTime() - UPLOAD_MS).toISOString(),
						),
					),
				this.#db.insert(mediaUploads).values({
					id,
					path,
					r2UploadId: upload.uploadId,
					size: input.size,
					userId,
					createdAt: now.toISOString(),
				}),
			],
			result,
		);
		return result;
	}

	async #upload(userId: string, id: string) {
		const [row] = await this.#db
			.select()
			.from(mediaUploads)
			.where(
				and(eq(mediaUploads.id, id), eq(mediaUploads.userId, userId)),
			);
		if (!row)
			throw notFound(
				"You have no such upload. It may be finished, canceled or over 7 days old. Start again with startMediaUpload.",
			);
		return row;
	}

	async putPart(
		userId: string,
		input: { path: string; uploadId: string; part: number },
		body: ReadableStream | null,
		size: number,
	) {
		const upload = await this.#upload(userId, input.uploadId);
		const parts = Math.max(1, Math.ceil(upload.size / PART_BYTES));
		if (
			upload.path !== mediaPath(input.path).path ||
			!Number.isInteger(input.part) ||
			input.part < 1 ||
			input.part > parts
		)
			throw invalid(
				`This upload is ${parts} parts of ${upload.path}, numbered from 1.`,
			);
		const expected =
			input.part < parts
				? PART_BYTES
				: upload.size - PART_BYTES * (parts - 1);
		if (size !== expected)
			throw invalid(
				`Part ${input.part} should be ${expected} bytes, not ${size}.`,
			);
		const { etag, partNumber } = await this.#bucket
			.resumeMultipartUpload(objectKey(upload.id), upload.r2UploadId)
			.uploadPart(input.part, body ?? new Uint8Array());
		return { partNumber, etag };
	}

	async finishUpload(
		origin: string,
		actor: MediaActor,
		id: string,
		parts: { partNumber: number; etag: string }[],
		receipt?: Receipt,
	): Promise<MediaFile> {
		const upload = await this.#upload(actor.userId, id);
		const key = objectKey(id);
		let stored: R2Object | null;
		try {
			stored = await this.#bucket
				.resumeMultipartUpload(key, upload.r2UploadId)
				// R2 takes the list as the order, and parts finish in any.
				.complete(
					parts.toSorted((a, b) => a.partNumber - b.partNumber),
				);
		} catch (error) {
			// An earlier try may have got this far and then lost D1.
			stored = await this.#bucket.head(key);
			if (!stored) {
				console.error(`finishing upload ${id} failed`, error);
				throw conflict(
					"The parts don't make up the file. Send every part again, or start a new upload.",
				);
			}
		}
		if (stored.size !== upload.size) {
			await this.#bucket.delete(key);
			await this.#db.delete(mediaUploads).where(eq(mediaUploads.id, id));
			throw conflict(
				`${stored.size} of ${upload.size} bytes arrived. Start a new upload.`,
			);
		}
		return this.#record(
			origin,
			actor,
			id,
			upload.path,
			upload.size,
			receipt,
		);
	}

	async cancelUpload(
		userId: string,
		id: string,
		receipt?: Receipt,
	): Promise<{ ok: true }> {
		const upload = await this.#upload(userId, id);
		await this.#bucket
			.resumeMultipartUpload(objectKey(id), upload.r2UploadId)
			.abort()
			// Already gone, or R2 drops it by itself in a week.
			.catch(() => {});
		await commit(
			this.#db,
			receipt,
			[this.#db.delete(mediaUploads).where(eq(mediaUploads.id, id))],
			{ ok: true },
		);
		return { ok: true };
	}

	// --- Deleting ---

	/** Deletes a file, every upload to it and both kinds of address. */
	async deleteFile(input: string, receipt?: Receipt) {
		const { path } = mediaPath(input);
		return this.#deleteVersions(path, "all", receipt);
	}

	/** Deletes the uploads a file no longer serves, to free their space. */
	async deleteOldVersions(input: string, receipt?: Receipt) {
		const { path } = mediaPath(input);
		if (!(await this.find(path)))
			throw notFound(`There's no file at ${path}.`);
		return this.#deleteVersions(path, "old", receipt);
	}

	/**
	 * Bytes go first. If something fails halfway the file stays listed and
	 * deleting it again finishes the job, rather than leaving bytes that
	 * nothing points to.
	 */
	async #deleteVersions(
		path: string,
		which: "all" | "old",
		receipt?: Receipt,
	) {
		const rows = await this.#db
			.select({ id: mediaVersions.id, size: mediaVersions.size })
			.from(mediaVersions)
			.where(
				and(
					eq(mediaVersions.path, path),
					which === "old"
						? sql`${mediaVersions.id} <> (SELECT version_id FROM media_files WHERE path = ${path})`
						: undefined,
				),
			);
		if (!rows.length && which === "all")
			throw notFound(`There's no file at ${path}.`);
		const ids = rows.map((row) => row.id);
		for (let at = 0; at < ids.length; at += DELETE_KEYS)
			await this.#bucket.delete(
				ids.slice(at, at + DELETE_KEYS).map(objectKey),
			);
		const result = {
			deleted: rows.length,
			freed: rows.reduce((sum, row) => sum + row.size, 0),
		};
		await commit(
			this.#db,
			receipt,
			[
				// Exactly those: an upload that landed since keeps its row.
				this.#db
					.delete(mediaVersions)
					.where(
						sql`${mediaVersions.id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
					),
				this.#db
					.delete(mediaFiles)
					.where(
						and(
							eq(mediaFiles.path, path),
							sql`NOT EXISTS (SELECT 1 FROM media_versions WHERE id = ${mediaFiles.versionId})`,
						),
					),
			],
			result,
		);
		return result;
	}
}
