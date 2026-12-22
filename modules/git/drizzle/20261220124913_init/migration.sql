CREATE TABLE `commit_files` (
	`repo` text NOT NULL,
	`path` text NOT NULL,
	`seq` integer NOT NULL,
	`status` text NOT NULL,
	`old_oid` text,
	`new_oid` text,
	CONSTRAINT `commit_files_pk` PRIMARY KEY(`repo`, `path`, `seq`)
);
--> statement-breakpoint
CREATE TABLE `commit_index` (
	`repo` text NOT NULL,
	`seq` integer NOT NULL,
	`hash` text NOT NULL,
	`tree_hash` text NOT NULL,
	`message` text NOT NULL,
	`author_name` text NOT NULL,
	`author_email` text NOT NULL,
	`authored_at` integer NOT NULL,
	`added` integer,
	`modified` integer,
	`deleted` integer,
	`truncated` integer DEFAULT false NOT NULL,
	CONSTRAINT `commit_index_pk` PRIMARY KEY(`repo`, `seq`)
);
--> statement-breakpoint
CREATE TABLE `pr_checks` (
	`repo` text NOT NULL,
	`commit` text NOT NULL,
	`context` text NOT NULL,
	`state` text NOT NULL,
	`url` text,
	`updated_at` text NOT NULL,
	CONSTRAINT `pr_checks_pk` PRIMARY KEY(`repo`, `commit`, `context`)
);
--> statement-breakpoint
CREATE TABLE `pr_comments` (
	`id` text PRIMARY KEY,
	`repo` text NOT NULL,
	`number` integer NOT NULL,
	`author_id` text NOT NULL,
	`body` text NOT NULL,
	`via` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `pr_events` (
	`id` text PRIMARY KEY,
	`repo` text NOT NULL,
	`number` integer NOT NULL,
	`kind` text NOT NULL,
	`actor_id` text,
	`via` text,
	`head` text,
	`detail` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `pr_push_tokens` (
	`id` text PRIMARY KEY,
	`token_hash` text NOT NULL,
	`repo` text NOT NULL,
	`number` integer NOT NULL,
	`user_id` text NOT NULL,
	`credential_id` text NOT NULL,
	`via` text NOT NULL,
	`expires_at` text NOT NULL,
	`revoked_at` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `pr_pushers` (
	`repo` text NOT NULL,
	`number` integer NOT NULL,
	`credential_id` text NOT NULL,
	`user_id` text NOT NULL,
	`via` text NOT NULL,
	`first_at` text NOT NULL,
	`last_at` text NOT NULL,
	CONSTRAINT `pr_pushers_pk` PRIMARY KEY(`repo`, `number`, `credential_id`)
);
--> statement-breakpoint
CREATE TABLE `pr_reviews` (
	`id` text PRIMARY KEY,
	`repo` text NOT NULL,
	`number` integer NOT NULL,
	`verdict` text NOT NULL,
	`head` text NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`author_id` text NOT NULL,
	`credential_id` text NOT NULL,
	`via` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `pull_requests` (
	`repo` text NOT NULL,
	`number` integer NOT NULL,
	`title` text NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`author_id` text NOT NULL,
	`base_branch` text DEFAULT 'main' NOT NULL,
	`base_commit` text NOT NULL,
	`head` text,
	`merge_base` text,
	`status` text DEFAULT 'open' NOT NULL,
	`draft` integer DEFAULT false NOT NULL,
	`merge_commit` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`closed_at` text,
	`merged_at` text,
	CONSTRAINT `pull_requests_pk` PRIMARY KEY(`repo`, `number`)
);
--> statement-breakpoint
CREATE TABLE `repo_contributors` (
	`repo` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text DEFAULT 'writer' NOT NULL,
	`added_by` text NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT `repo_contributors_pk` PRIMARY KEY(`repo`, `user_id`)
);
--> statement-breakpoint
CREATE TABLE `repos` (
	`name` text PRIMARY KEY,
	`description` text DEFAULT '' NOT NULL,
	`default_branch` text DEFAULT 'main' NOT NULL,
	`remote` text DEFAULT '' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`required_checks` text DEFAULT '[]' NOT NULL,
	`required_approvals` integer DEFAULT 1 NOT NULL,
	`settings_updated_by` text,
	`settings_updated_at` text,
	`last_pr_number` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `commit_files_seq_idx` ON `commit_files` (`repo`,`seq`);--> statement-breakpoint
CREATE UNIQUE INDEX `commit_index_hash_idx` ON `commit_index` (`repo`,`hash`);--> statement-breakpoint
CREATE INDEX `commit_index_author_idx` ON `commit_index` (`repo`,`author_email`,`seq`);--> statement-breakpoint
CREATE INDEX `pr_comments_pr_idx` ON `pr_comments` (`repo`,`number`,`created_at`);--> statement-breakpoint
CREATE INDEX `pr_events_pr_idx` ON `pr_events` (`repo`,`number`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `pr_push_tokens_hash_idx` ON `pr_push_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `pr_push_tokens_pr_idx` ON `pr_push_tokens` (`repo`,`number`);--> statement-breakpoint
CREATE INDEX `pr_reviews_pr_idx` ON `pr_reviews` (`repo`,`number`,`created_at`);--> statement-breakpoint
CREATE INDEX `pull_requests_status_idx` ON `pull_requests` (`repo`,`status`,`number`);--> statement-breakpoint
CREATE INDEX `pull_requests_author_idx` ON `pull_requests` (`author_id`);--> statement-breakpoint
CREATE INDEX `repo_contributors_user_idx` ON `repo_contributors` (`user_id`);