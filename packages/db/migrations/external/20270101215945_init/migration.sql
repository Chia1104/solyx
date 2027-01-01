CREATE TABLE `external_copies` (
	`id` text PRIMARY KEY,
	`agent` text NOT NULL,
	`agent_session_id` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `external_events` (
	`entry` integer PRIMARY KEY AUTOINCREMENT,
	`session_id` text NOT NULL,
	`event` text NOT NULL,
	CONSTRAINT `fk_external_events_session_id_external_sessions_id_fk` FOREIGN KEY (`session_id`) REFERENCES `external_sessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `external_sessions` (
	`id` text PRIMARY KEY,
	`agent` text NOT NULL,
	`agent_session_id` text,
	`model` text NOT NULL,
	`title` text NOT NULL,
	`named` integer NOT NULL,
	`context_tokens` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `external_events_session` ON `external_events` (`session_id`,`entry`);