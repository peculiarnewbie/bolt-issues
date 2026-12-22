CREATE TABLE `media_files` (
	`path` text PRIMARY KEY,
	`folder` text NOT NULL,
	`version_id` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `media_folders` (
	`name` text PRIMARY KEY,
	`public` integer DEFAULT false NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `media_uploads` (
	`id` text PRIMARY KEY,
	`path` text NOT NULL,
	`r2_upload_id` text NOT NULL,
	`size` integer NOT NULL,
	`user_id` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `media_versions` (
	`id` text PRIMARY KEY,
	`path` text NOT NULL,
	`folder` text NOT NULL,
	`size` integer NOT NULL,
	`type` text NOT NULL,
	`uploaded_by` text NOT NULL,
	`via` text NOT NULL,
	`label` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `media_files_folder_idx` ON `media_files` (`folder`,`path`);--> statement-breakpoint
CREATE INDEX `media_versions_path_idx` ON `media_versions` (`path`);--> statement-breakpoint
CREATE INDEX `media_versions_folder_idx` ON `media_versions` (`folder`,`size`);