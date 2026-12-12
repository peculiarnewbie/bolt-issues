CREATE TABLE `mutation_receipts` (
	`user_id` text NOT NULL,
	`credential_id` text NOT NULL,
	`operation` text NOT NULL,
	`mutation_id` text NOT NULL,
	`fingerprint` text NOT NULL,
	`result` text NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT `mutation_receipts_pk` PRIMARY KEY(`user_id`, `credential_id`, `operation`, `mutation_id`)
);
--> statement-breakpoint
CREATE TABLE `write_guards` (
	`id` text PRIMARY KEY,
	`valid` integer NOT NULL,
	CONSTRAINT "write_precondition" CHECK("valid" = 1)
);
--> statement-breakpoint
CREATE INDEX `mutation_expiry` ON `mutation_receipts` (`expires_at`);