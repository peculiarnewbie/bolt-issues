CREATE TABLE `app_sessions` (
	`id` text PRIMARY KEY,
	`app_id` text NOT NULL,
	`data` text NOT NULL,
	`commit_hash` text NOT NULL,
	`tree` text NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `apps` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL UNIQUE,
	`title` text NOT NULL,
	`pinned_commit` text,
	`pinned_by` text,
	`pinned_at` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `app_sessions_expires_idx` ON `app_sessions` (`expires_at`);