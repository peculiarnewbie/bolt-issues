CREATE TABLE `event_cursors` (
	`consumer` text PRIMARY KEY,
	`seq` integer NOT NULL,
	`error` text,
	`failed_at` text
);
--> statement-breakpoint
CREATE TABLE `events` (
	`seq` integer PRIMARY KEY AUTOINCREMENT,
	`id` text NOT NULL UNIQUE,
	`source` text NOT NULL,
	`kind` text NOT NULL,
	`subject` text NOT NULL,
	`payload` text NOT NULL,
	`at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `comments` (
	`id` text PRIMARY KEY,
	`issue_id` text NOT NULL,
	`body` text NOT NULL,
	`author_id` text NOT NULL,
	`via` text NOT NULL,
	`label` text,
	`created_at` text NOT NULL,
	`edited_at` text
);
--> statement-breakpoint
CREATE TABLE `criteria` (
	`id` text PRIMARY KEY,
	`issue_id` text NOT NULL,
	`text` text NOT NULL,
	`done` integer DEFAULT false NOT NULL,
	`done_by` text,
	`done_at` text,
	`position` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `issue_events` (
	`id` text PRIMARY KEY,
	`issue_id` text NOT NULL,
	`kind` text NOT NULL,
	`actor_id` text,
	`via` text NOT NULL,
	`label` text,
	`detail` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `issue_labels` (
	`issue_id` text NOT NULL,
	`label_id` text NOT NULL,
	CONSTRAINT `issue_labels_pk` PRIMARY KEY(`issue_id`, `label_id`)
);
--> statement-breakpoint
CREATE TABLE `issues` (
	`id` text PRIMARY KEY,
	`team` text NOT NULL,
	`number` integer NOT NULL,
	`title` text NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`state_id` text NOT NULL,
	`priority` integer DEFAULT 0 NOT NULL,
	`assignee_id` text,
	`creator_id` text NOT NULL,
	`agent_ready` integer DEFAULT false NOT NULL,
	`parent_id` text,
	`project_id` text,
	`start_date` text,
	`due_date` text,
	`position` real,
	`state_changed_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`closed_at` text,
	`version` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `labels` (
	`id` text PRIMARY KEY,
	`team` text NOT NULL,
	`name` text NOT NULL,
	`color` text NOT NULL,
	`description` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `leases` (
	`issue_id` text PRIMARY KEY,
	`credential_id` text NOT NULL,
	`holder_id` text NOT NULL,
	`label` text,
	`via` text NOT NULL,
	`previous_state_id` text NOT NULL,
	`claimed_at` text NOT NULL,
	`expires_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `links` (
	`issue_id` text NOT NULL,
	`target` text NOT NULL,
	`role` text NOT NULL,
	`created_by` text,
	`created_at` text NOT NULL,
	CONSTRAINT `links_pk` PRIMARY KEY(`issue_id`, `target`)
);
--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY,
	`slug` text NOT NULL UNIQUE,
	`name` text NOT NULL,
	`summary` text DEFAULT '' NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`status` text NOT NULL,
	`lead_id` text,
	`start_date` text,
	`target_date` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `states` (
	`id` text PRIMARY KEY,
	`team` text NOT NULL,
	`name` text NOT NULL,
	`category` text NOT NULL,
	`position` integer NOT NULL,
	`wip_limit` integer
);
--> statement-breakpoint
CREATE TABLE `team_repos` (
	`team` text NOT NULL,
	`repo` text NOT NULL,
	`position` integer NOT NULL,
	CONSTRAINT `team_repos_pk` PRIMARY KEY(`team`, `repo`)
);
--> statement-breakpoint
CREATE TABLE `teams` (
	`key` text PRIMARY KEY,
	`name` text NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	`last_number` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `tombstones` (
	`team` text NOT NULL,
	`issue_id` text NOT NULL,
	`version` integer NOT NULL,
	CONSTRAINT `tombstones_pk` PRIMARY KEY(`team`, `issue_id`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY,
	`email` text NOT NULL UNIQUE,
	`name` text NOT NULL,
	`avatar_url` text,
	`role` text NOT NULL,
	`created_at` text NOT NULL,
	`disabled_at` text
);
--> statement-breakpoint
CREATE TABLE `views` (
	`user_id` text NOT NULL,
	`team` text NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`view` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT `views_pk` PRIMARY KEY(`user_id`, `team`, `name`)
);
--> statement-breakpoint
CREATE INDEX `comments_issue_idx` ON `comments` (`issue_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `criteria_issue_idx` ON `criteria` (`issue_id`,`position`);--> statement-breakpoint
CREATE INDEX `issue_events_issue_idx` ON `issue_events` (`issue_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `issue_labels_label_idx` ON `issue_labels` (`label_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `issues_team_number_idx` ON `issues` (`team`,`number`);--> statement-breakpoint
CREATE INDEX `issues_team_version_idx` ON `issues` (`team`,`version`);--> statement-breakpoint
CREATE INDEX `issues_team_state_idx` ON `issues` (`team`,`state_id`);--> statement-breakpoint
CREATE INDEX `issues_team_closed_idx` ON `issues` (`team`,`closed_at`);--> statement-breakpoint
CREATE INDEX `issues_parent_idx` ON `issues` (`parent_id`);--> statement-breakpoint
CREATE INDEX `issues_project_idx` ON `issues` (`project_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `labels_team_name_idx` ON `labels` (`team`,`name`);--> statement-breakpoint
CREATE INDEX `leases_expires_idx` ON `leases` (`expires_at`);--> statement-breakpoint
CREATE INDEX `links_target_idx` ON `links` (`target`);--> statement-breakpoint
CREATE UNIQUE INDEX `states_team_name_idx` ON `states` (`team`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `team_repos_repo_idx` ON `team_repos` (`repo`);--> statement-breakpoint
CREATE INDEX `tombstones_team_version_idx` ON `tombstones` (`team`,`version`);