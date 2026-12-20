CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text,
	`uid` text,
	`identification_hashes` text DEFAULT '[]' NOT NULL,
	`iban` text,
	`name` text,
	`display_name` text,
	`currency` text DEFAULT 'EUR' NOT NULL,
	`cash_account_type` text,
	`product` text,
	`include_in_totals` integer DEFAULT true NOT NULL,
	`hidden` integer DEFAULT false NOT NULL,
	`balance_cents` integer,
	`balance_type` text,
	`balance_at` text,
	`needs_full_history` integer DEFAULT true NOT NULL,
	`last_successful_sync_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `connections`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `accounts_iban_idx` ON `accounts` (`iban`);--> statement-breakpoint
CREATE TABLE `balance_snapshots` (
	`account_id` text NOT NULL,
	`date` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`balance_type` text,
	`source` text DEFAULT 'bank' NOT NULL,
	PRIMARY KEY(`account_id`, `date`),
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `categories` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`kind` text DEFAULT 'expense' NOT NULL,
	`color` text,
	`icon` text,
	`sort_order` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `categories_name_unique` ON `categories` (`name`);--> statement-breakpoint
CREATE TABLE `connections` (
	`id` text PRIMARY KEY NOT NULL,
	`aspsp_name` text NOT NULL,
	`aspsp_country` text NOT NULL,
	`psu_type` text DEFAULT 'personal' NOT NULL,
	`session_id` text,
	`status` text DEFAULT 'active' NOT NULL,
	`valid_until` text,
	`required_psu_headers` text,
	`backoff_until` text,
	`consecutive_failures` integer DEFAULT 0 NOT NULL,
	`last_sync_at` text,
	`last_successful_sync_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `connections_aspsp_idx` ON `connections` (`aspsp_name`,`aspsp_country`,`psu_type`);--> statement-breakpoint
CREATE TABLE `own_ibans` (
	`iban` text PRIMARY KEY NOT NULL,
	`label` text
);
--> statement-breakpoint
CREATE TABLE `rules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`priority` integer NOT NULL,
	`field` text NOT NULL,
	`match_type` text NOT NULL,
	`pattern` text NOT NULL,
	`category_id` integer NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text
);
--> statement-breakpoint
CREATE TABLE `sync_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`connection_id` text,
	`account_id` text,
	`mode` text NOT NULL,
	`status` text NOT NULL,
	`new_count` integer DEFAULT 0 NOT NULL,
	`updated_count` integer DEFAULT 0 NOT NULL,
	`pending_count` integer DEFAULT 0 NOT NULL,
	`date_from` text,
	`date_to` text,
	`error_code` text,
	`message` text
);
--> statement-breakpoint
CREATE INDEX `sync_log_started_idx` ON `sync_log` (`started_at`);--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`entry_reference` text,
	`transaction_id` text,
	`status` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`currency` text NOT NULL,
	`date` text NOT NULL,
	`booking_date` text,
	`value_date` text,
	`transaction_date` text,
	`description` text DEFAULT '' NOT NULL,
	`normalized_description` text DEFAULT '' NOT NULL,
	`counterparty_name` text,
	`counterparty_iban` text,
	`mcc` text,
	`bank_transaction_code` text,
	`balance_after_cents` integer,
	`category_id` integer,
	`category_source` text,
	`is_transfer` integer DEFAULT false NOT NULL,
	`transfer_source` text,
	`transfer_pair_id` integer,
	`notes` text,
	`raw` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_account_dedupe_idx` ON `transactions` (`account_id`,`dedupe_key`);--> statement-breakpoint
CREATE INDEX `transactions_date_idx` ON `transactions` (`date`);--> statement-breakpoint
CREATE INDEX `transactions_account_date_idx` ON `transactions` (`account_id`,`date`);--> statement-breakpoint
CREATE INDEX `transactions_category_idx` ON `transactions` (`category_id`);