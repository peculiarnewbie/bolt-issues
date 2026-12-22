import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** The first part of every path. Its files are all public or all private. */
export const mediaFolders = sqliteTable("media_folders", {
	name: text("name").primaryKey(),
	/** Anyone with the address can read its files, signed in or not. */
	public: integer("public", { mode: "boolean" }).notNull().default(false),
	createdBy: text("created_by").notNull(),
	createdAt: text("created_at").notNull(),
});

/** What each path serves now. */
export const mediaFiles = sqliteTable(
	"media_files",
	{
		path: text("path").primaryKey(),
		folder: text("folder").notNull(),
		versionId: text("version_id").notNull(),
	},
	(t) => [index("media_files_folder_idx").on(t.folder, t.path)],
);

/** Every upload. One never changes, and its bytes are in R2 under its id. */
export const mediaVersions = sqliteTable(
	"media_versions",
	{
		id: text("id").primaryKey(),
		path: text("path").notNull(),
		folder: text("folder").notNull(),
		size: integer("size").notNull(),
		type: text("type").notNull(),
		uploadedBy: text("uploaded_by").notNull(),
		via: text("via").notNull(),
		/** The token that uploaded it, by name. */
		label: text("label"),
		createdAt: text("created_at").notNull(),
	},
	(t) => [
		index("media_versions_path_idx").on(t.path),
		index("media_versions_folder_idx").on(t.folder, t.size),
	],
);

/** Uploads in parts that aren't finished. R2 drops its side after 7 days. */
export const mediaUploads = sqliteTable("media_uploads", {
	/** Becomes the version's id. */
	id: text("id").primaryKey(),
	path: text("path").notNull(),
	r2UploadId: text("r2_upload_id").notNull(),
	size: integer("size").notNull(),
	userId: text("user_id").notNull(),
	createdAt: text("created_at").notNull(),
});
